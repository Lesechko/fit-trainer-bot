import { Context, Telegraf } from 'telegraf';
import type { CourseStaticConfig } from '../types';
import { getDayConfig, getMotivationMessage } from '../services/courseService';
import {
  outcomeToResult,
  sendDayVideoToUser,
  sendDifficultyChoiceMessage,
} from '../services/videoService';
import { safeSend } from '../delivery/safeSend';
import { PAID_CONTENT } from '../delivery/paidContent';
import {
  REVIEW_REQUEST_MESSAGE,
  REVIEW_LEAVE_BUTTON_TEXT,
  REVIEW_DONE_BUTTON_TEXT,
  withLateLabel,
} from '../messages';
import type { DailyTarget, DeliveryResult } from './dailyDelivery';
import { planLesson } from './lessonPlan';

export { lessonMaxDay } from './lessonPlan';

export type ScheduledCourse = {
  id: number;
  slug: string;
  config: CourseStaticConfig;
};

/**
 * `late`: the lesson of `target.day` missed yesterday after the cutoff, sent
 * this morning with a «Вчорашній урок» label. The course day is unchanged.
 */
export async function deliverLesson(
  bot: Telegraf<Context>,
  course: ScheduledCourse,
  target: DailyTarget,
  options: { late: boolean } = { late: false }
): Promise<DeliveryResult> {
  const plan = planLesson(course.config, target.day);

  switch (plan) {
    case 'skip':
      return 'skipped';

    case 'review': {
      const reviewFormUrl = course.config.reviewFormUrl as string;
      const outcome = await safeSend(target.telegramId, 'lesson:review-form', () =>
        bot.telegram.sendMessage(target.telegramId, REVIEW_REQUEST_MESSAGE, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: REVIEW_LEAVE_BUTTON_TEXT, url: reviewFormUrl }],
              [{ text: REVIEW_DONE_BUTTON_TEXT, callback_data: `review_completed_${course.id}` }],
            ],
          },
        })
      );
      return outcomeToResult(outcome);
    }

    case 'difficulty': {
      const choice = getDayConfig(course.config, target.day)?.difficultyChoice;
      if (!choice) {
        return 'skipped';
      }
      const outcome = await sendDifficultyChoiceMessage(
        bot,
        target.telegramId,
        course.id,
        target.day,
        options.late ? { ...choice, message: withLateLabel(choice.message) } : choice
      );
      return outcomeToResult(outcome);
    }

    case 'video': {
      const result = await sendDayVideoToUser(
        bot,
        target.telegramId,
        course.id,
        course.slug,
        target.day,
        { late: options.late }
      );
      // No video uploaded yet: retried on the next ticks (up to the attempt limit).
      return result === 'missing' ? 'failed' : result;
    }

    default: {
      const _exhaustive: never = plan;
      return _exhaustive;
    }
  }
}

export async function deliverMotivation(
  bot: Telegraf<Context>,
  course: ScheduledCourse,
  target: DailyTarget
): Promise<DeliveryResult> {
  const text = getMotivationMessage(course.config, target.day);
  if (!text) {
    return 'skipped';
  }
  const outcome = await safeSend(target.telegramId, 'motivation', () =>
    bot.telegram.sendMessage(target.telegramId, text, {
      parse_mode: 'HTML',
      ...PAID_CONTENT,
    })
  );
  return outcomeToResult(outcome);
}
