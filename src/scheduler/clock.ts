/** Wall-clock date and minutes since midnight in a time zone. */
export type LocalClock = {
  /** YYYY-MM-DD */
  date: string;
  /** 0..1439 */
  minutes: number;
};

export function localClock(now: Date, timeZone: string): LocalClock {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const hour = Number(get('hour'));
  const minute = Number(get('minute'));

  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: hour * 60 + minute,
  };
}

/** "19:00" → 1140; null when malformed. */
export function parseTimeOfDay(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    return null;
  }
  return hour * 60 + minute;
}

/** The slot `time` today has come (catch-up runs until the end of the local day). */
export function isSlotDue(clock: LocalClock, time: string): boolean {
  const slot = parseTimeOfDay(time);
  return slot !== null && clock.minutes >= slot;
}

/**
 * True when today's slot was already due before the delivery ledger existed.
 * The process that ran before this release has no ledger, so such a slot may
 * have been sent already: skip it instead of risking a duplicate.
 */
export function slotPredatesLedger(
  today: LocalClock,
  time: string,
  ledgerEpoch: LocalClock
): boolean {
  const slot = parseTimeOfDay(time);
  if (slot === null) {
    return false;
  }
  if (today.date < ledgerEpoch.date) {
    return true;
  }
  return today.date === ledgerEpoch.date && slot <= ledgerEpoch.minutes;
}
