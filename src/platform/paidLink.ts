/**
 * The old WayForPay return link `/start paid-<slug>` enrolled without any
 * payment check. Closed by default: LEGACY_PAID_ENROLL=true brings the old
 * behaviour back (rollback only).
 */
export function isLegacyPaidEnrollOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.LEGACY_PAID_ENROLL?.trim().toLowerCase() === 'true';
}

/**
 * The course page on the platform (buyers see intensives as «курси»): from the cached platform catalog when
 * the bot has it (it knows the public site address), otherwise next to the
 * platform API (PLATFORM_API_URL). Null when neither is known.
 */
export function intensivePageUrl(input: {
  slug: string;
  catalogPageUrl: string | null | undefined;
  platformApiUrl: string | null | undefined;
}): string | null {
  if (input.catalogPageUrl) return input.catalogPageUrl;
  const base = input.platformApiUrl?.trim().replace(/\/+$/, '');
  if (!base || !/^https:\/\//.test(base)) return null;
  return `${base}/courses/${encodeURIComponent(input.slug)}`;
}

export type PaidStartDecision =
  | { kind: 'legacy_enroll' }
  | { kind: 'already_on_course' }
  | { kind: 'go_to_site'; pageUrl: string | null };

export function decidePaidStart(input: { legacyOn: boolean; alreadyOnCourse: boolean; pageUrl: string | null }): PaidStartDecision {
  if (input.legacyOn) return { kind: 'legacy_enroll' };
  if (input.alreadyOnCourse) return { kind: 'already_on_course' };
  return { kind: 'go_to_site', pageUrl: input.pageUrl };
}

/**
 * Payment buttons (site greeting, Instagram replies). Closed paid-: always the
 * platform page, whatever PLATFORM_CATALOG says, never the old PAYMENT_URL.
 * Rollback (LEGACY_PAID_ENROLL=true): as before — the platform page only with
 * the platform catalog, else PAYMENT_URL.
 */
export function resolveBuyUrl(input: {
  legacyOn: boolean;
  catalogEnabled: boolean;
  pageUrl: string | null;
  legacyPaymentUrl: string | undefined;
}): string | undefined {
  if (!input.legacyOn) return input.pageUrl ?? undefined;
  if (input.catalogEnabled && input.pageUrl) return input.pageUrl;
  return input.legacyPaymentUrl || undefined;
}
