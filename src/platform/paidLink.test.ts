import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decidePaidStart, intensivePageUrl, isLegacyPaidEnrollOn, resolveBuyUrl } from './paidLink';

const page = 'https://margo.test/intensives/healthy-joints';

describe('LEGACY_PAID_ENROLL', () => {
  it('is off unless explicitly true (paid- no longer enrolls by default)', () => {
    assert.equal(isLegacyPaidEnrollOn({}), false);
    assert.equal(isLegacyPaidEnrollOn({ LEGACY_PAID_ENROLL: 'false' }), false);
    assert.equal(isLegacyPaidEnrollOn({ LEGACY_PAID_ENROLL: '1' }), false);
    assert.equal(isLegacyPaidEnrollOn({ LEGACY_PAID_ENROLL: 'TRUE' }), true);
  });
});

describe('/start paid-<slug>', () => {
  it('flag off: never enrolls — sends to the site, or says she is already on the course', () => {
    assert.deepEqual(decidePaidStart({ legacyOn: false, alreadyOnCourse: false, pageUrl: page }), { kind: 'go_to_site', pageUrl: page });
    assert.deepEqual(decidePaidStart({ legacyOn: false, alreadyOnCourse: true, pageUrl: page }), { kind: 'already_on_course' });
    assert.deepEqual(decidePaidStart({ legacyOn: false, alreadyOnCourse: false, pageUrl: null }), { kind: 'go_to_site', pageUrl: null });
  });

  it('flag on (rollback): the old enrollment', () => {
    assert.deepEqual(decidePaidStart({ legacyOn: true, alreadyOnCourse: true, pageUrl: page }), { kind: 'legacy_enroll' });
  });
});

describe('intensive page link', () => {
  it('prefers the catalog address, else next to PLATFORM_API_URL, https only', () => {
    assert.equal(intensivePageUrl({ slug: 'healthy-joints', catalogPageUrl: page, platformApiUrl: 'https://api.test' }), page);
    assert.equal(
      intensivePageUrl({ slug: 'healthy-joints', catalogPageUrl: null, platformApiUrl: 'https://margo-fit-platform.vercel.app/' }),
      'https://margo-fit-platform.vercel.app/intensives/healthy-joints'
    );
    assert.equal(intensivePageUrl({ slug: 'x', catalogPageUrl: null, platformApiUrl: 'http://insecure.test' }), null);
    assert.equal(intensivePageUrl({ slug: 'x', catalogPageUrl: null, platformApiUrl: undefined }), null);
  });
});

describe('payment buttons (site greeting, Instagram replies)', () => {
  const legacyPaymentUrl = 'https://secure.wayforpay.com/button/old';

  it('paid- closed: always the platform page, whatever PLATFORM_CATALOG says; never PAYMENT_URL', () => {
    assert.equal(resolveBuyUrl({ legacyOn: false, catalogEnabled: false, pageUrl: page, legacyPaymentUrl }), page);
    assert.equal(resolveBuyUrl({ legacyOn: false, catalogEnabled: true, pageUrl: page, legacyPaymentUrl }), page);
    assert.equal(resolveBuyUrl({ legacyOn: false, catalogEnabled: false, pageUrl: null, legacyPaymentUrl }), undefined);
  });

  it('rollback: as before — platform page only with the catalog, else PAYMENT_URL', () => {
    assert.equal(resolveBuyUrl({ legacyOn: true, catalogEnabled: false, pageUrl: page, legacyPaymentUrl }), legacyPaymentUrl);
    assert.equal(resolveBuyUrl({ legacyOn: true, catalogEnabled: true, pageUrl: page, legacyPaymentUrl }), page);
  });
});
