import { Context, Telegraf } from 'telegraf';
import { ADMIN_ID, COURSES } from '../config';
import { db } from '../db';
import { safeSend } from '../delivery/safeSend';
import { logError, logInfo, logWarn } from '../logging';
import { ENROLL_NOT_APPLIED, INTENSIVE_QUEUED, START_DAY_1_BUTTON_TEXT } from '../messages';
import { ensureUserExists } from '../commands/user/utils/userUtils';
import { getEnrollmentStartDateForCourse } from '../services/courseService';
import { pgScheduledMessageStore } from '../scheduler/scheduledMessageStore';
import { findCatalogIntensive } from './catalogStore';
import { platformConfig } from './config';
import { enqueuePlatformEvent } from './outbox';
import { zonedTimeToUtc } from './zonedTime';
import { isIsoDate, toIsoDate } from './dates';
import { decideApply, mergeEnrollStatus, resolveStartDate, type StoredEnrollmentStatus } from './applyRules';
import { catalogMaxDay } from './catalogTypes';
import { lessonMaxDay } from '../scheduler/lessonPlan';

import type { EnrollNotice } from './commandRules';
export type { EnrollNotice } from './commandRules';

export type EnrollCommand = {
  enrollmentId: string;
  telegramId: number;
  intensiveSlug: string;
  startsOn: string | null;
  notice: EnrollNotice;
};

type PendingRow = {
  enrollment_id: string;
  telegram_id: string;
  intensive_slug: string;
  starts_on: string | null;
  notice: EnrollNotice;
  status: string;
};

type IntensiveTexts = { title: string; welcome: string; welcomeTime: string; timezone: string; maxDay: number };

/** What the bot knows about an intensive: the platform catalog (when on) or its code. Null = unknown. */
function intensiveTexts(slug: string): IntensiveTexts | null {
  const fromCatalog = platformConfig.catalogEnabled ? findCatalogIntensive(slug) : null;
  if (fromCatalog) {
    return {
      title: fromCatalog.title,
      welcome: fromCatalog.welcomeText,
      welcomeTime: fromCatalog.welcomeTime,
      timezone: fromCatalog.timezone,
      maxDay: catalogMaxDay(fromCatalog),
    };
  }
  const code = COURSES.find((c) => c.slug === slug) ?? null;
  return code
    ? { title: code.title, welcome: code.welcome, welcomeTime: '09:00', timezone: process.env.TZ || 'Europe/Kyiv', maxDay: lessonMaxDay(code) }
    : null;
}

export type ReceiveResult = 'applied' | 'waiting' | 'queued' | 'revoked' | { rejected: 'unknown_intensive' | 'already_active' };
export type ApplyResult = 'applied' | 'waiting' | { rejected: 'unknown_intensive' | 'already_active' };

/**
 * Stores the enrollment, then applies it when the person already uses the bot.
 * Otherwise it waits: the first /start applies it (applyPendingForUser).
 */
export async function receiveEnrollCommand(bot: Telegraf<Context>, cmd: EnrollCommand): Promise<ReceiveResult> {
  // Unknown to this bot: not stored, not reported as started; the platform tells the admin.
  if (!intensiveTexts(cmd.intensiveSlug)) {
    return { rejected: 'unknown_intensive' };
  }
  const existing = await db.query<{ status: StoredEnrollmentStatus }>('SELECT status FROM platform_enrollments WHERE enrollment_id = $1', [cmd.enrollmentId]);
  const incoming = cmd.notice === 'queued' ? 'queued' : 'pending';
  // A queued one that now starts (welcome_scheduled) moves on; a revoke that came first stays.
  const stored = existing.rows[0]?.status ?? null;
  const status = stored === 'queued' && incoming === 'pending' ? 'pending' : mergeEnrollStatus(stored, incoming);
  await db.query(
    `INSERT INTO platform_enrollments (enrollment_id, telegram_id, intensive_slug, starts_on, notice, status)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (enrollment_id) DO UPDATE SET
       starts_on = EXCLUDED.starts_on, notice = EXCLUDED.notice, intensive_slug = EXCLUDED.intensive_slug,
       telegram_id = CASE WHEN platform_enrollments.telegram_id = 0 THEN EXCLUDED.telegram_id ELSE platform_enrollments.telegram_id END,
       status = $6, updated_at = NOW()`,
    [cmd.enrollmentId, cmd.telegramId, cmd.intensiveSlug, cmd.startsOn, cmd.notice, status]
  );
  if (status === 'revoked') {
    return 'revoked';
  }

  if (cmd.notice === 'queued') {
    // Told once, when it first joins the queue.
    if (!existing.rows[0]) {
      const texts = intensiveTexts(cmd.intensiveSlug);
      if (texts) {
        await safeSend(cmd.telegramId, 'platform:queued', () =>
          bot.telegram.sendMessage(cmd.telegramId, INTENSIVE_QUEUED(texts.title))
        );
      }
    }
    return 'queued';
  }
  return applyEnrollment(bot, cmd.enrollmentId);
}

export async function applyEnrollment(bot: Telegraf<Context>, enrollmentId: string): Promise<ApplyResult> {
  // starts_on as text: pg returns DATE as a Date object (see platform/dates.ts).
  const res = await db.query<PendingRow>(
    "SELECT enrollment_id, telegram_id, intensive_slug, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, notice, status FROM platform_enrollments WHERE enrollment_id = $1",
    [enrollmentId]
  );
  const row = res.rows[0];
  if (!row || row.status !== 'pending') return 'waiting';

  const user = await db.query<{ id: number }>('SELECT id FROM users WHERE telegram_id = $1', [row.telegram_id]);
  const userId = user.rows[0]?.id;
  if (!userId) return 'waiting';

  const texts = intensiveTexts(row.intensive_slug);
  const today = getEnrollmentStartDateForCourse(row.intensive_slug);
  const scheduled = row.notice === 'welcome_scheduled';
  const startsOn = resolveStartDate({
    notice: row.notice,
    startsOn: toIsoDate(row.starts_on),
    today,
  });
  if (!isIsoDate(startsOn)) {
    // Never write a non-date into user_courses.start_date: the scheduler casts it for everyone.
    logError('platform:enroll', { name: 'Error', message: 'start date is not YYYY-MM-DD, not applied' });
    return 'waiting';
  }

  // Replace-or-insert in one transaction: a crash never leaves the person without a row.
  const client = await db.connect();
  let courseId: number;
  try {
    await client.query('BEGIN');
    const course = await client.query<{ id: number }>(
      'INSERT INTO courses (slug, title, is_active) VALUES ($1, $2, TRUE) ON CONFLICT (slug) DO UPDATE SET is_active = TRUE RETURNING id',
      [row.intensive_slug, texts?.title ?? row.intensive_slug]
    );
    courseId = course.rows[0].id;
    const current = await client.query<{ status: string; start_date: string }>(
      'SELECT status, start_date FROM user_courses WHERE user_id = $1 AND course_id = $2 FOR UPDATE',
      [userId, courseId]
    );
    const decision = decideApply({
      intensiveKnown: Boolean(texts),
      existing: current.rows[0] ? { status: current.rows[0].status, startDate: String(current.rows[0].start_date) } : null,
      maxDay: texts?.maxDay ?? 0,
      today,
    });
    if (decision.kind === 'reject') {
      await client.query("UPDATE platform_enrollments SET status = 'rejected', updated_at = NOW() WHERE enrollment_id = $1", [row.enrollment_id]);
      await client.query('COMMIT');
      logWarn('platform:enroll', `not applied: ${decision.reason}`);
      return { rejected: decision.reason };
    }
    if (decision.kind === 'replace_finished') {
      // Only a finished or revoked earlier pass is cleared (new pass from day 1).
      await client.query('DELETE FROM lesson_completions WHERE user_id = $1 AND course_id = $2', [userId, courseId]);
      await client.query('DELETE FROM user_courses WHERE user_id = $1 AND course_id = $2', [userId, courseId]);
    }
    await client.query(
      "INSERT INTO user_courses (user_id, course_id, start_date, enrollment_id, status, day1_auto) VALUES ($1, $2, $3, $4, 'active', $5)",
      [userId, courseId, startsOn, row.enrollment_id, scheduled]
    );
    await client.query("UPDATE platform_enrollments SET status = 'applied', updated_at = NOW() WHERE enrollment_id = $1", [row.enrollment_id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const telegramId = Number(row.telegram_id);
  if (scheduled && texts) {
    await pgScheduledMessageStore.schedule({
      telegramId,
      kind: 'welcome',
      courseSlug: row.intensive_slug,
      messageId: row.enrollment_id,
      step: null,
      dueAt: zonedTimeToUtc(startsOn, texts.welcomeTime, texts.timezone),
    });
  } else if (texts?.welcome) {
    await safeSend(telegramId, 'platform:welcome', () =>
      bot.telegram.sendMessage(telegramId, texts.welcome, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: START_DAY_1_BUTTON_TEXT, callback_data: `start_day_1_${courseId}` }]] },
      })
    );
  }
  await enqueuePlatformEvent('started', { enrollmentId: row.enrollment_id, telegramId });
  logInfo('platform:enroll', scheduled ? 'applied (scheduled start)' : 'applied');
  return 'applied';
}

/**
 * Silent: stops this intensive's delivery, writes nothing to the person.
 * Upserts the row, so an enroll for the same enrollment that arrives later
 * (or is still waiting for /start) cannot bring it back.
 */
export async function revokeEnrollment(enrollmentId: string, telegramId: number | null): Promise<void> {
  await db.query(
    `INSERT INTO platform_enrollments (enrollment_id, telegram_id, intensive_slug, notice, status)
     VALUES ($1, $2, '', 'welcome', 'revoked')
     ON CONFLICT (enrollment_id) DO UPDATE SET status = 'revoked', updated_at = NOW()`,
    [enrollmentId, telegramId ?? 0]
  );
  await db.query("UPDATE user_courses SET status = 'revoked' WHERE enrollment_id = $1", [enrollmentId]);
  await db.query("DELETE FROM scheduled_messages WHERE kind = 'welcome' AND message_id = $1 AND status = 'pending'", [enrollmentId]);
}

export async function restoreEnrollment(bot: Telegraf<Context>, enrollmentId: string): Promise<void> {
  const updated = await db.query("UPDATE user_courses SET status = 'active' WHERE enrollment_id = $1 RETURNING id", [enrollmentId]);
  if ((updated.rowCount ?? 0) > 0) {
    await db.query("UPDATE platform_enrollments SET status = 'applied', updated_at = NOW() WHERE enrollment_id = $1", [enrollmentId]);
    return;
  }
  // Revoked before it was ever applied: back to pending and apply if possible.
  await db.query("UPDATE platform_enrollments SET status = 'pending', updated_at = NOW() WHERE enrollment_id = $1 AND status = 'revoked'", [enrollmentId]);
  await applyEnrollment(bot, enrollmentId);
}

/**
 * After any /start: enrollments that were waiting for this person to open the
 * bot are applied now. Reports `bot_started` once per person.
 */
export async function hasPendingPlatformEnrollment(telegramId: number): Promise<boolean> {
  try {
    const res = await db.query("SELECT 1 FROM platform_enrollments WHERE telegram_id = $1 AND status = 'pending' LIMIT 1", [telegramId]);
    return (res.rowCount ?? 0) > 0;
  } catch (error) {
    logError('platform:start', error);
    return false;
  }
}

/** Returns how many waiting enrollments were applied now. */
export async function onStartForPlatform(bot: Telegraf<Context>, ctx: Context): Promise<number> {
  if (!ctx.from) return 0;
  let applied = 0;
  try {
    const pending = await db.query<{ enrollment_id: string }>(
      "SELECT enrollment_id FROM platform_enrollments WHERE telegram_id = $1 AND status = 'pending' ORDER BY created_at",
      [ctx.from.id]
    );
    if (pending.rows.length > 0) {
      await ensureUserExists(ctx, 'paid');
      for (const row of pending.rows) {
        const result = await applyEnrollment(bot, row.enrollment_id);
        if (result === 'applied') applied += 1;
        if (typeof result === 'object' && ADMIN_ID) {
          // Found only now (the command was acked while waiting): tell the bot admin.
          await safeSend(ADMIN_ID, 'platform:enroll-conflict', () =>
            bot.telegram.sendMessage(ADMIN_ID!, ENROLL_NOT_APPLIED(row.enrollment_id, result.rejected))
          );
        }
      }
    }
    const reported = await db.query<{ id: number }>(
      'UPDATE users SET platform_started_reported_at = NOW() WHERE telegram_id = $1 AND platform_started_reported_at IS NULL RETURNING id',
      [ctx.from.id]
    );
    if ((reported.rowCount ?? 0) > 0) {
      await enqueuePlatformEvent('bot_started', { telegramId: ctx.from.id });
    }
  } catch (error) {
    logError('platform:start', error);
  }
  return applied;
}
