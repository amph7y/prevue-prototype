'use strict';

/**
 * The "Join the list" form on the landing page.
 *
 * Collection, server-only (the published Firestore rules deny browsers by default):
 *  - waitlist/{id}  one entry per email (id is a hash of the email in lowercase),
 *                   so signing up again updates the entry instead of adding a copy
 *
 * Anyone may join, signed in or not. index.js counts each request first (access.js,
 * kind 'waitlist'), so the form can't be used to fill the database.
 */

const crypto = require('crypto');
const { ValidationError } = require('./validation');

const WAITLIST = 'waitlist';
const WAITLIST_LIMITS = Object.freeze({ NAME_MAX: 100, EMAIL_MAX: 254, PHONE_MAX: 40, LIST_MAX: 5000 });
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[+0-9 ()-]*$/;

const clean = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const entryId = (email) => crypto.createHash('sha256').update(email).digest('hex').slice(0, 40);

function readEntry(body) {
  if (!body || typeof body !== 'object') throw new ValidationError('Please fill in the form.');
  const name = clean(body.name);
  const email = clean(body.email).toLowerCase();
  const phone = clean(body.phone);
  if (!name) throw new ValidationError('Please enter your name.');
  if (name.length > WAITLIST_LIMITS.NAME_MAX) throw new ValidationError(`Name must be at most ${WAITLIST_LIMITS.NAME_MAX} characters.`);
  if (!email || email.length > WAITLIST_LIMITS.EMAIL_MAX || !EMAIL_PATTERN.test(email)) throw new ValidationError('Please enter a valid email address.');
  if (phone.length > WAITLIST_LIMITS.PHONE_MAX || !PHONE_PATTERN.test(phone)) throw new ValidationError('Please enter a valid phone number.');
  return { name, email, phone, notify: body.notify === true };
}

function createWaitlistService({ db, now = () => new Date() }) {
  // Adds or updates an entry. A filled-in hidden field means a bot: it is told "done" and nothing is saved.
  const join = async (body) => {
    if (body && clean(body.website)) return { ok: true };
    const entry = readEntry(body);
    const ref = db.collection(WAITLIST).doc(entryId(entry.email));
    const date = now();
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const before = snap.exists ? snap.data() : null;
      tx.set(ref, {
        ...entry,
        source: 'landing',
        createdAt: before ? before.createdAt : date,
        updatedAt: date,
        submissions: (before?.submissions || 0) + 1,
      });
    });
    return { ok: true };
  };

  // For admins: newest first
  const list = async () => {
    const snap = await db.collection(WAITLIST).orderBy('createdAt', 'desc').limit(WAITLIST_LIMITS.LIST_MAX).get();
    const iso = (value) => {
      const date = value?.toDate ? value.toDate() : (value ? new Date(value) : null);
      return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
    };
    return {
      entries: snap.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          name: data.name,
          email: data.email,
          phone: data.phone || '',
          notify: !!data.notify,
          submissions: data.submissions || 1,
          createdAt: iso(data.createdAt),
          updatedAt: iso(data.updatedAt),
        };
      }),
    };
  };

  return { join, list };
}

module.exports = { createWaitlistService, WAITLIST, WAITLIST_LIMITS };
