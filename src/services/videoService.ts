import { Context, Telegraf } from 'telegraf';
import { QueryResult } from 'pg';
import { db } from '../db';
import { COURSES, VIDEO_DIFFICULTY } from '../config';
import { dayCaption, withLateLabel } from '../messages';
import { getDayConfig } from './courseService';
import { isLessonCompleted } from './lessonService';
import { CourseVideoRow, UserRow, DifficultyChoice } from '../types';
import { safeSend, type SendOutcome } from '../delivery/safeSend';
import { PAID_CONTENT, buildLessonButtons, sendLessonContent } from '../delivery/paidContent';
import { logWarn } from '../logging';

/** Outcome of sending one course day. `missing` = no video uploaded for that day. */
export type DayVideoResult = 'sent' | 'blocked' | 'failed' | 'missing';

export function outcomeToResult(outcome: SendOutcome): 'sent' | 'blocked' | 'failed' {
  return outcome.ok ? 'sent' : outcome.reason;
}

/**
 * Send difficulty choice message with buttons to a user
 */
export async function sendDifficultyChoiceMessage(
  bot: Telegraf<Context>,
  telegramId: number,
  courseId: number,
  day: number,
  difficultyChoice: DifficultyChoice
): Promise<SendOutcome> {
  const easyText = difficultyChoice.easyButtonText || 'Легший';
  const hardText = difficultyChoice.hardButtonText || 'Складніший';

  return safeSend(telegramId, 'lesson:difficulty-choice', () =>
    bot.telegram.sendMessage(telegramId, difficultyChoice.message, {
      parse_mode: 'HTML',
      ...PAID_CONTENT,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: easyText,
              callback_data: `difficulty_${courseId}_${day}_${VIDEO_DIFFICULTY.EASY}`,
            },
            {
              text: hardText,
              callback_data: `difficulty_${courseId}_${day}_${VIDEO_DIFFICULTY.HARD}`,
            },
          ],
        ],
      },
    })
  );
}

/**
 * Send a specific day's video (and its description with buttons) to a user.
 * Telegram errors never throw (see safeSend); DB errors do.
 */
export async function sendDayVideoToUser(
  bot: Telegraf<Context>,
  telegramId: number,
  courseId: number,
  courseSlug: string,
  day: number,
  options: { late?: boolean } = {}
): Promise<DayVideoResult> {
  const courseConfig = COURSES.find((c) => c.slug === courseSlug);
  if (!courseConfig) {
    logWarn('lesson:send-day', `course config not found: ${courseSlug}`);
    return 'failed';
  }

  const videosRes: QueryResult<Pick<CourseVideoRow, 'file_id'>> = await db.query(
    'SELECT file_id FROM course_videos WHERE course_id = $1 AND day = $2 AND video_type = $3',
    [courseId, day, 'daily']
  );
  const videoFileId = videosRes.rows[0]?.file_id;

  if (!videoFileId) {
    logWarn('lesson:send-day', `no video for ${courseSlug} day ${day}`);
    return 'missing';
  }

  const dayConfig = getDayConfig(courseConfig, day);
  const title = dayConfig?.videoTitle || dayCaption(day);
  const caption = options.late ? withLateLabel(title) : title;

  // The description needs the internal user id for the completion button.
  let description: string | undefined;
  let buttons: ReturnType<typeof buildLessonButtons> = [];

  if (dayConfig?.videoDescription) {
    const userRes: QueryResult<Pick<UserRow, 'id'>> = await db.query(
      'SELECT id FROM users WHERE telegram_id = $1',
      [telegramId]
    );
    const userId = userRes.rows[0]?.id;

    if (userId) {
      const trackCompletion = courseConfig.trackLessonCompletion !== false;
      const isCompleted = trackCompletion
        ? await isLessonCompleted(userId, courseId, day)
        : false;
      description = dayConfig.videoDescription;
      buttons = buildLessonButtons({
        courseId,
        day,
        trackCompletion,
        isCompleted,
        customButtons: dayConfig.customButtons,
      });
    }
  }

  const outcome = await sendLessonContent(
    bot.telegram,
    telegramId,
    { videoFileId, caption, description, buttons },
    'lesson:send-day'
  );
  return outcomeToResult(outcome);
}
