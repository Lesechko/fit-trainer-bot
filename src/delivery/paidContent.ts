import type { Telegram } from 'telegraf';
import { COMPLETION_BUTTON_TEXT } from '../messages';
import type { CustomButton } from '../types';
import { defaultSafeSendDeps, safeSend, type SafeSendDeps, type SendOutcome } from './safeSend';

/**
 * Paid course material: cannot be forwarded or saved by the recipient.
 * Not used for the free Instagram lesson (sharing it is fine) or admin-only replies.
 */
export const PAID_CONTENT = { protect_content: true } as const;

export type LessonButton = { text: string; callback_data: string };

export type TelegramSender = Pick<Telegram, 'sendVideo' | 'sendMessage'>;

export function buildLessonButtons(input: {
  courseId: number;
  day: number;
  trackCompletion: boolean;
  isCompleted: boolean;
  customButtons?: CustomButton[];
}): LessonButton[] {
  const buttons: LessonButton[] = [];

  if (input.trackCompletion && !input.isCompleted) {
    buttons.push({
      text: COMPLETION_BUTTON_TEXT,
      callback_data: `complete_${input.courseId}_${input.day}`,
    });
  }

  for (const customButton of input.customButtons ?? []) {
    buttons.push({
      text: customButton.text,
      callback_data: `custom_${input.courseId}_${input.day}_${customButton.id}`,
    });
  }

  return buttons;
}

/**
 * Video with its title, then the description with buttons (if any).
 * Stops after the video when the person blocked the bot or the send failed.
 */
export async function sendLessonContent(
  telegram: TelegramSender,
  telegramId: number,
  lesson: {
    videoFileId: string;
    caption: string;
    description?: string;
    buttons: LessonButton[];
  },
  scope: string,
  deps: SafeSendDeps = defaultSafeSendDeps
): Promise<SendOutcome> {
  const video = await safeSend(
    telegramId,
    `${scope}:video`,
    () =>
      telegram.sendVideo(telegramId, lesson.videoFileId, {
        caption: lesson.caption,
        parse_mode: 'HTML',
        ...PAID_CONTENT,
      }),
    deps
  );

  if (!video.ok || !lesson.description) {
    return video;
  }

  const description = lesson.description;
  return safeSend(
    telegramId,
    `${scope}:description`,
    () =>
      telegram.sendMessage(telegramId, description, {
        parse_mode: 'HTML',
        ...PAID_CONTENT,
        ...(lesson.buttons.length > 0
          ? { reply_markup: { inline_keyboard: [lesson.buttons] } }
          : {}),
      }),
    deps
  );
}
