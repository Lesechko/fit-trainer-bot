import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { ALERT_EVERY_MS, decideHealthAlert, getDeliveryHealth, heartbeatHealth, recordTick, resetDeliveryHealthForTests } from './health';

const t0 = new Date('2026-11-30T17:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);
const pgError = Object.assign(new Error('invalid input syntax for type date: "Sun Nov 29"'), { code: '22007', severity: 'ERROR' });

describe('delivery health (item 5)', () => {
  beforeEach(() => resetDeliveryHealthForTests());

  it('a tick with a slot error marks delivery failing; a clean tick marks it ok', () => {
    assert.equal(recordTick([pgError], t0), true);
    assert.deepEqual(getDeliveryHealth(), { state: 'failing', error: 'db 22007: invalid input syntax for type date: "Sun Nov 29"', since: t0 });
    assert.equal(recordTick([pgError], later(30_000)), false);
    assert.equal(getDeliveryHealth().since, t0, 'since stays at the first failure');
    assert.equal(recordTick([], later(60_000)), true);
    assert.equal(getDeliveryHealth().state, 'ok');
  });

  it('heartbeat carries the state and a short error, no personal data', () => {
    recordTick([pgError], t0);
    assert.deepEqual(heartbeatHealth(getDeliveryHealth()), {
      deliveryState: 'failing',
      deliveryError: 'db 22007: invalid input syntax for type date: "Sun Nov 29"',
      deliverySince: t0.toISOString(),
    });
    recordTick([], later(1));
    assert.equal(heartbeatHealth(getDeliveryHealth()).deliveryError, null);
  });
});

describe('admin alert cadence', () => {
  it('failing: first time at once, then not more often than hourly', () => {
    assert.equal(decideHealthAlert({ state: 'failing', lastAlertAt: null, alertedFailing: false, now: t0 }), 'failing');
    assert.equal(decideHealthAlert({ state: 'failing', lastAlertAt: t0, alertedFailing: true, now: later(30 * 60_000) }), null);
    assert.equal(decideHealthAlert({ state: 'failing', lastAlertAt: t0, alertedFailing: true, now: later(ALERT_EVERY_MS) }), 'failing');
  });

  it('one «recovered» after a reported failure, silence otherwise', () => {
    assert.equal(decideHealthAlert({ state: 'ok', lastAlertAt: t0, alertedFailing: true, now: later(1) }), 'recovered');
    assert.equal(decideHealthAlert({ state: 'ok', lastAlertAt: null, alertedFailing: false, now: later(1) }), null);
  });
});
