import type { EnrollNotice } from './commandRules';

export type ApplyDecision =
  | { kind: 'insert' }
  | { kind: 'replace_finished' }
  | { kind: 'reject'; reason: 'unknown_intensive' | 'already_active' };

/** Days between two YYYY-MM-DD dates (b − a). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * What to do with an enrollment for (person, intensive):
 * - the bot does not know the intensive → reject, nothing is stored or reported;
 * - a running pass of the same intensive → reject (progress is never erased);
 * - a finished or revoked earlier pass → replace it (a new pass from day 1);
 * - nothing yet → insert.
 */
export function decideApply(input: {
  intensiveKnown: boolean;
  existing: { status: string; startDate: string } | null;
  maxDay: number;
  today: string;
}): ApplyDecision {
  if (!input.intensiveKnown) return { kind: 'reject', reason: 'unknown_intensive' };
  if (!input.existing) return { kind: 'insert' };
  if (input.existing.status === 'revoked') return { kind: 'replace_finished' };
  const day = daysBetween(input.existing.startDate.slice(0, 10), input.today) + 1;
  return day > input.maxDay ? { kind: 'replace_finished' } : { kind: 'reject', reason: 'already_active' };
}

/**
 * Day 1 for an immediate start is the day it is applied (a late first /start
 * must not shift the programme into the past). A queued start keeps its date.
 */
export function resolveStartDate(input: { notice: EnrollNotice; startsOn: string | null; today: string }): string {
  if (input.notice === 'welcome_scheduled') return input.startsOn ?? input.today;
  if (!input.startsOn) return input.today;
  return input.startsOn > input.today ? input.startsOn : input.today;
}

export type StoredEnrollmentStatus = 'pending' | 'queued' | 'applied' | 'revoked' | 'rejected';

/**
 * Status after an enroll command meets what is stored. A revoke wins whenever
 * it came first (review 4); an applied enrollment is not re-opened by a
 * repeated enroll.
 */
export function mergeEnrollStatus(stored: StoredEnrollmentStatus | null, incoming: 'pending' | 'queued'): StoredEnrollmentStatus {
  if (stored === 'revoked' || stored === 'applied') return stored;
  return incoming;
}
