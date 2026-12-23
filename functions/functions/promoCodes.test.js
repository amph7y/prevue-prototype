'use strict';

// Tests for promo codes. Firestore is a small stand-in. Run inside functions/functions with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPromoService, normalizeCode, PROMO_LIMITS } = require('./promoCodes');
const { premiumStatus } = require('./entitlements');

// Like Firestore, a transaction that read something which changed before it saved is run again
function fakeDb() {
  const store = new Map();
  const versions = new Map();
  const read = (path) => {
    const data = store.get(path);
    return { exists: data !== undefined, id: path.split('/')[1], data: () => structuredClone(data) };
  };
  const query = (name, field, direction, max) => ({
    limit: (n) => query(name, field, direction, n),
    get: async () => {
      const docs = [...store.keys()].filter((path) => path.startsWith(`${name}/`)).map(read)
        .sort((a, b) => (direction === 'desc' ? -1 : 1) * (new Date(a.data()[field]) - new Date(b.data()[field])));
      return { docs: max ? docs.slice(0, max) : docs };
    },
  });
  const db = {
    collection: (name) => ({
      doc: (id) => ({ path: `${name}/${id}` }),
      orderBy: (field, direction) => query(name, field, direction),
    }),
    runTransaction: async (fn) => {
      for (;;) {
        const seen = new Map();
        const writes = [];
        const get = async (ref) => {
          seen.set(ref.path, versions.get(ref.path) || 0);
          const snap = read(ref.path);
          await new Promise((resolve) => setImmediate(resolve));
          return snap;
        };
        const result = await fn({ get, getAll: (...refs) => Promise.all(refs.map(get)), set: (ref, data, options) => writes.push([ref.path, data, options]) });
        if ([...seen].some(([path, version]) => (versions.get(path) || 0) !== version)) continue;
        for (const [path, data, options] of writes) {
          store.set(path, structuredClone(options && options.merge ? { ...(store.get(path) || {}), ...data } : data));
          versions.set(path, (versions.get(path) || 0) + 1);
        }
        return result;
      }
    },
  };
  return { db, store };
}

const ADMIN = { uid: 'boss', email: 'admin@revue.test' };
const user = (uid, email = `${uid}@mail.test`) => ({ uid, email });

function setup(date = '2027-01-10T09:00:00Z') {
  const state = fakeDb();
  const clock = { date: new Date(date) };
  // Generated codes are predictable in tests, and repeat now and then, to check repeats are caught
  let n = 0;
  const randomInt = (max) => { n += 1; return Math.floor(n / 16) % max; };
  const promo = createPromoService({ db: state.db, now: () => clock.date, randomInt });
  return { ...state, clock, promo, counter: () => n };
}

const promoUntilOf = (store, uid) => store.get(`entitlements/${uid}`)?.promoUntil;

test('codes are read without caring about case or spaces', () => {
  assert.equal(normalizeCode(' websummit 27 '), 'WEBSUMMIT27');
});

test('a shared code gives premium for its days, and counts each use', async () => {
  const { promo, store, clock } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'WebSummit27', days: 60, maxUses: 3, redeemBy: '2027-02-28', note: 'Booth' });
  const result = await promo.redeem(user('a'), { code: 'websummit27' });
  assert.equal(result.promoUntil, '2027-03-11T09:00:00.000Z');
  assert.equal(premiumStatus({}, store.get('entitlements/a'), clock.date).plan, 'premium');
  assert.equal(store.get('promo_codes/WEBSUMMIT27').uses, 1);
  assert.equal(store.get('promo_redemptions/WEBSUMMIT27__a').email, 'a@mail.test');
});

test('one account can use a code once', async () => {
  const { promo } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'ONCE', days: 30, maxUses: 10 });
  await promo.redeem(user('a'), { code: 'ONCE' });
  await assert.rejects(promo.redeem(user('a'), { code: 'ONCE' }), { code: 'code_already_used' });
});

test('the use cap holds, even when people redeem at the same moment', async () => {
  const { promo, store } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'FEWER', days: 30, maxUses: 3 });
  const results = await Promise.allSettled(['a', 'b', 'c', 'd', 'e'].map((uid) => promo.redeem(user(uid), { code: 'FEWER' })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'code_used_up'));
  assert.equal(store.get('promo_codes/FEWER').uses, 3);
});

test('a code stops working after its redeem-by date (end of that day in Qatar) or when switched off', async () => {
  const { promo, clock } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'DATED', days: 30, maxUses: 10, redeemBy: '2027-01-31' });
  clock.date = new Date('2027-01-31T20:59:59Z');
  await promo.redeem(user('a'), { code: 'DATED' });
  clock.date = new Date('2027-01-31T21:00:00Z');
  await assert.rejects(promo.redeem(user('b'), { code: 'DATED' }), { code: 'code_expired' });

  await promo.createCodes(ADMIN, { type: 'shared', code: 'OFFLINE', days: 30, maxUses: 10 });
  await promo.updateCode({ code: 'offline', active: false });
  await assert.rejects(promo.redeem(user('c'), { code: 'OFFLINE' }), { code: 'code_inactive' });
  await promo.updateCode({ code: 'OFFLINE', active: true });
  await promo.redeem(user('c'), { code: 'OFFLINE' });
});

test('days are added to promo premium still running', async () => {
  const { promo, store, clock } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'FIRST', days: 30, maxUses: 10 });
  await promo.createCodes(ADMIN, { type: 'shared', code: 'SECOND', days: 10, maxUses: 10 });
  await promo.redeem(user('a'), { code: 'FIRST' });
  clock.date = new Date('2027-01-20T09:00:00Z');
  const second = await promo.redeem(user('a'), { code: 'SECOND' });
  assert.equal(second.promoUntil, '2027-02-19T09:00:00.000Z');
  // After premium has ended, days count from today
  clock.date = new Date('2027-05-01T00:00:00Z');
  await promo.createCodes(ADMIN, { type: 'shared', code: 'THIRD', days: 1, maxUses: 10 });
  assert.equal((await promo.redeem(user('a'), { code: 'THIRD' })).promoUntil, '2027-05-02T00:00:00.000Z');
  assert.ok(promoUntilOf(store, 'a'));
});

test('single-use codes: one per email, only for that email, used once', async () => {
  const { promo, store } = setup();
  const { codes } = await promo.createCodes(ADMIN, { type: 'single', days: 60, emails: 'Sara@Mail.test\nomar@mail.test, sara@mail.test' });
  assert.equal(codes.length, 2);
  const sara = codes.find((c) => c.email === 'sara@mail.test');
  assert.match(sara.code, /^REVUE-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(sara.maxUses, 1);
  // Someone else gets the same answer as for a wrong code
  await assert.rejects(promo.redeem(user('x', 'omar@mail.test'), { code: sara.code }), { code: 'invalid_code' });
  await assert.rejects(promo.redeem(user('y'), { code: 'NOPE-NOPE' }), { code: 'invalid_code' });
  await promo.redeem(user('s', 'SARA@mail.test'), { code: sara.code.toLowerCase() });
  assert.equal(store.get(`promo_codes/${sara.code}`).uses, 1);
  await assert.rejects(promo.updateCode({ code: sara.code, maxUses: 5 }), /always used once/);
});

test('creating codes checks every setting', async () => {
  const { promo } = setup();
  const bad = [
    { type: 'other', days: 30 },
    { type: 'shared', days: 0, maxUses: 1 },
    { type: 'shared', days: PROMO_LIMITS.MAX_DAYS + 1, maxUses: 1 },
    { type: 'shared', days: 30, maxUses: 0 },
    { type: 'shared', days: 30, maxUses: 1, code: 'no' },
    { type: 'shared', days: 30, maxUses: 1, code: 'bad/code' },
    { type: 'shared', days: 30, maxUses: 1, redeemBy: '2027-02-30' },
    { type: 'shared', days: 30, maxUses: 1, redeemBy: '2027-01-01' },
    { type: 'single', days: 30, emails: '' },
    { type: 'single', days: 30, emails: 'not-an-email' },
    { type: 'single', days: 30, emails: Array.from({ length: 201 }, (_, i) => `u${i}@mail.test`) },
  ];
  for (const body of bad) await assert.rejects(promo.createCodes(ADMIN, body), { status: 400 }, JSON.stringify(body).slice(0, 80));
});

test('a shared code name can be used only once', async () => {
  const { promo } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'TAKEN', days: 30, maxUses: 1 });
  await assert.rejects(promo.createCodes(ADMIN, { type: 'shared', code: 'taken', days: 7, maxUses: 1 }), { code: 'code_exists' });
});

test('the cap can be raised but not set below the uses so far', async () => {
  const { promo } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'CAPPED', days: 30, maxUses: 2 });
  await promo.redeem(user('a'), { code: 'CAPPED' });
  await promo.redeem(user('b'), { code: 'CAPPED' });
  await assert.rejects(promo.updateCode({ code: 'CAPPED', maxUses: 1 }), /lower than/);
  assert.equal((await promo.updateCode({ code: 'CAPPED', maxUses: 5 })).code.maxUses, 5);
  await promo.redeem(user('c'), { code: 'CAPPED' });
  await assert.rejects(promo.updateCode({ code: 'MISSING', active: false }), { code: 'code_not_found' });
});

test('the admin list shows each code, newest first, with who redeemed it', async () => {
  const { promo, clock } = setup();
  await promo.createCodes(ADMIN, { type: 'shared', code: 'OLDER', days: 30, maxUses: 5 });
  clock.date = new Date('2027-01-11T09:00:00Z');
  await promo.createCodes(ADMIN, { type: 'shared', code: 'NEWER', days: 30, maxUses: 5 });
  await promo.redeem(user('a'), { code: 'OLDER' });
  const { codes } = await promo.listCodes();
  assert.deepEqual(codes.map((c) => c.code), ['NEWER', 'OLDER']);
  assert.equal(codes[1].redemptions[0].email, 'a@mail.test');
  assert.equal(codes[1].createdBy, 'admin@revue.test');
});
