'use strict';

// Tests for who has premium and until when. Run inside functions/functions with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { premiumStatus, toDate } = require('./entitlements');

const NOW = new Date('2027-01-10T12:00:00Z');
const LATER = new Date('2027-03-01T00:00:00Z');
const EVEN_LATER = new Date('2027-06-01T00:00:00Z');
const EARLIER = new Date('2027-01-01T00:00:00Z');

test('admin-granted premium has no end date', () => {
  assert.deepEqual(premiumStatus({ accessLevel: 'premium' }, {}, NOW), { plan: 'premium', source: 'admin', until: null, promoUntil: null, subscriptionUntil: null });
  assert.equal(premiumStatus({ role: 'admin', accessLevel: 'free' }, {}, NOW).plan, 'premium');
});

test('a promo end date in the future gives premium until then', () => {
  const status = premiumStatus({ accessLevel: 'free' }, { promoUntil: LATER }, NOW);
  assert.equal(status.plan, 'premium');
  assert.equal(status.source, 'promo');
  assert.deepEqual(status.until, LATER);
});

test('premium stops at the end date, with no clean-up needed', () => {
  assert.equal(premiumStatus({}, { promoUntil: EARLIER }, NOW).plan, 'free');
  assert.equal(premiumStatus({}, { promoUntil: NOW }, NOW).plan, 'free');
  assert.equal(premiumStatus({}, { promoUntil: LATER }, new Date(LATER.getTime() + 1)).plan, 'free');
});

test('promo and subscription are kept apart; the later end date is shown', () => {
  const both = premiumStatus({}, { promoUntil: LATER, subscriptionUntil: EVEN_LATER }, NOW);
  assert.equal(both.source, 'subscription');
  assert.deepEqual(both.until, EVEN_LATER);
  assert.deepEqual(both.promoUntil, LATER);
  // An expired subscription does not cancel promo days
  const expiredSubscription = premiumStatus({}, { promoUntil: LATER, subscriptionUntil: EARLIER }, NOW);
  assert.equal(expiredSubscription.source, 'promo');
  assert.equal(expiredSubscription.subscriptionUntil, null);
});

test('no record, or unreadable dates, means the free plan', () => {
  assert.equal(premiumStatus(undefined, undefined, NOW).plan, 'free');
  assert.equal(premiumStatus({}, { promoUntil: 'not a date' }, NOW).plan, 'free');
});

test('Firestore Timestamps, strings and numbers are read as dates', () => {
  assert.deepEqual(toDate({ toDate: () => LATER }), LATER);
  assert.deepEqual(toDate(LATER.toISOString()), LATER);
  assert.deepEqual(toDate(LATER.getTime()), LATER);
  assert.equal(toDate(null), null);
});
