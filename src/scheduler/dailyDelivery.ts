import { logError, logInfo } from '../logging';
import { mapWithConcurrency } from '../delivery/safeSend';

export type DailyKind = 'lesson' | 'motivation';

export type DailyTarget = {
  userCourseId: number;
  userId: number;
  telegramId: number;
  /** 1-based course day for the local date being delivered. */
  day: number;
  /** Platform enrollment (null for rows from before the platform link). */
  enrollmentId?: string | null;
  /** Queued start: day 1 comes at the lesson time instead of the «Почати» button. */
  day1Auto?: boolean;
};

export type DeliveryResult = 'sent' | 'blocked' | 'failed' | 'skipped';

/** Ledger rows: one per (enrollment, kind, day). Restart / removal cascades them away. */
export interface DailyStore {
  /** Enrollments due for `kind` on `localDate` that have no finished ledger row. */
  listTargets(input: {
    courseId: number;
    kind: DailyKind;
    localDate: string;
    maxDay: number;
    maxAttempts: number;
  }): Promise<DailyTarget[]>;
  /** Atomically take the slot. False when another run already has it. */
  claim(input: {
    target: DailyTarget;
    kind: DailyKind;
    localDate: string;
    maxAttempts: number;
  }): Promise<boolean>;
  finish(input: {
    target: DailyTarget;
    kind: DailyKind;
    status: DeliveryResult;
  }): Promise<void>;
}

export type DailyRunSummary = Record<DeliveryResult, number> & { claimedElsewhere: number };

export const MAX_DAILY_ATTEMPTS = 3;

/**
 * Sends one kind of daily content for one course and local date.
 * Safe to run repeatedly (every tick, after a restart, from /senddaily):
 * the ledger claim guarantees at most one send per slot.
 */
export async function runDailyKind(input: {
  store: DailyStore;
  courseId: number;
  courseSlug: string;
  kind: DailyKind;
  localDate: string;
  maxDay: number;
  deliver: (target: DailyTarget) => Promise<DeliveryResult>;
  concurrency?: number;
}): Promise<DailyRunSummary> {
  const summary: DailyRunSummary = {
    sent: 0,
    blocked: 0,
    failed: 0,
    skipped: 0,
    claimedElsewhere: 0,
  };

  const targets = await input.store.listTargets({
    courseId: input.courseId,
    kind: input.kind,
    localDate: input.localDate,
    maxDay: input.maxDay,
    maxAttempts: MAX_DAILY_ATTEMPTS,
  });

  if (targets.length === 0) {
    return summary;
  }

  await mapWithConcurrency(targets, input.concurrency ?? 5, async (target) => {
    let claimed = false;
    try {
      claimed = await input.store.claim({
        target,
        kind: input.kind,
        localDate: input.localDate,
        maxAttempts: MAX_DAILY_ATTEMPTS,
      });
    } catch (error) {
      logError(`daily:${input.kind}:claim`, error);
      summary.failed += 1;
      return;
    }

    if (!claimed) {
      summary.claimedElsewhere += 1;
      return;
    }

    let result: DeliveryResult;
    try {
      result = await input.deliver(target);
    } catch (error) {
      logError(`daily:${input.kind}:deliver`, error);
      result = 'failed';
    }

    summary[result] += 1;

    try {
      await input.store.finish({ target, kind: input.kind, status: result });
    } catch (error) {
      // The row stays 'sending': never resent (at most once), visible in the DB.
      logError(`daily:${input.kind}:finish`, error);
    }
  });

  logInfo(
    `daily:${input.kind}`,
    `${input.courseSlug} ${input.localDate}: sent ${summary.sent}, blocked ${summary.blocked}, failed ${summary.failed}, skipped ${summary.skipped}`
  );

  return summary;
}
