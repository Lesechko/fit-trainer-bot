/**
 * Calendar dates between Postgres and the bot.
 *
 * node-postgres returns DATE columns as a JS Date at local midnight (not a
 * string). String(date) gives "Sun Nov 29 2026 …" — that once landed in
 * user_courses.start_date and stopped the daily delivery for everyone.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** 'YYYY-MM-DD' from a pg DATE value (Date) or a string; null for anything else. */
export function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // pg builds DATE values with the local-time constructor: read local parts back.
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'string') {
    const match = ISO_DATE.exec(value.trim());
    return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
  }
  return null;
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/**
 * Correct start date for a broken user_courses row (the repair migration does
 * the same in SQL): a queued start keeps its date; an immediate start is the
 * later of the purchase start and the day it was applied; without a platform
 * enrollment — the day the row was created.
 */
export function repairStartDate(input: {
  notice: string | null;
  startsOn: string | null;
  appliedOn: string | null;
  createdOn: string;
}): string {
  if (input.notice === 'welcome_scheduled' && input.startsOn) return input.startsOn;
  if (input.appliedOn) {
    return input.startsOn && input.startsOn > input.appliedOn ? input.startsOn : input.appliedOn;
  }
  return input.startsOn ?? input.createdOn;
}
