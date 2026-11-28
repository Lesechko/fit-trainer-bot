import type { FlexibleMessage, InstagramMessages } from '../../../courses/messages/instagram/types';
import { parseDelayToMs } from './delayUtils';

export type FollowUpConfig = { messageId: string; delay: string };

export type PlannedMessage = { messageId: string; dueAt: Date };

/**
 * A message's own follow-ups, each counted from `sentAt`.
 * Unknown ids and bad delays are dropped (logged by the caller's `onSkip`).
 */
export function planFollowUps(
  message: FlexibleMessage,
  messages: InstagramMessages | undefined,
  sentAt: Date,
  onSkip: (reason: string) => void = () => undefined
): PlannedMessage[] {
  if (!message.followUpMessages || !messages) {
    return [];
  }

  const planned: PlannedMessage[] = [];
  for (const followUp of message.followUpMessages) {
    if (!messages[followUp.messageId]) {
      onSkip(`follow-up message not found: ${followUp.messageId}`);
      continue;
    }
    const delayMs = parseDelayToMs(followUp.delay);
    if (delayMs === null) {
      onSkip(`invalid delay: ${followUp.delay}`);
      continue;
    }
    planned.push({ messageId: followUp.messageId, dueAt: new Date(sentAt.getTime() + delayMs) });
  }
  return planned;
}

/**
 * Next valid funnel step at or after `fromIndex`, due `delay` after `from`.
 * Steps with a bad delay or unknown message are skipped, as before.
 */
export function nextFunnelStep(
  followUps: readonly FollowUpConfig[] | undefined,
  messages: InstagramMessages | undefined,
  fromIndex: number,
  from: Date,
  onSkip: (reason: string) => void = () => undefined
): (PlannedMessage & { step: number }) | null {
  if (!followUps || !messages) {
    return null;
  }

  for (let index = fromIndex; index < followUps.length; index += 1) {
    const followUp = followUps[index];
    const delayMs = parseDelayToMs(followUp.delay);
    if (delayMs === null) {
      onSkip(`invalid delay: ${followUp.delay}`);
      continue;
    }
    if (!messages[followUp.messageId]) {
      onSkip(`message not found: ${followUp.messageId}`);
      continue;
    }
    return {
      step: index,
      messageId: followUp.messageId,
      dueAt: new Date(from.getTime() + delayMs),
    };
  }
  return null;
}
