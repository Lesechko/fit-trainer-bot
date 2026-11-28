import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_SCHEDULE, planDailySlots, previousDate } from './slots';
import { readSchedulerEnv } from './settings';
import { createChangeLogger } from './pausedLog';

const at = (date: string, hh: number, mm = 0) => ({ date, minutes: hh * 60 + mm });

/** Ledger has existed for a while: no first-deploy skipping. */
const OLD_EPOCH = at('2026-01-01', 0);

function plan(now: ReturnType<typeof at>, epoch = OLD_EPOCH) {
  return planDailySlots({
    now,
    lessonTime: '19:00',
    motivationTime: '10:00',
    settings: DEFAULT_SCHEDULE,
    ledgerEpoch: epoch,
  });
}

describe('previousDate', () => {
  it('crosses month and year boundaries', () => {
    assert.equal(previousDate('2026-12-01'), '2026-11-30');
    assert.equal(previousDate('2027-01-01'), '2026-12-31');
    assert.equal(previousDate('2028-03-01'), '2028-02-29');
  });
});

describe('planDailySlots', () => {
  it('sends nothing at night (22:00–09:00)', () => {
    assert.deepEqual(plan(at('2026-11-27', 22, 0)), []);
    assert.deepEqual(plan(at('2026-11-27', 23, 30)), []);
    assert.deepEqual(plan(at('2026-11-28', 3, 0)), []);
    assert.deepEqual(plan(at('2026-11-28', 8, 59)), []);
  });

  it("from 09:00 retries yesterday's lesson, labelled late", () => {
    assert.deepEqual(plan(at('2026-11-28', 9, 0)), [
      { kind: 'lesson', localDate: '2026-11-27', late: true },
    ]);
  });

  it('adds motivation at 10:00 and today\'s lesson at 19:00, yesterday first', () => {
    assert.deepEqual(plan(at('2026-11-28', 10, 0)), [
      { kind: 'lesson', localDate: '2026-11-27', late: true },
      { kind: 'motivation', localDate: '2026-11-28', late: false },
    ]);
    assert.deepEqual(plan(at('2026-11-28', 19, 0)), [
      { kind: 'lesson', localDate: '2026-11-27', late: true },
      { kind: 'lesson', localDate: '2026-11-28', late: false },
      { kind: 'motivation', localDate: '2026-11-28', late: false },
    ]);
  });

  it('catches up today\'s lesson after a restart before 22:00', () => {
    const slots = plan(at('2026-11-28', 21, 59));
    assert.ok(slots.some((s) => s.kind === 'lesson' && s.localDate === '2026-11-28' && !s.late));
  });

  it('never sends yesterday\'s motivation', () => {
    const slots = plan(at('2026-11-28', 9, 30));
    assert.ok(!slots.some((s) => s.kind === 'motivation'));
  });

  it('first deploy: skips slots the previous process owned, including yesterday', () => {
    const deployedAt = at('2026-11-28', 9, 15);
    // Yesterday's 19:00 was the old process's job; today's 10:00 and 19:00 are ours.
    assert.deepEqual(plan(at('2026-11-28', 9, 30), deployedAt), []);
    assert.deepEqual(plan(at('2026-11-28', 10, 0), deployedAt), [
      { kind: 'motivation', localDate: '2026-11-28', late: false },
    ]);
    // Next morning, the 28th's lesson is ours to catch up.
    assert.deepEqual(plan(at('2026-11-29', 9, 0), deployedAt), [
      { kind: 'lesson', localDate: '2026-11-28', late: true },
    ]);
  });

  it('a course without times plans nothing', () => {
    assert.deepEqual(
      planDailySlots({ now: at('2026-11-28', 19, 0), settings: DEFAULT_SCHEDULE, ledgerEpoch: OLD_EPOCH }),
      []
    );
  });
});

describe('readSchedulerEnv', () => {
  const testVars = {
    SCHEDULE_LESSON_TIME: '12:30',
    SCHEDULE_MOTIVATION_TIME: '12:00',
    SCHEDULE_CUTOFF_TIME: '23:00',
    SCHEDULE_LATE_LESSON_TIME: '08:00',
    SCHEDULER_CLOCK_OFFSET_MINUTES: '600',
  };

  it('ignores every override unless BOT_ENV=test', () => {
    assert.deepEqual(readSchedulerEnv({ ...testVars, NODE_ENV: 'production' }), {
      paused: false,
      isTest: false,
      settings: DEFAULT_SCHEDULE,
      clockOffsetMinutes: 0,
    });
  });

  it('applies valid overrides in the test environment', () => {
    assert.deepEqual(readSchedulerEnv({ ...testVars, BOT_ENV: 'test' }), {
      paused: false,
      isTest: true,
      settings: { cutoff: '23:00', lateLessonTime: '08:00' },
      lessonTimeOverride: '12:30',
      motivationTimeOverride: '12:00',
      clockOffsetMinutes: 600,
    });
  });

  it('drops malformed values', () => {
    const env = readSchedulerEnv({ BOT_ENV: 'test', SCHEDULE_LESSON_TIME: '25:00', SCHEDULER_CLOCK_OFFSET_MINUTES: 'x' });
    assert.equal(env.lessonTimeOverride, undefined);
    assert.equal(env.clockOffsetMinutes, 0);
  });
});

describe('DELIVERY_PAUSED', () => {
  it('works in every environment and only for an explicit true', () => {
    assert.equal(readSchedulerEnv({ DELIVERY_PAUSED: 'true' }).paused, true);
    assert.equal(readSchedulerEnv({ DELIVERY_PAUSED: 'TRUE', BOT_ENV: 'test' }).paused, true);
    assert.equal(readSchedulerEnv({ DELIVERY_PAUSED: '1' }).paused, false);
    assert.equal(readSchedulerEnv({}).paused, false);
  });

  it('logs a paused slot only when its count changes', () => {
    const lines: string[] = [];
    const log = createChangeLogger((line) => lines.push(line));

    log('lesson healthy-joints 2026-11-28', 3);
    log('lesson healthy-joints 2026-11-28', 3);
    log('motivation healthy-joints 2026-11-28', 0);
    log('lesson healthy-joints 2026-11-28', 2);

    assert.deepEqual(lines, [
      'lesson healthy-joints 2026-11-28: 3',
      'motivation healthy-joints 2026-11-28: 0',
      'lesson healthy-joints 2026-11-28: 2',
    ]);
  });
});
