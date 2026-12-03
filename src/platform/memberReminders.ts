import { logError, logInfo } from '../logging';
import { localClock, parseTimeOfDay } from '../scheduler/clock';
import { platformRequest } from './client';
import { isPlatformSyncEnabled } from './config';
import { zonedTimeToUtc } from './zonedTime';

/**
 * Timer for the platform's member workout reminders. At 08:00 and 19:00
 * Europe/Kyiv it asks the platform to send that slot
 * (POST /member-reminders/tick). The platform decides who gets a message and
 * never sends one twice a day, so a repeated call is harmless. On start, one
 * call for the latest slot whose time has already come today (a restart must
 * not lose it). Calls never overlap; errors are only logged.
 */
export const MEMBER_REMINDER_TIME_ZONE = 'Europe/Kyiv';

export type MemberReminderSlot = 'morning' | 'evening';

export const MEMBER_REMINDER_SLOTS: readonly { slot: MemberReminderSlot; time: string }[] = [
  { slot: 'morning', time: '08:00' },
  { slot: 'evening', time: '19:00' },
];

/** The next slot strictly after `now` (today or tomorrow), as a UTC instant. */
export function nextMemberReminder(now: Date): { slot: MemberReminderSlot; at: Date } {
  const today = localClock(now, MEMBER_REMINDER_TIME_ZONE).date;
  for (const day of [today, nextDate(today)]) {
    for (const entry of MEMBER_REMINDER_SLOTS) {
      const at = zonedTimeToUtc(day, entry.time, MEMBER_REMINDER_TIME_ZONE);
      if (at.getTime() > now.getTime()) {
        return { slot: entry.slot, at };
      }
    }
  }
  // Unreachable: tomorrow 08:00 is always ahead.
  return { slot: 'morning', at: zonedTimeToUtc(nextDate(today), '08:00', MEMBER_REMINDER_TIME_ZONE) };
}

/** The latest slot whose time today has come, or null before 08:00. */
export function dueMemberReminderToday(now: Date): MemberReminderSlot | null {
  const clock = localClock(now, MEMBER_REMINDER_TIME_ZONE);
  let due: MemberReminderSlot | null = null;
  for (const entry of MEMBER_REMINDER_SLOTS) {
    const minutes = parseTimeOfDay(entry.time);
    if (minutes !== null && clock.minutes >= minutes) {
      due = entry.slot;
    }
  }
  return due;
}

function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export type MemberRemindersHandle = { stop: () => void };

export function startMemberReminders(
  request: typeof platformRequest = platformRequest,
  now: () => Date = () => new Date()
): MemberRemindersHandle {
  if (!isPlatformSyncEnabled()) {
    logInfo('member-reminders', 'platform link is off, timer not started');
    return { stop: () => undefined };
  }
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let stopped = false;

  const tick = async (slot: MemberReminderSlot): Promise<void> => {
    if (running) {
      logInfo('member-reminders', `${slot}: previous call still running, skipped`);
      return;
    }
    running = true;
    try {
      const result = await request('POST', '/member-reminders/tick', { slot });
      if (result.ok) {
        logInfo('member-reminders', `${slot}: ${JSON.stringify(result.data)}`);
      } else {
        logError('member-reminders', `${slot}: ${result.status ?? 'network'} ${result.error}`);
      }
    } catch (error) {
      logError('member-reminders', error);
    } finally {
      running = false;
    }
  };

  const schedule = (): void => {
    if (stopped) return;
    const next = nextMemberReminder(now());
    // setTimeout caps at ~24.8 days; the next slot is at most ~13 h away.
    const delay = Math.max(1_000, next.at.getTime() - now().getTime());
    timer = setTimeout(() => {
      void tick(next.slot).finally(schedule);
    }, delay);
    timer.unref?.();
  };

  const catchUp = dueMemberReminderToday(now());
  if (catchUp) {
    void tick(catchUp);
  }
  schedule();
  logInfo('member-reminders', `timer started (${MEMBER_REMINDER_SLOTS.map((s) => s.time).join(', ')} ${MEMBER_REMINDER_TIME_ZONE})`);

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
