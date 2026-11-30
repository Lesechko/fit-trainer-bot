import { describeError } from '../logging';

/**
 * Whether scheduled delivery works. A tick with any slot error marks it
 * failing; a tick without errors marks it ok. Kept in memory: a restart starts
 * clean and the next tick tells the truth again.
 */
export type DeliveryHealth = {
  state: 'ok' | 'failing';
  /** Short error text (no ids, names or message texts — see logging.ts). */
  error: string | null;
  since: Date | null;
};

let health: DeliveryHealth = { state: 'ok', error: null, since: null };

export function getDeliveryHealth(): DeliveryHealth {
  return health;
}

/** Applies one finished tick. Returns true when the state changed. */
export function recordTick(errors: readonly unknown[], now: Date): boolean {
  const next: DeliveryHealth =
    errors.length > 0
      ? { state: 'failing', error: describeError(errors[0]), since: health.state === 'failing' ? health.since : now }
      : { state: 'ok', error: null, since: health.state === 'ok' ? health.since : now };
  const changed = next.state !== health.state;
  health = next;
  return changed;
}

export const ALERT_EVERY_MS = 60 * 60 * 1000;

/**
 * Admin alerts: while failing, at most once an hour; one «recovered» after a
 * failure that was reported.
 */
export function decideHealthAlert(input: {
  state: DeliveryHealth['state'];
  lastAlertAt: Date | null;
  alertedFailing: boolean;
  now: Date;
}): 'failing' | 'recovered' | null {
  if (input.state === 'failing') {
    if (!input.lastAlertAt || input.now.getTime() - input.lastAlertAt.getTime() >= ALERT_EVERY_MS) return 'failing';
    return null;
  }
  return input.alertedFailing ? 'recovered' : null;
}

/** For tests. */
export function resetDeliveryHealthForTests(): void {
  health = { state: 'ok', error: null, since: null };
}

/** Heartbeat fields about scheduled delivery (no personal data). */
export function heartbeatHealth(health: DeliveryHealth) {
  return {
    deliveryState: health.state,
    deliveryError: health.state === 'failing' ? (health.error ?? '').slice(0, 200) : null,
    deliverySince: health.since ? health.since.toISOString() : null,
  };
}
