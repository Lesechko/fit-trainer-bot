import { Context, Telegraf } from 'telegraf';
import type { InlineKeyboardButton } from '@telegraf/types/markup';
import type { FlexibleMessage, InstagramMessages } from '../../../courses/messages/instagram/types';
import { COURSES } from '../../../config';
import { safeSend, type SendOutcome } from '../../../delivery/safeSend';
import { logError, logWarn } from '../../../logging';
import { pgScheduledMessageStore } from '../../../scheduler/scheduledMessageStore';
import type {
  HandleResult,
  ScheduledMessage,
  ScheduledMessageStore,
} from '../../../scheduler/scheduledMessages';
import { nextFunnelStep, planFollowUps } from './followUpPlan';
import { sendScheduledWelcome } from '../../../platform/lessons';

/**
 * Find response message by callback_data
 */
export function findResponseMessageByCallback(
  instagramMessages: InstagramMessages | undefined,
  callbackData: string
): FlexibleMessage | null {
  if (!instagramMessages) {
    return null;
  }

  for (const message of Object.values(instagramMessages)) {
    if (message.buttons) {
      for (const btn of message.buttons) {
        if (btn.callback_data === callbackData && btn.responseMessageId) {
          return resolveMessageById(instagramMessages, btn.responseMessageId);
        }
      }
    }
  }

  return null;
}

/**
 * Enrich buttons with payment URL where needed.
 * Matches callback_data instagram_payment_{courseSlug}.
 */
export function enrichButtonsWithPaymentUrl(
  message: FlexibleMessage,
  paymentUrl: string | undefined,
  courseSlug: string
): void {
  if (!message.buttons || !paymentUrl) {
    return;
  }

  const paymentCallback = `instagram_payment_${courseSlug}`;
  for (const btn of message.buttons) {
    if (btn.callback_data === paymentCallback) {
      btn.url = paymentUrl;
      delete btn.callback_data;
    }
  }
}

/**
 * Resolve a message by ID from the instagramMessages object
 */
export function resolveMessageById(
  messages: InstagramMessages,
  messageId: string
): FlexibleMessage | null {
  return messages[messageId] || null;
}

/**
 * Build reply markup from buttons
 */
function buildReplyMarkup(
  buttons?: FlexibleMessage['buttons']
): { inline_keyboard: InlineKeyboardButton[][] } | undefined {
  if (!buttons || buttons.length === 0) {
    return undefined;
  }

  const rows: InlineKeyboardButton[][] = [];
  for (const btn of buttons) {
    if (btn.url) {
      rows.push([{ text: btn.text, url: btn.url }]);
    } else if (btn.callback_data) {
      rows.push([{ text: btn.text, callback_data: btn.callback_data }]);
    }
  }

  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

/**
 * Store the message's own follow-ups (they used to be in-memory timers).
 */
async function scheduleOwnFollowUps(
  store: ScheduledMessageStore,
  telegramId: number,
  message: FlexibleMessage,
  courseSlug: string,
  instagramMessages: InstagramMessages | undefined,
  sentAt: Date
): Promise<void> {
  const planned = planFollowUps(message, instagramMessages, sentAt, (reason) =>
    logWarn('instagram:follow-up', reason)
  );
  for (const item of planned) {
    await store.schedule({
      telegramId,
      kind: 'followup',
      courseSlug,
      messageId: item.messageId,
      step: null,
      dueAt: item.dueAt,
    });
  }
}

/**
 * Store the next Instagram funnel step at or after `fromIndex`.
 */
export async function scheduleFunnelStep(
  telegramId: number,
  courseSlug: string,
  fromIndex: number,
  from: Date,
  store: ScheduledMessageStore = pgScheduledMessageStore
): Promise<void> {
  const funnel = COURSES.find((c) => c.slug === courseSlug)?.instagramFunnel;
  const next = nextFunnelStep(
    funnel?.followUpMessages,
    funnel?.instagramMessages,
    fromIndex,
    from,
    (reason) => logWarn('instagram:funnel', reason)
  );
  if (!next) {
    return;
  }
  await store.schedule({
    telegramId,
    kind: 'funnel',
    courseSlug,
    messageId: next.messageId,
    step: next.step,
    dueAt: next.dueAt,
  });
}

/**
 * Send a flexible message now and store its follow-ups. Never throws for
 * Telegram errors.
 */
export async function sendFlexibleMessage(
  bot: Telegraf<Context>,
  telegramId: number,
  message: FlexibleMessage,
  courseSlug: string,
  instagramMessages?: InstagramMessages,
  store: ScheduledMessageStore = pgScheduledMessageStore
): Promise<SendOutcome> {
  const replyMarkup = buildReplyMarkup(message.buttons);

  const outcome = await safeSend(telegramId, 'instagram:message', () =>
    bot.telegram.sendMessage(telegramId, message.text, {
      parse_mode: 'HTML',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    })
  );

  if (outcome.ok) {
    try {
      await scheduleOwnFollowUps(
        store,
        telegramId,
        message,
        courseSlug,
        instagramMessages,
        new Date()
      );
    } catch (error) {
      logError('instagram:follow-up:schedule', error);
    }
  }

  return outcome;
}

/**
 * Sends one stored message when it is due (called by the scheduler loop).
 */
export function createScheduledMessageHandler(
  bot: Telegraf<Context>,
  store: ScheduledMessageStore = pgScheduledMessageStore
): (message: ScheduledMessage) => Promise<HandleResult> {
  return async (scheduled) => {
    if (scheduled.kind === 'welcome') {
      return sendScheduledWelcome(bot, {
        telegramId: scheduled.telegramId,
        courseSlug: scheduled.courseSlug,
        enrollmentId: scheduled.messageId,
      });
    }
    const course = COURSES.find((c) => c.slug === scheduled.courseSlug);
    const instagramMessages = course?.instagramFunnel?.instagramMessages;
    const message = instagramMessages
      ? resolveMessageById(instagramMessages, scheduled.messageId)
      : null;

    if (!message) {
      logWarn('scheduled', `message not found: ${scheduled.courseSlug}/${scheduled.messageId}`);
      return 'skipped';
    }

    const outcome = await sendFlexibleMessage(
      bot,
      scheduled.telegramId,
      message,
      scheduled.courseSlug,
      instagramMessages,
      store
    );

    if (!outcome.ok) {
      return outcome.reason;
    }

    if (scheduled.kind === 'funnel' && scheduled.step !== null) {
      try {
        await scheduleFunnelStep(
          scheduled.telegramId,
          scheduled.courseSlug,
          scheduled.step + 1,
          new Date(),
          store
        );
      } catch (error) {
        logError('instagram:funnel:schedule', error);
      }
    }

    return 'sent';
  };
}
