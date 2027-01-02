export type EnrollNotice = 'welcome' | 'queued' | 'welcome_scheduled';

export type LeasedCommand = {
  id: string;
  kind: string;
  enrollmentId: string | null;
  recipientRef: string | null;
  payload: Record<string, unknown>;
};

const NOTICES: readonly EnrollNotice[] = ['welcome', 'queued', 'welcome_scheduled'];

/** Pure: is this command well-formed for the bot? */
export function validateCommand(cmd: LeasedCommand): { ok: true } | { ok: false; reason: string } {
  if (!['enroll', 'revoke', 'restore', 'catalog_changed', 'forget'].includes(cmd.kind)) return { ok: false, reason: 'unknown_kind' };
  if (cmd.kind === 'catalog_changed') return { ok: true };
  // A person, not an enrollment: she may have none.
  if (cmd.kind === 'forget') {
    return cmd.recipientRef && /^[1-9]\d{0,18}$/.test(cmd.recipientRef) ? { ok: true } : { ok: false, reason: 'no_recipient' };
  }
  if (!cmd.enrollmentId) return { ok: false, reason: 'no_enrollment' };
  if (cmd.kind === 'enroll') {
    if (!cmd.recipientRef || !/^\d+$/.test(cmd.recipientRef)) return { ok: false, reason: 'no_recipient' };
    if (typeof cmd.payload.intensiveSlug !== 'string' || !cmd.payload.intensiveSlug) return { ok: false, reason: 'no_slug' };
    if (!NOTICES.includes(cmd.payload.notice as EnrollNotice)) return { ok: false, reason: 'bad_notice' };
    const startsOn = cmd.payload.startsOn;
    if (startsOn !== null && startsOn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(startsOn))) {
      return { ok: false, reason: 'bad_starts_on' };
    }
  }
  return { ok: true };
}

