import { Context, Telegraf } from 'telegraf';
import { db } from '../db';
import type { SendOutcome } from '../delivery/safeSend';
import { safeSend } from '../delivery/safeSend';
import { logError } from '../logging';
import { decodeBlockCallback, resolveBlockPath } from './blockPath';
import { sendCatalogBlocks } from './blockSender';
import { findCatalogIntensive, findCatalogLesson } from './catalogStore';
import { catalogMaxDay, lessonsForDay, type CatalogIntensive } from './catalogTypes';

export { catalogToScheduleConfig } from './scheduleConfig';
import { enqueuePlatformEvent } from './outbox';

/** All lessons of a day, in order. */
export async function sendCatalogLesson(
  bot: Telegraf<Context>,
  telegramId: number,
  intensive: CatalogIntensive,
  day: number,
  options: { late?: boolean } = {}
): Promise<SendOutcome> {
  let last: SendOutcome = { ok: false, reason: 'failed' };
  for (const lesson of lessonsForDay(intensive, day)) {
    last = await sendCatalogBlocks(bot.telegram, telegramId, lesson.id, lesson.blocks, { late: options.late });
    if (!last.ok) return last;
  }
  return last;
}

/** Progress for the platform; `completed` after the last day. */
export async function reportLessonDelivered(input: {
  intensive: CatalogIntensive | null;
  maxDay: number;
  enrollmentId: string;
  telegramId: number;
  day: number;
}): Promise<void> {
  await enqueuePlatformEvent('lesson_delivered', { enrollmentId: input.enrollmentId, telegramId: input.telegramId, day: input.day });
  const last = input.intensive ? catalogMaxDay(input.intensive) : input.maxDay;
  if (input.day >= last) {
    await enqueuePlatformEvent('completed', { enrollmentId: input.enrollmentId, telegramId: input.telegramId });
  }
}

/** 09:00 greeting of a queued intensive (the lesson itself comes at the lesson time). */
export async function sendScheduledWelcome(
  bot: Telegraf<Context>,
  input: { telegramId: number; courseSlug: string; enrollmentId: string }
): Promise<'sent' | 'blocked' | 'failed' | 'skipped'> {
  const active = await db.query("SELECT 1 FROM user_courses WHERE enrollment_id = $1 AND status = 'active'", [input.enrollmentId]);
  if ((active.rowCount ?? 0) === 0) return 'skipped';
  const intensive = findCatalogIntensive(input.courseSlug);
  const text = intensive?.welcomeText;
  if (!text) return 'skipped';
  const outcome = await safeSend(input.telegramId, 'platform:welcome-scheduled', () =>
    bot.telegram.sendMessage(input.telegramId, text, { parse_mode: 'HTML' })
  );
  return outcome.ok ? 'sent' : outcome.reason;
}

/** `ib:<lessonId>:<path>` — a difficulty option or a button that opens more blocks. */
export async function blockButtonCallback(bot: Telegraf<Context>, ctx: Context): Promise<void> {
  const data = ctx.callbackQuery && 'data' in ctx.callbackQuery ? ctx.callbackQuery.data : '';
  const decoded = decodeBlockCallback(data ?? '');
  const found = decoded ? findCatalogLesson(decoded.lessonId) : null;
  const blocks = decoded && found ? resolveBlockPath(found.lesson.blocks, decoded.path) : null;
  if (!ctx.from || !decoded || !found || !blocks) {
    await ctx.answerCbQuery('⚠️ Цей урок оновився. Відкрий свіжий урок.');
    return;
  }
  // Only for someone on this intensive.
  const enrolled = await db.query(
    `SELECT 1 FROM user_courses uc JOIN users u ON u.id = uc.user_id JOIN courses c ON c.id = uc.course_id
      WHERE u.telegram_id = $1 AND c.slug = $2 AND uc.status = 'active'`,
    [ctx.from.id, found.intensive.slug]
  );
  if ((enrolled.rowCount ?? 0) === 0) {
    await ctx.answerCbQuery('⚠️ Ви не зареєстровані на цей інтенсив');
    return;
  }
  if (decoded.path[decoded.path.length - 1]?.startsWith('c')) {
    // A choice is made once: remove the options.
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch((error: unknown) => logError('platform:choice:edit', error));
  }
  await sendCatalogBlocks(bot.telegram, ctx.from.id, found.lesson.id, blocks, { basePath: decoded.path });
  await ctx.answerCbQuery('✅');
}
