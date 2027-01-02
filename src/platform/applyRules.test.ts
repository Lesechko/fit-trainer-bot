import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decideApply, mergeEnrollStatus, resolveStartDate } from './applyRules';

const today = '2026-11-28';

describe('decideApply (review 1, 3)', () => {
  it('rejects an intensive the bot does not know — nothing stored, no started', () => {
    assert.deepEqual(decideApply({ intensiveKnown: false, existing: null, maxDay: 11, today }), { kind: 'reject', reason: 'unknown_intensive' });
  });

  it('never erases a running pass: already_active', () => {
    assert.deepEqual(
      decideApply({ intensiveKnown: true, existing: { status: 'active', startDate: '2026-11-25' }, maxDay: 11, today }),
      { kind: 'reject', reason: 'already_active' }
    );
    // Last day (review day 11) is still running.
    assert.deepEqual(
      decideApply({ intensiveKnown: true, existing: { status: 'active', startDate: '2026-11-18' }, maxDay: 11, today }),
      { kind: 'reject', reason: 'already_active' }
    );
  });

  it('replaces only a finished or revoked earlier pass', () => {
    assert.deepEqual(decideApply({ intensiveKnown: true, existing: { status: 'active', startDate: '2026-11-17' }, maxDay: 11, today }), { kind: 'replace_finished' });
    assert.deepEqual(decideApply({ intensiveKnown: true, existing: { status: 'revoked', startDate: '2026-11-27' }, maxDay: 11, today }), { kind: 'replace_finished' });
    assert.deepEqual(decideApply({ intensiveKnown: true, existing: null, maxDay: 11, today }), { kind: 'insert' });
  });
});

describe('resolveStartDate (review 2)', () => {
  it('a late first /start starts today, not on the purchase day', () => {
    assert.equal(resolveStartDate({ notice: 'welcome', startsOn: '2026-11-20', today }), today);
    assert.equal(resolveStartDate({ notice: 'welcome', startsOn: null, today }), today);
    assert.equal(resolveStartDate({ notice: 'welcome', startsOn: '2026-11-30', today }), '2026-11-30');
  });

  it('a queued start keeps its scheduled date; one that came late starts today and loses no day', () => {
    assert.equal(resolveStartDate({ notice: 'welcome_scheduled', startsOn: '2026-11-29', today }), '2026-11-29');
    assert.equal(resolveStartDate({ notice: 'welcome_scheduled', startsOn: '2026-11-26', today }), today);
    assert.equal(resolveStartDate({ notice: 'welcome_scheduled', startsOn: null, today }), today);
  });
});

describe('mergeEnrollStatus (review 4)', () => {
  it('a revoke that arrived first is not overwritten by a later enroll', () => {
    assert.equal(mergeEnrollStatus('revoked', 'pending'), 'revoked');
    assert.equal(mergeEnrollStatus('revoked', 'queued'), 'revoked');
  });
  it('an applied enrollment is not re-opened; new ones take the incoming status', () => {
    assert.equal(mergeEnrollStatus('applied', 'pending'), 'applied');
    assert.equal(mergeEnrollStatus(null, 'pending'), 'pending');
    assert.equal(mergeEnrollStatus(null, 'queued'), 'queued');
    assert.equal(mergeEnrollStatus('rejected', 'pending'), 'pending');
  });
});
