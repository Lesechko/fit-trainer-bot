import { Context, Telegraf } from 'telegraf';
import { db } from '../db';
import { defaultSafeSendDeps, safeSend, type SafeSendDeps } from '../delivery/safeSend';
import { logError } from '../logging';
import { decodeBlockCallback, resolveBlockPath } from './blockPath';
import { PROBLEM_REFUSED_PART, PROBLEM_UNKNOWN_BLOCK } from '../messages';
import { sendCatalogBlocks, type BlockProblem, type BlocksOutcome } from './blockSender';
import { findCatalogIntensive, findCatalogLesson } from './catalogStore';
import { catalogMaxDay, lessonsForDay, type CatalogIntensive, type CatalogLesson } from './catalogTypes';

export { catalogToScheduleConfig } from './scheduleConfig';
import { enqueuePlatformEvent } from './outbox';
import { recordProblem } from './problems';

/** How far a day's lesson got, so that a retry goes on instead of starting over. */
export type LessonProgress = {
  /** Parts already dealt with, counted through all lessons of the day. */
  load: () => Promise<number>;
  save: (parts: number) => Promise<void>;
  /** Telegram refused everything: no more attempts. */
  giveUp: () => Promise<void>;
};

const reportBlockProblem = (intensive: CatalogIntensive, lesson: CatalogLesson) => async (problem: BlockProblem) =>
  recordProblem(
    // With the version: after an edit a problem is news again.
    `lesson:${lesson.id}:v${intensive.contentVersion}:${problem.part}:${problem.kind}`,
    problem.kind === 'refused'
      ? PROBLEM_REFUSED_PART(intensive.slug, lesson.day, problem.part, problem.answer)
      : PROBLEM_UNKNOWN_BLOCK(intensive.slug, lesson.day, problem.part)
  );

/** All lessons of a day, in order. */
export async function sendCatalogLesson(
  bot: Telegraf<Context>,
  telegramId: number,
  intensive: CatalogIntensive,
  day: number,
  options: { late?: boolean; progress?: LessonProgress } = {},
  deps: SafeSendDeps = defaultSafeSendDeps
): Promise<BlocksOutcome> {
  const { late, progress } = options;
  const done = progress ? await progress.load() : 0;
  let sentAny = done > 0;
  let refusedAny = false;
  let before = 0;
  for (const lesson of lessonsForDay(intensive, day)) {
    const offset = before;
    before += lesson.blocks.length;
    if (lesson.blocks.length > 0 && before <= done) continue;
    const outcome = await sendCatalogBlocks(
      bot.telegram,
      telegramId,
      lesson.id,
      lesson.blocks,
      {
        late,
        startAt: Math.max(0, done - offset),
        onProgress: async (parts) => progress?.save(offset + parts),
        onProblem: reportBlockProblem(intensive, lesson),
      },
      deps
    );
    if (outcome.ok) sentAny = true;
    else if (!outcome.unsent) return outcome;
    else if (outcome.unsent === 'refused') refusedAny = true;
  }
  if (sentAny) return { ok: true };
  if (refusedAny) await progress?.giveUp();
  return { ok: false, reason: 'failed', unsent: refusedAny ? 'refused' : 'empty' };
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
    await ctx.answerCbQuery('⚠️ Ви не зареєстровані на цей курс');
    return;
  }
  if (decoded.path[decoded.path.length - 1]?.startsWith('c')) {
    // A choice is made once: remove the options.
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch((error: unknown) => logError('platform:choice:edit', error));
  }
  await sendCatalogBlocks(bot.telegram, ctx.from.id, found.lesson.id, blocks, {
    basePath: decoded.path,
    onProblem: reportBlockProblem(found.intensive, found.lesson),
  });
  await ctx.answerCbQuery('✅');
}
