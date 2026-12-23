'use strict';

/**
 * Who has premium, and until when.
 *
 * Premium can come from three places, kept apart so that one never cancels another:
 *  - the admin: role 'admin', or accessLevel 'premium' on the profile. No end date.
 *  - a promo code: promoUntil in the user's entitlements record.
 *  - a paid subscription (later): subscriptionUntil in the same record.
 *
 * Entitlements live in their own collection, one record per user ID. The published
 * Firestore rules deny browsers by default, so only the server can read or change them.
 */

const ENTITLEMENTS = 'entitlements';

// Firestore gives Timestamps; tests and older data may give Dates, strings or numbers
function toDate(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === 'function') return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Only end dates still in the future count
function stillRunning(value, now) {
  const date = toDate(value);
  return date && date > now ? date : null;
}

function premiumStatus(profile, entitlement, now = new Date()) {
  const user = profile || {};
  const record = entitlement || {};
  const promoUntil = stillRunning(record.promoUntil, now);
  const subscriptionUntil = stillRunning(record.subscriptionUntil, now);

  if (user.role === 'admin' || user.accessLevel === 'premium') {
    return { plan: 'premium', source: 'admin', until: null, promoUntil, subscriptionUntil };
  }
  // The later of the two end dates is the one the user sees
  const [source, until] = [['subscription', subscriptionUntil], ['promo', promoUntil]]
    .filter(([, date]) => date)
    .sort((a, b) => b[1] - a[1])[0] || [null, null];
  return { plan: until ? 'premium' : 'free', source, until, promoUntil, subscriptionUntil };
}

module.exports = { ENTITLEMENTS, premiumStatus, toDate };
