import type { StartRoute } from '../commands/user/utils/startRoute';

/**
 * A paid intensive waiting for this person's first /start sends its own
 * welcome. The generic replies («Бот підключено…», «Надішли код…») would only
 * be a second, confusing message — hold them back. Course links (site-,
 * paid-, instagram-, access codes) always answer as before.
 */
export function holdsGenericStartReply(kind: StartRoute['kind'], hasPendingEnrollment: boolean): boolean {
  return hasPendingEnrollment && (kind === 'member' || kind === 'ask_code');
}

/** The held reply is sent after all when nothing got applied (never silence). */
export function sendHeldReplyAfter(held: boolean, applied: number): boolean {
  return held && applied === 0;
}
