import { findCatalogIntensive } from './catalogStore';
import { platformConfig } from './config';
import { intensivePageUrl, isLegacyPaidEnrollOn, resolveBuyUrl } from './paidLink';

/** The intensive page on the platform for this slug (null when the bot cannot know it). */
export function platformPageUrlFor(slug: string): string | null {
  return intensivePageUrl({
    slug,
    catalogPageUrl: findCatalogIntensive(slug)?.pageUrl,
    platformApiUrl: process.env.PLATFORM_API_URL,
  });
}

/**
 * «Купити» / payment button. With paid- closed (default): the platform page
 * (the link only opens it; login and payment happen there). See resolveBuyUrl.
 */
export function buyUrlFor(slug: string, legacyPaymentUrl: string | undefined): string | undefined {
  return resolveBuyUrl({
    legacyOn: isLegacyPaidEnrollOn(),
    catalogEnabled: platformConfig.catalogEnabled,
    pageUrl: platformPageUrlFor(slug),
    legacyPaymentUrl,
  });
}
