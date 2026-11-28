import { parseTimeOfDay, slotPredatesLedger, type LocalClock } from './clock';
import type { DailyKind } from './dailyDelivery';

export type ScheduleSettings = {
  /** No scheduled course sends at or after this time (local). */
  cutoff: string;
  /** Next morning: when a lesson missed after the cutoff is sent, marked as yesterday's. */
  lateLessonTime: string;
};

export const DEFAULT_SCHEDULE: ScheduleSettings = {
  cutoff: '22:00',
  lateLessonTime: '09:00',
};

export type PlannedSlot = {
  kind: DailyKind;
  /** The course date the content belongs to (decides the course day). */
  localDate: string;
  /** Yesterday's lesson sent this morning: labelled, programme not shifted. */
  late: boolean;
};

/** YYYY-MM-DD minus one calendar day. */
export function previousDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d) - 86_400_000);
  return prev.toISOString().slice(0, 10);
}

function inWindow(clock: LocalClock, from: string, until: string): boolean {
  const start = parseTimeOfDay(from);
  const end = parseTimeOfDay(until);
  return start !== null && end !== null && clock.minutes >= start && clock.minutes < end;
}

/**
 * Which daily slots this tick should (re)try. The ledger decides who still
 * needs them, so returning a slot again on the next tick is harmless.
 *
 * - Today's lesson: from `lessonTime` until the cutoff (22:00).
 * - Yesterday's lesson, for whoever did not get it by the cutoff: next day
 *   from 09:00 until the cutoff, labelled. Listed before today's lesson.
 * - Motivation: from its time until the cutoff, today only (never next day).
 * - Slots that were due before the ledger existed are skipped (first deploy).
 */
export function planDailySlots(input: {
  now: LocalClock;
  lessonTime?: string;
  motivationTime?: string;
  settings: ScheduleSettings;
  ledgerEpoch: LocalClock;
}): PlannedSlot[] {
  const { now, settings, ledgerEpoch } = input;
  const slots: PlannedSlot[] = [];
  const yesterday = previousDate(now.date);

  if (input.lessonTime) {
    const yesterdaySlot: LocalClock = { date: yesterday, minutes: 0 };
    if (
      inWindow(now, settings.lateLessonTime, settings.cutoff) &&
      !slotPredatesLedger(yesterdaySlot, input.lessonTime, ledgerEpoch)
    ) {
      slots.push({ kind: 'lesson', localDate: yesterday, late: true });
    }
    if (
      inWindow(now, input.lessonTime, settings.cutoff) &&
      !slotPredatesLedger(now, input.lessonTime, ledgerEpoch)
    ) {
      slots.push({ kind: 'lesson', localDate: now.date, late: false });
    }
  }

  if (
    input.motivationTime &&
    inWindow(now, input.motivationTime, settings.cutoff) &&
    !slotPredatesLedger(now, input.motivationTime, ledgerEpoch)
  ) {
    slots.push({ kind: 'motivation', localDate: now.date, late: false });
  }

  return slots;
}
