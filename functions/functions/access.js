'use strict';

/**
 * Who may call the AI and search functions, and how much.
 *
 *  - authorize() checks the sign-in, the plan and the account.
 *  - consume() counts the request and refuses it when a limit is reached.
 *
 * If either check can't be completed, the request is refused.
 *
 * Counters live in Firestore (COUNTERS). The published rules deny browsers by default,
 * so only the server can read or change them. Guests are counted by IP address, stored
 * only as a code made with a random key that changes every day.
 */

const crypto = require('crypto');
const { ENTITLEMENTS, premiumStatus } = require('./entitlements');

class HttpError extends Error {
  constructor(status, message, code, retryAfterSeconds) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const COUNTERS = 'usage_counters';
// Off switch: in the Firebase console, set aiEnabled or searchEnabled to false in this document
const SETTINGS_PATH = ['server_settings', 'access'];

// kind: which limit is used. plans: who may call it. 'guest' means no sign-in.
const SERVICES = Object.freeze({
  gemini: { kind: 'ai', plans: ['premium'] },
  fanar: { kind: 'ai', plans: ['guest', 'free', 'premium'] },
  pubmed: { kind: 'search', plans: ['guest', 'free', 'premium'] },
  elsevier: { kind: 'search', plans: ['free', 'premium'] },
  core: { kind: 'search', plans: ['free', 'premium'] },
  semanticScholar: { kind: 'search', plans: ['free', 'premium'] },
  // Redeeming a promo code: counted so codes can't be guessed by trying many
  promo: { kind: 'redeem', plans: ['free', 'premium'] },
  // The landing page's "Join the list" form: open to everyone, counted so it can't be flooded
  waitlist: { kind: 'waitlist', plans: ['guest', 'free', 'premium'] },
});

const LIMITS = Object.freeze({
  guest: { ai: { day: 10, minute: 6 }, search: { day: 60, minute: 20 }, redeem: { day: 0, minute: 0 }, waitlist: { day: 5, minute: 3 } },
  free: { ai: { day: 30, minute: 12 }, search: { day: 1000, minute: 240 }, redeem: { day: 10, minute: 5 }, waitlist: { day: 5, minute: 3 } },
  premium: { ai: { day: 150, minute: 20 }, search: { day: 10000, minute: 400 }, redeem: { day: 10, minute: 5 }, waitlist: { day: 5, minute: 3 } },
});

// Everyone together, per day. Guests have their own share, so they can't block signed-in users.
const SHARED_LIMITS = Object.freeze({
  guests: { ai: 300, search: 5000, redeem: 0, waitlist: 3000 },
  members: { ai: 1700, search: 45000, redeem: 20000, waitlist: 3000 },
});
// The shared counts are spread over several documents, because Firestore slows down
// when one document is changed many times a second
const SHARDS = 10;
const KEEP_DAYS = 2;

const SIGN_IN_MESSAGE = 'Please sign in to use this feature.';

// The address Google's servers saw is the last one; earlier ones can be made up by the caller
function clientAddress(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((part) => part.trim()).filter(Boolean);
  const address = (forwarded[forwarded.length - 1] || req.socket?.remoteAddress || 'unknown').toLowerCase();
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!address.includes(':')) return address;
  // One home or office usually has a whole IPv6 /64 block, so count the block
  const [left, right] = address.split('::');
  const head = left ? left.split(':') : [];
  const tail = right ? right.split(':') : [];
  const parts = address.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return parts.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':');
}

function createAccess({ db, auth, now = () => new Date(), random = Math.random }) {
  let dayKey = { day: null, key: null };

  const dayOf = (date) => date.toISOString().slice(0, 10);
  const expiry = (date) => new Date(date.getTime() + KEEP_DAYS * 86400000);
  const counterRef = (id) => db.collection(COUNTERS).doc(id);

  // The day's random key for guest codes, made by whichever request comes first
  const getDayKey = async (date) => {
    const day = dayOf(date);
    if (dayKey.day === day) return dayKey.key;
    const ref = counterRef(`${day}_key`);
    const key = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) return snap.data().key;
      const made = crypto.randomBytes(32).toString('hex');
      tx.set(ref, { key: made, expireAt: expiry(date) });
      return made;
    });
    dayKey = { day, key };
    return key;
  };

  // The signed-in user's token, or an error. A bad token is refused, never treated as a guest.
  const verifyCaller = async (header) => {
    const match = /^Bearer (\S+)$/.exec(header);
    let token = null;
    if (match) token = await auth.verifyIdToken(match[1]).catch(() => null);
    if (!token) {
      throw new HttpError(401, 'Your session is invalid or has expired. Please sign in again.', 'session_expired');
    }
    return token;
  };

  // The profile, the plan and when premium ends. If either record can't be read, this fails.
  const readPlan = async (uid) => {
    const [profileSnap, entitlementSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection(ENTITLEMENTS).doc(uid).get(),
    ]);
    const profile = profileSnap.exists ? profileSnap.data() : {};
    const entitlement = entitlementSnap.exists ? entitlementSnap.data() : {};
    return { profile, status: premiumStatus(profile, entitlement, now()) };
  };

  const authorize = async (req, serviceName) => {
    const service = SERVICES[serviceName];
    if (!service) throw new Error(`Unknown service: ${serviceName}`);
    const header = req.headers.authorization;

    if (!header) {
      if (!service.plans.includes('guest')) throw new HttpError(401, SIGN_IN_MESSAGE, 'sign_in_required');
      const key = await getDayKey(now());
      const id = crypto.createHmac('sha256', key).update(clientAddress(req)).digest('hex').slice(0, 32);
      return { service: serviceName, kind: service.kind, plan: 'guest', id: `guest_${id}` };
    }

    const token = await verifyCaller(header);
    if (token.email_verified !== true) {
      throw new HttpError(403, 'Please verify your email address first.', 'email_not_verified');
    }
    const { profile, status } = await readPlan(token.uid);
    if (profile.isActive === false) {
      throw new HttpError(403, 'This account is not active. Please contact the administrator.', 'account_inactive');
    }
    const plan = status.plan;
    if (!service.plans.includes(plan)) {
      throw new HttpError(403, 'This feature is part of the premium plan.', 'plan_required');
    }
    return { service: serviceName, kind: service.kind, plan, id: `user_${token.uid}`, uid: token.uid, email: token.email || null };
  };

  // Counts `units` requests. Refused requests are not counted.
  const consume = async (caller, units = 1) => {
    const date = now();
    const day = dayOf(date);
    const minute = date.toISOString().slice(0, 16);
    const { kind, plan } = caller;
    const limit = LIMITS[plan][kind];
    const group = plan === 'guest' ? 'guests' : 'members';
    const shardLimit = SHARED_LIMITS[group][kind] / SHARDS;
    const callerRef = counterRef(`${day}_${caller.id}`);
    const settingsRef = db.collection(SETTINGS_PATH[0]).doc(SETTINGS_PATH[1]);
    const firstShard = Math.floor(random() * SHARDS);

    for (let i = 0; i < SHARDS; i += 1) {
      const sharedRef = counterRef(`${day}_shared_${group}_${(firstShard + i) % SHARDS}`);
      const counted = await db.runTransaction(async (tx) => {
        const [settings, mine, shared] = await tx.getAll(settingsRef, callerRef, sharedRef);
        if (settings.exists && settings.data()[`${kind}Enabled`] === false) {
          throw new HttpError(503, 'This feature is switched off for now. Please try again later.', 'switched_off');
        }
        const used = (mine.exists && mine.data()[kind]) || { day: 0, minute: '', minuteCount: 0 };
        const minuteCount = used.minute === minute ? used.minuteCount : 0;
        if (used.day + units > limit.day) {
          throw new HttpError(429, plan === 'guest'
            ? 'You have reached the daily limit for guests. Sign in to continue.'
            : 'You have reached your daily limit. Please try again tomorrow.', 'daily_limit');
        }
        if (minuteCount + units > limit.minute) {
          throw new HttpError(429, 'Too many requests at once. Please wait a minute.', 'minute_limit', 60 - date.getUTCSeconds());
        }
        const sharedUsed = (shared.exists && shared.data()[kind]) || 0;
        if (sharedUsed + units > shardLimit) return false;
        const expireAt = expiry(date);
        tx.set(callerRef, { [kind]: { day: used.day + units, minute, minuteCount: minuteCount + units }, expireAt }, { merge: true });
        tx.set(sharedRef, { [kind]: sharedUsed + units, expireAt }, { merge: true });
        return true;
      });
      if (counted) return;
    }
    throw new HttpError(429, 'ReVue has reached its daily limit. Please try again tomorrow.', 'shared_limit');
  };

  // For the website: the signed-in user's plan and when premium ends. Not counted.
  const planFor = async (req) => {
    if (!req.headers.authorization) throw new HttpError(401, SIGN_IN_MESSAGE, 'sign_in_required');
    const token = await verifyCaller(req.headers.authorization);
    const { status } = await readPlan(token.uid);
    const iso = (date) => (date ? date.toISOString() : null);
    return {
      plan: status.plan,
      source: status.source,
      premiumUntil: iso(status.until),
      promoUntil: iso(status.promoUntil),
      subscriptionUntil: iso(status.subscriptionUntil),
    };
  };

  return { authorize, consume, planFor };
}

// Websites whose pages may call the functions from a browser
const DEFAULT_ORIGINS = Object.freeze([
  'https://easyrevue.com',
  'https://www.easyrevue.com',
  // The testing site. Verification emails sent before the move to easyrevue.com lead here.
  'https://prevue-testing.vercel.app',
  // Development on your own computer
  'http://localhost:5173',
  'http://localhost:4173',
]);

// A comma-separated list replaces the default one
function readAllowedOrigins(value) {
  const list = String(value || '').split(',').map((part) => part.trim().replace(/\/+$/, '')).filter(Boolean);
  return list.length ? list : [...DEFAULT_ORIGINS];
}

module.exports = { HttpError, DEFAULT_ORIGINS, SERVICES, LIMITS, SHARED_LIMITS, SHARDS, clientAddress, createAccess, readAllowedOrigins };
