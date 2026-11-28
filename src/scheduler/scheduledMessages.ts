import { logError } from '../logging';

/**
 * Delayed messages that must survive a restart (they used to live in setTimeout).
 *
 * - `funnel`: step `step` of a course's Instagram funnel follow-ups; after it is
 *   sent, step + 1 is scheduled (each delay counts from the previous send).
 * - `followup`: a message's own `followUpMessages`, scheduled when it is sent.
 */
/** `welcome`: 09:00 greeting of a queued intensive (message_id = enrollment id). */
export type ScheduledKind = 'funnel' | 'followup' | 'welcome';

export type ScheduledMessage = {
  id: number;
  telegramId: number;
  kind: ScheduledKind;
  courseSlug: string;
  messageId: string;
  step: number | null;
  attempts: number;
};

export type NewScheduledMessage = Omit<ScheduledMessage, 'id' | 'attempts'> & {
  dueAt: Date;
};

export type HandleResult = 'sent' | 'blocked' | 'failed' | 'skipped';

export interface ScheduledMessageStore {
  /** Idempotent: the same message for the same person and step is stored once. */
  schedule(message: NewScheduledMessage): Promise<void>;
  /** Due `pending` rows, switched to `sending` (other workers skip them). */
  claimDue(limit: number): Promise<ScheduledMessage[]>;
  finish(id: number, status: 'sent' | 'failed' | 'skipped', reason?: string): Promise<void>;
  retryLater(id: number, dueAt: Date, reason: string): Promise<void>;
  /**
   * Rows left in `sending` by a process that died mid-send. Marked failed, not
   * resent: a duplicate is worse than a missing reminder.
   */
  recoverInterrupted(olderThan: Date): Promise<number>;
  /** Pending rows already due (for the paused-delivery log). */
  countDue(): Promise<number>;
  /** Drop everything planned for a person (used by /deleteuser). */
  cancelForUser(telegramId: number): Promise<void>;
}

export const MAX_MESSAGE_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 5 * 60 * 1000;

export function dedupeKey(message: Omit<NewScheduledMessage, 'dueAt'>): string {
  const step = message.step === null ? '-' : String(message.step);
  return `${message.kind}:${message.courseSlug}:${step}:${message.messageId}:${message.telegramId}`;
}

export async function processDueMessages(input: {
  store: ScheduledMessageStore;
  handle: (message: ScheduledMessage) => Promise<HandleResult>;
  now: () => Date;
  batchSize?: number;
}): Promise<Record<HandleResult, number>> {
  const summary: Record<HandleResult, number> = { sent: 0, blocked: 0, failed: 0, skipped: 0 };
  const due = await input.store.claimDue(input.batchSize ?? 25);

  for (const message of due) {
    let result: HandleResult;
    try {
      result = await input.handle(message);
    } catch (error) {
      logError(`scheduled:${message.kind}`, error);
      result = 'failed';
    }
    summary[result] += 1;

    try {
      if (result === 'sent') {
        await input.store.finish(message.id, 'sent');
      } else if (result === 'blocked') {
        await input.store.finish(message.id, 'skipped', 'blocked');
      } else if (result === 'skipped') {
        await input.store.finish(message.id, 'skipped', 'unknown_message');
      } else if (message.attempts < MAX_MESSAGE_ATTEMPTS) {
        await input.store.retryLater(
          message.id,
          new Date(input.now().getTime() + RETRY_DELAY_MS),
          'send_failed'
        );
      } else {
        await input.store.finish(message.id, 'failed', 'send_failed');
      }
    } catch (error) {
      logError(`scheduled:${message.kind}:finish`, error);
    }
  }

  return summary;
}
