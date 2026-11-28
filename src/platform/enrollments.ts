import { Context, Telegraf } from 'telegraf';
import { COURSES } from '../config';
import { db } from '../db';
import { safeSend } from '../delivery/safeSend';
import { logError, logInfo } from '../logging';
import { INTENSIVE_QUEUED, START_DAY_1_BUTTON_TEXT } from '../messages';
import { ensureUserExists } from '../commands/user/utils/userUtils';
import { getEnrollmentStartDateForCourse } from '../services/courseService';
import { pgScheduledMessageStore } from '../scheduler/scheduledMessageStore';
import { findCatalogIntensive } from './catalogStore';
import { platformConfig } from './config';
import { enqueuePlatformEvent } from './outbox';
import { zonedTimeToUtc } from './zonedTime';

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

function intensiveTexts(slug: string): { title: string; welcome: string; welcomeTime: string; timezone: string } | null {
  const fromCatalog = platformConfig.catalogEnabled ? findCatalogIntensive(slug) : null;
  if (fromCatalog) {
    return { title: fromCatalog.title, welcome: fromCatalog.welcomeText, welcomeTime: fromCatalog.welcomeTime, timezone: fromCatalog.timezone };
  }
  const code = COURSES.find((c) => c.slug === slug) ?? null;
  return code ? { title: code.title, welcome: code.welcome, welcomeTime: '09:00', timezone: process.env.TZ || 'Europe/Kyiv' } : null;
}

/**
 * Stores the enrollment, then applies it when the person already uses the bot.
 * Otherwise it waits: the first /start applies it (applyPendingForUser).
 */
export async function receiveEnrollCommand(bot: Telegraf<Context>, cmd: EnrollCommand): Promise<'applied' | 'waiting' | 'queued'> {
  const existing = await db.query<{ status: string }>('SELECT status FROM platform_enrollments WHERE enrollment_id = $1', [cmd.enrollmentId]);
  const status = cmd.notice === 'queued' ? 'queued' : 'pending';
  await db.query(
    `INSERT INTO platform_enrollments (enrollment_id, telegram_id, intensive_slug, starts_on, notice, status)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (enrollment_id) DO UPDATE SET
       starts_on = EXCLUDED.starts_on, notice = EXCLUDED.notice, intensive_slug = EXCLUDED.intensive_slug,
       status = CASE WHEN platform_enrollments.status = 'revoked' THEN 'revoked' ELSE EXCLUDED.status END,
       updated_at = NOW()`,
    [cmd.enrollmentId, cmd.telegramId, cmd.intensiveSlug, cmd.startsOn, cmd.notice, status]
  );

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

export async function applyEnrollment(bot: Telegraf<Context>, enrollmentId: string): Promise<'applied' | 'waiting'> {
  const res = await db.query<PendingRow>('SELECT * FROM platform_enrollments WHERE enrollment_id = $1', [enrollmentId]);
  const row = res.rows[0];
  if (!row || row.status !== 'pending') return 'waiting';

  const user = await db.query<{ id: number }>('SELECT id FROM users WHERE telegram_id = $1', [row.telegram_id]);
  const userId = user.rows[0]?.id;
  if (!userId) return 'waiting';

  const texts = intensiveTexts(row.intensive_slug);
  const course = await db.query<{ id: number }>(
    'INSERT INTO courses (slug, title, is_active) VALUES ($1, $2, TRUE) ON CONFLICT (slug) DO UPDATE SET is_active = TRUE RETURNING id',
    [row.intensive_slug, texts?.title ?? row.intensive_slug]
  );
  const courseId = course.rows[0].id;
  const startsOn = row.starts_on ? String(row.starts_on).slice(0, 10) : getEnrollmentStartDateForCourse(row.intensive_slug);
  const scheduled = row.notice === 'welcome_scheduled';

  // A finished earlier pass of the same intensive is replaced (new pass from day 1).
  await db.query('DELETE FROM lesson_completions WHERE user_id = $1 AND course_id = $2', [userId, courseId]);
  await db.query('DELETE FROM user_courses WHERE user_id = $1 AND course_id = $2', [userId, courseId]);
  await db.query(
    "INSERT INTO user_courses (user_id, course_id, start_date, enrollment_id, status, day1_auto) VALUES ($1, $2, $3, $4, 'active', $5)",
    [userId, courseId, startsOn, row.enrollment_id, scheduled]
  );
  await db.query("UPDATE platform_enrollments SET status = 'applied', updated_at = NOW() WHERE enrollment_id = $1", [row.enrollment_id]);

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

/** Silent: stops this intensive's delivery, writes nothing to the person. */
export async function revokeEnrollment(enrollmentId: string): Promise<void> {
  await db.query("UPDATE platform_enrollments SET status = 'revoked', updated_at = NOW() WHERE enrollment_id = $1", [enrollmentId]);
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
export async function onStartForPlatform(bot: Telegraf<Context>, ctx: Context): Promise<void> {
  if (!ctx.from) return;
  try {
    const pending = await db.query<{ enrollment_id: string }>(
      "SELECT enrollment_id FROM platform_enrollments WHERE telegram_id = $1 AND status = 'pending' ORDER BY created_at",
      [ctx.from.id]
    );
    if (pending.rows.length > 0) {
      await ensureUserExists(ctx, 'paid');
      for (const row of pending.rows) {
        await applyEnrollment(bot, row.enrollment_id);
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
}
