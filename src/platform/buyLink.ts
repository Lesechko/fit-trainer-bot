import { findCatalogIntensive } from './catalogStore';
import { platformConfig } from './config';

/**
 * «Купити» / payment button: the intensive page on the platform when the bot
 * works from the platform catalog (the link only opens the page; login and
 * payment happen there). Otherwise the old PAYMENT_URL.
 */
export function buyUrlFor(slug: string, legacyPaymentUrl: string | undefined): string | undefined {
  if (platformConfig.catalogEnabled) {
    const page = findCatalogIntensive(slug)?.pageUrl;
    if (page) return page;
  }
  return legacyPaymentUrl || undefined;
}
