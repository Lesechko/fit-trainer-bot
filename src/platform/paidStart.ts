import { Context, Telegraf } from 'telegraf';
import { ADMIN_ID, COURSES } from '../config';
import { db } from '../db';
import { safeSend } from '../delivery/safeSend';
import { logError, logInfo } from '../logging';
import { ADMIN_PAID_LINK_NOTICE, PAID_LINK_ALREADY, PAID_LINK_BUTTON, PAID_LINK_CLOSED, PAID_LINK_CLOSED_NO_URL } from '../messages';
import { getEnrollmentStartDateForCourse } from '../services/courseService';
import { lessonMaxDay } from '../scheduler/lessonPlan';
import { platformPageUrlFor } from './buyLink';
import { findCatalogIntensive } from './catalogStore';
import { catalogMaxDay } from './catalogTypes';
import { decidePaidStart } from './paidLink';

/** Running (active and not past its last day) or waiting on the platform side (pending / queued). */
async function isOnCourse(telegramId: number, slug: string): Promise<boolean> {
  const catalog = findCatalogIntensive(slug);
  const code = COURSES.find((c) => c.slug === slug);
  const maxDay = catalog ? catalogMaxDay(catalog) : code ? lessonMaxDay(code) : 0;
  const today = getEnrollmentStartDateForCourse(slug);
  const running = await db.query(
    `SELECT 1 FROM user_courses uc
       JOIN users u ON u.id = uc.user_id
       JOIN courses c ON c.id = uc.course_id
      WHERE u.telegram_id = $1 AND c.slug = $2 AND uc.status = 'active'
        AND ($3::date - uc.start_date::date + 1) <= $4
      LIMIT 1`,
    [telegramId, slug, today, maxDay]
  );
  if ((running.rowCount ?? 0) > 0) return true;
  const waiting = await db.query(
    "SELECT 1 FROM platform_enrollments WHERE telegram_id = $1 AND intensive_slug = $2 AND status IN ('pending', 'queued') LIMIT 1",
    [telegramId, slug]
  );
  return (waiting.rowCount ?? 0) > 0;
}

/**
 * `/start paid-<slug>` with the old enrollment closed: never enrolls. Points
 * to the intensive page on the platform, or says she is already on the
 * course. The bot admin hears about it (the person's id only in that message).
 */
export async function handleClosedPaidStart(bot: Telegraf<Context>, ctx: Context, slug: string): Promise<void> {
  if (!ctx.from) return;
  const telegramId = ctx.from.id;
  try {
    const alreadyOnCourse = await isOnCourse(telegramId, slug);
    const decision = decidePaidStart({ legacyOn: false, alreadyOnCourse, pageUrl: platformPageUrlFor(slug) });
    if (decision.kind === 'already_on_course') {
      await ctx.reply(PAID_LINK_ALREADY);
    } else if (decision.kind === 'go_to_site' && decision.pageUrl) {
      await ctx.reply(PAID_LINK_CLOSED, {
        reply_markup: { inline_keyboard: [[{ text: PAID_LINK_BUTTON, url: decision.pageUrl }]] },
      });
    } else {
      await ctx.reply(PAID_LINK_CLOSED_NO_URL);
    }
    logInfo('paid-link', `closed paid- start (${alreadyOnCourse ? 'already on course' : 'sent to site'})`);
    if (ADMIN_ID) {
      await safeSend(ADMIN_ID, 'paid-link:admin', () => bot.telegram.sendMessage(ADMIN_ID!, ADMIN_PAID_LINK_NOTICE(slug, telegramId, alreadyOnCourse)));
    }
  } catch (error) {
    logError('paid-link', error);
    await ctx.reply(PAID_LINK_CLOSED_NO_URL).catch(() => undefined);
  }
}
