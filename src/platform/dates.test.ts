import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { types } from 'pg';

import { isIsoDate, repairStartDate, toIsoDate } from './dates';

// What node-postgres hands to our code for a DATE column (OID 1082).
const pgDate = (text: string): unknown => types.getTypeParser(1082)(text);

describe('toIsoDate (the 29.11 bug)', () => {
  it('a pg DATE value is a Date object, and String() of it is not a date', () => {
    const value = pgDate('2026-11-29');
    assert.ok(value instanceof Date);
    assert.equal(String(value).slice(0, 10), 'Sun Nov 29'); // what broke the scheduler
  });

  it('turns the pg Date object into YYYY-MM-DD', () => {
    assert.equal(toIsoDate(pgDate('2026-11-29')), '2026-11-29');
    assert.equal(toIsoDate(pgDate('2027-01-01')), '2027-01-01');
    assert.equal(toIsoDate(new Date(2026, 10, 29)), '2026-11-29');
  });

  it('accepts ISO strings, rejects anything else', () => {
    assert.equal(toIsoDate('2026-11-29'), '2026-11-29');
    assert.equal(toIsoDate('2026-11-29T00:00:00.000Z'), '2026-11-29');
    assert.equal(toIsoDate('Sun Nov 29'), null);
    assert.equal(toIsoDate(null), null);
    assert.equal(toIsoDate(new Date('nope')), null);
    assert.equal(isIsoDate('2026-11-29'), true);
    assert.equal(isIsoDate('Sun Nov 29'), false);
  });
});

describe('repairStartDate (rule of the repair migration)', () => {
  it('immediate start: the later of purchase start and the day applied (Margo: 29.11)', () => {
    assert.equal(repairStartDate({ notice: 'welcome', startsOn: '2026-11-29', appliedOn: '2026-11-29', createdOn: '2026-11-29' }), '2026-11-29');
    assert.equal(repairStartDate({ notice: 'welcome', startsOn: '2026-11-20', appliedOn: '2026-11-29', createdOn: '2026-11-29' }), '2026-11-29');
  });

  it('queued start keeps its date; no platform enrollment → the day the row was created', () => {
    assert.equal(repairStartDate({ notice: 'welcome_scheduled', startsOn: '2026-12-02', appliedOn: '2026-11-29', createdOn: '2026-11-29' }), '2026-12-02');
    assert.equal(repairStartDate({ notice: null, startsOn: null, appliedOn: null, createdOn: '2026-11-29' }), '2026-11-29');
  });
});

describe('scheduler query and data repair are in place', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', '..', 'src', p), 'utf8');

  it('casts only well-formed start dates (one bad row cannot stop everyone)', () => {
    const store = read('scheduler/dailyStore.ts');
    assert.match(store, /CASE WHEN uc\.start_date ~ '\^\[0-9\]\{4\}-\[0-9\]\{2\}-\[0-9\]\{2\}\$' THEN uc\.start_date::date END/);
    assert.doesNotMatch(store, /\$2::date - uc\.start_date::date/);
  });

  it('reads starts_on as text and repairs broken rows at startup', () => {
    assert.match(read('platform/enrollments.ts'), /to_char\(starts_on, 'YYYY-MM-DD'\) AS starts_on/);
    assert.doesNotMatch(read('platform/enrollments.ts'), /String\(row\.starts_on\)/);
    assert.match(read('db/migrations.ts'), /name: 'repair_invalid_start_dates'/);
  });
});
