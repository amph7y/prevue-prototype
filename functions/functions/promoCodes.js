'use strict';

/**
 * Promo codes that give premium for a number of days.
 *
 *  - shared: one code for many people (for example WEBSUMMIT27), with a use cap.
 *  - single: one code for one person, locked to their email, used once.
 *
 * Collections, all server-only (the published Firestore rules deny browsers by default):
 *  - promo_codes/{CODE}              the code's settings and use count
 *  - promo_redemptions/{CODE}__{uid}  one record per account and code
 *  - entitlements/{uid}               promoUntil is extended here (see entitlements.js)
 *
 * A code is redeemed in one transaction, so two people can't both take the last use,
 * and one account can't use the same code twice.
 */

const crypto = require('crypto');
const { ValidationError } = require('./validation');
const { HttpError } = require('./access');
const { ENTITLEMENTS, toDate } = require('./entitlements');

const CODES = 'promo_codes';
const REDEMPTIONS = 'promo_redemptions';
const DAY_MS = 86400000;

const PROMO_LIMITS = Object.freeze({
  MAX_DAYS: 366,
  MAX_USES: 10000,
  MAX_EMAILS_PER_BATCH: 200,
  NOTE_MAX_CHARS: 200,
  LIST_MAX: 1000,
  REDEMPTIONS_MAX: 5000,
});

// Codes: capital letters, digits and dashes. Spaces and case don't matter when typed.
const CODE_PATTERN = /^[A-Z0-9-]{4,32}$/;
// No 0/O, 1/I/L, so a code read aloud or from a card is typed right
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Redeem-by dates are whole days, ending at midnight in Qatar
const QATAR_OFFSET = '+03:00';

function normalizeCode(value) {
  return String(value ?? '').toUpperCase().replace(/\s+/g, '');
}

function readCode(value, name = 'Code') {
  const code = normalizeCode(value);
  if (!CODE_PATTERN.test(code)) {
    throw new ValidationError(`${name} must be 4 to 32 letters, numbers or dashes.`);
  }
  return code;
}

function readDays(value) {
  if (!Number.isInteger(value) || value < 1 || value > PROMO_LIMITS.MAX_DAYS) {
    throw new ValidationError(`Days must be a whole number from 1 to ${PROMO_LIMITS.MAX_DAYS}.`);
  }
  return value;
}

function readMaxUses(value) {
  if (!Number.isInteger(value) || value < 1 || value > PROMO_LIMITS.MAX_USES) {
    throw new ValidationError(`Use cap must be a whole number from 1 to ${PROMO_LIMITS.MAX_USES}.`);
  }
  return value;
}

// 'YYYY-MM-DD' -> the end of that day in Qatar. Empty means no redeem-by date.
function readRedeemBy(value, now) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError('Redeem-by date must be a date like 2027-02-28.');
  }
  const date = new Date(`${value}T23:59:59.999${QATAR_OFFSET}`);
  // 2027-02-30 would roll over to March; the day in Qatar must match what was typed
  const inQatar = Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() + 3 * 3600000).toISOString().slice(0, 10);
  if (inQatar !== value) {
    throw new ValidationError('Redeem-by date must be a real date.');
  }
  if (date <= now) throw new ValidationError('Redeem-by date must be in the future.');
  return date;
}

function readNote(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw new ValidationError('Note must be text.');
  const note = value.trim();
  if (note.length > PROMO_LIMITS.NOTE_MAX_CHARS) {
    throw new ValidationError(`Note must be ${PROMO_LIMITS.NOTE_MAX_CHARS} characters or fewer.`);
  }
  return note;
}

// A list, or text with one email per line (commas and semicolons also work)
function readEmails(value) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  const emails = [...new Set(parts.map((part) => String(part).trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) throw new ValidationError('Add at least one email.');
  if (emails.length > PROMO_LIMITS.MAX_EMAILS_PER_BATCH) {
    throw new ValidationError(`Add at most ${PROMO_LIMITS.MAX_EMAILS_PER_BATCH} emails at a time.`);
  }
  const bad = emails.filter((email) => email.length > 254 || !EMAIL_PATTERN.test(email));
  if (bad.length) throw new ValidationError(`These emails are not valid: ${bad.slice(0, 5).join(', ')}`);
  return emails;
}

function asBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Request body must be an object.');
  return body;
}

const iso = (value) => {
  const date = toDate(value);
  return date ? date.toISOString() : null;
};

function createPromoService({ db, now = () => new Date(), randomInt = crypto.randomInt }) {
  const codeRef = (code) => db.collection(CODES).doc(code);
  const redemptionRef = (code, uid) => db.collection(REDEMPTIONS).doc(`${code}__${uid}`);

  const generateCode = () => {
    const pick = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    return `REVUE-${pick()}-${pick()}`;
  };

  const publicCode = (data) => ({
    code: data.code,
    type: data.type,
    days: data.days,
    maxUses: data.maxUses,
    uses: data.uses || 0,
    active: data.active !== false,
    redeemBy: iso(data.redeemBy),
    email: data.email || null,
    note: data.note || '',
    createdAt: iso(data.createdAt),
    createdBy: data.createdBy || null,
    lastRedeemedAt: iso(data.lastRedeemedAt),
  });

  // Admin: one shared code, or one single-use code per email
  const createCodes = async (adminUser, rawBody) => {
    const body = asBody(rawBody);
    const date = now();
    const type = body.type;
    if (type !== 'shared' && type !== 'single') throw new ValidationError('Type must be shared or single.');
    const days = readDays(body.days);
    const redeemBy = readRedeemBy(body.redeemBy, date);
    const note = readNote(body.note);
    const createdBy = adminUser?.email || adminUser?.uid || null;
    const base = { type, days, uses: 0, active: true, redeemBy, note, createdAt: date, createdBy, lastRedeemedAt: null };

    let planned;
    if (type === 'shared') {
      const code = body.code ? readCode(body.code) : generateCode();
      planned = [{ ...base, code, maxUses: readMaxUses(body.maxUses), email: null }];
    } else {
      // Each code in the batch is different; existing codes are checked below
      const used = new Set();
      const fresh = () => {
        for (;;) {
          const code = generateCode();
          if (!used.has(code)) { used.add(code); return code; }
        }
      };
      planned = readEmails(body.emails).map((email) => ({ ...base, code: fresh(), maxUses: 1, email }));
    }

    await db.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...planned.map((item) => codeRef(item.code)));
      const taken = snaps.findIndex((snap) => snap.exists);
      if (taken !== -1) {
        throw new HttpError(409, type === 'shared'
          ? `The code ${planned[taken].code} already exists. Choose another name.`
          : 'Two codes came out the same. Please try again.', 'code_exists');
      }
      for (const item of planned) tx.set(codeRef(item.code), item);
    });
    return { codes: planned.map(publicCode) };
  };

  // Admin: every code, newest first, with who redeemed it
  const listCodes = async () => {
    const [codesSnap, redemptionsSnap] = await Promise.all([
      db.collection(CODES).orderBy('createdAt', 'desc').limit(PROMO_LIMITS.LIST_MAX).get(),
      db.collection(REDEMPTIONS).orderBy('redeemedAt', 'desc').limit(PROMO_LIMITS.REDEMPTIONS_MAX).get(),
    ]);
    const byCode = new Map();
    redemptionsSnap.docs.forEach((doc) => {
      const data = doc.data();
      const list = byCode.get(data.code) || [];
      list.push({ email: data.email || null, uid: data.uid, redeemedAt: iso(data.redeemedAt), promoUntil: iso(data.promoUntil) });
      byCode.set(data.code, list);
    });
    return {
      codes: codesSnap.docs.map((doc) => {
        const data = doc.data();
        return { ...publicCode(data), redemptions: byCode.get(data.code) || [] };
      }),
    };
  };

  // Admin: switch on or off, or change the cap or redeem-by date. Codes are never deleted.
  const updateCode = async (rawBody) => {
    const body = asBody(rawBody);
    const code = readCode(body.code);
    const date = now();
    const changes = {};
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') throw new ValidationError('Active must be true or false.');
      changes.active = body.active;
    }
    if (body.redeemBy !== undefined) changes.redeemBy = readRedeemBy(body.redeemBy, date);
    const newCap = body.maxUses !== undefined ? readMaxUses(body.maxUses) : undefined;
    if (Object.keys(changes).length === 0 && newCap === undefined) throw new ValidationError('Nothing to change.');

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(codeRef(code));
      if (!snap.exists) throw new HttpError(404, 'Code not found.', 'code_not_found');
      const data = snap.data();
      if (newCap !== undefined) {
        if (data.type === 'single') throw new ValidationError('A single-use code is always used once.');
        if (newCap < (data.uses || 0)) throw new ValidationError(`The cap can't be lower than the ${data.uses} uses so far.`);
        changes.maxUses = newCap;
      }
      tx.set(codeRef(code), changes, { merge: true });
      return { code: publicCode({ ...data, ...changes }) };
    });
  };

  // A signed-in user redeems a code. caller comes from access.authorize().
  const redeem = async (caller, rawBody) => {
    const body = asBody(rawBody);
    const typed = normalizeCode(body.code);
    const invalid = () => new HttpError(400, "This code isn't valid for your account.", 'invalid_code');
    if (!CODE_PATTERN.test(typed)) throw invalid();
    const email = String(caller.email || '').toLowerCase();
    const date = now();

    return db.runTransaction(async (tx) => {
      const entitlementRef = db.collection(ENTITLEMENTS).doc(caller.uid);
      const [codeSnap, usedSnap, entitlementSnap] = await tx.getAll(codeRef(typed), redemptionRef(typed, caller.uid), entitlementRef);
      if (!codeSnap.exists) throw invalid();
      const data = codeSnap.data();
      // Someone else's single-use code looks the same as a wrong code
      if (data.type === 'single' && (!email || data.email !== email)) throw invalid();
      if (usedSnap.exists) throw new HttpError(409, 'You have already used this code.', 'code_already_used');
      if (data.active === false) throw new HttpError(410, 'This code is no longer active.', 'code_inactive');
      const redeemBy = toDate(data.redeemBy);
      if (redeemBy && redeemBy <= date) throw new HttpError(410, 'This code has expired.', 'code_expired');
      if ((data.uses || 0) >= data.maxUses) throw new HttpError(410, 'This code has been used up.', 'code_used_up');

      // Days are added to any promo premium still running
      const current = toDate(entitlementSnap.exists ? entitlementSnap.data().promoUntil : null);
      const start = current && current > date ? current : date;
      const promoUntil = new Date(start.getTime() + data.days * DAY_MS);

      tx.set(codeRef(typed), { uses: (data.uses || 0) + 1, lastRedeemedAt: date }, { merge: true });
      tx.set(redemptionRef(typed, caller.uid), { code: typed, uid: caller.uid, email: email || null, days: data.days, redeemedAt: date, promoUntil });
      tx.set(entitlementRef, { promoUntil, promoCode: typed, updatedAt: date }, { merge: true });
      return { days: data.days, promoUntil: promoUntil.toISOString() };
    });
  };

  return { createCodes, listCodes, updateCode, redeem, generateCode };
}

module.exports = { CODES, REDEMPTIONS, PROMO_LIMITS, createPromoService, normalizeCode };
