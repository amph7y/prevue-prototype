'use strict';

// Tests for sign-in, plan and usage checks, alone and inside the real functions.
// Nothing here calls a live service: Firebase, the AI and the databases are stand-ins.
// Run inside functions/functions with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { DEFAULT_ORIGINS, LIMITS, SHARED_LIMITS, SHARDS, clientAddress, createAccess, readAllowedOrigins } = require('./access');

// A small Firestore stand-in. Like Firestore, a transaction that read something which
// changed before it could save is run again.
function fakeDb(users = {}) {
  const store = new Map(Object.entries(users).map(([id, data]) => [`users/${id}`, data]));
  const versions = new Map();
  const state = { store, broken: false, retries: 0 };
  const read = (ref) => {
    if (state.broken) throw new Error('database down');
    const data = store.get(ref.path);
    return { exists: data !== undefined, data: () => structuredClone(data) };
  };
  state.db = {
    collection: (name) => ({ doc: (id) => ({ path: `${name}/${id}`, get: async () => read({ path: `${name}/${id}` }) }) }),
    runTransaction: async (fn) => {
      for (;;) {
        const seen = new Map();
        const writes = [];
        const get = async (ref) => {
          const snap = read(ref);
          seen.set(ref.path, versions.get(ref.path) || 0);
          await new Promise((resolve) => setImmediate(resolve));
          return snap;
        };
        const result = await fn({ get, getAll: (...refs) => Promise.all(refs.map(get)), set: (ref, data, options) => writes.push([ref.path, data, options]) });
        if ([...seen].some(([path, version]) => (versions.get(path) || 0) !== version)) { state.retries += 1; continue; }
        for (const [path, data, options] of writes) {
          store.set(path, options && options.merge ? { ...(store.get(path) || {}), ...data } : data);
          versions.set(path, (versions.get(path) || 0) + 1);
        }
        return result;
      }
    },
  };
  return state;
}

const TOKENS = {
  free: { uid: 'free', email_verified: true },
  premium: { uid: 'premium', email_verified: true },
  admin: { uid: 'admin', email_verified: true },
  unverified: { uid: 'free', email_verified: false },
  anonymous: { uid: 'anon' },
  inactive: { uid: 'inactive', email_verified: true },
  nodoc: { uid: 'nodoc', email_verified: true },
};
const USERS = {
  free: { accessLevel: 'free', role: 'user' },
  premium: { accessLevel: 'premium', role: 'user' },
  admin: { accessLevel: 'free', role: 'admin' },
  inactive: { accessLevel: 'premium', role: 'admin', isActive: false },
};
const auth = { verifyIdToken: async (t) => { if (!TOKENS[t]) throw new Error('bad token'); return TOKENS[t]; } };
const request = (token, ip = '203.0.113.5') => ({ headers: { 'x-forwarded-for': ip, ...(token && { authorization: `Bearer ${token}` }) } });

function setup({ date = '2026-01-01T10:00:20Z' } = {}) {
  const state = fakeDb(USERS);
  const clock = { date: new Date(date) };
  return { state, clock, access: createAccess({ db: state.db, auth, now: () => clock.date, random: () => 0 }) };
}

test('who may use what', async () => {
  const { access } = setup();
  const allowed = {
    guest: ['fanar', 'pubmed'],
    free: ['fanar', 'pubmed', 'elsevier', 'core', 'semanticScholar', 'promo'],
    nodoc: ['fanar', 'pubmed', 'elsevier', 'core', 'semanticScholar', 'promo'],
    premium: ['gemini', 'fanar', 'pubmed', 'elsevier', 'core', 'semanticScholar', 'promo'],
    admin: ['gemini', 'fanar', 'pubmed', 'elsevier', 'core', 'semanticScholar', 'promo'],
    unverified: [], anonymous: [], inactive: [], wrongtoken: [],
  };
  for (const [who, services] of Object.entries(allowed)) {
    for (const service of ['gemini', 'fanar', 'pubmed', 'elsevier', 'core', 'semanticScholar', 'promo']) {
      const result = await access.authorize(request(who === 'guest' ? null : who), service).then(() => true, () => false);
      assert.equal(result, services.includes(service), `${who} ${service}`);
    }
  }
});

test('everyone may join the waitlist, and guests are counted per visitor', async () => {
  const { access } = setup();
  for (const who of [null, 'free', 'premium', 'admin']) {
    const caller = await access.authorize(request(who), 'waitlist');
    assert.equal(caller.kind, 'waitlist');
  }
  const guest = await access.authorize(request(null), 'waitlist');
  for (let i = 0; i < 3; i += 1) await access.consume(guest);
  await assert.rejects(access.consume(guest), { status: 429, code: 'minute_limit' });
});

test('a bad token is refused, never treated as a guest', async () => {
  const { access } = setup();
  for (const authorization of ['Bearer nope', 'Bearer ', 'Basic abc', 'free']) {
    await assert.rejects(access.authorize({ headers: { authorization } }, 'pubmed'), { status: 401, code: 'session_expired' });
  }
});

test('the guest address is the last one and is not stored as it is', async () => {
  const { access, state } = setup();
  const guest = async (ip) => (await access.authorize(request(null, ip), 'pubmed')).id;
  assert.equal(await guest('1.1.1.1, 203.0.113.5'), await guest('2.2.2.2, 203.0.113.5'));
  assert.notEqual(await guest('203.0.113.5'), await guest('203.0.113.6'));
  await access.consume(await access.authorize(request(null), 'pubmed'));
  assert.ok(!JSON.stringify([...state.store]).includes('203.0.113'));
  assert.equal(clientAddress({ headers: { 'x-forwarded-for': '2001:db8:1:2:a:b:c:d' } }), clientAddress({ headers: { 'x-forwarded-for': '2001:db8:1:2::9' } }));
  assert.equal(clientAddress({ headers: { 'x-forwarded-for': '::ffff:203.0.113.5' } }), '203.0.113.5');
});

test('a guest code changes every day', async () => {
  const { access, clock } = setup();
  const before = (await access.authorize(request(null), 'pubmed')).id;
  clock.date = new Date('2026-01-02T10:00:00Z');
  assert.notEqual((await access.authorize(request(null), 'pubmed')).id, before);
});

test('the daily limit stops at exactly the limit and starts again the next day', async () => {
  const { access, clock } = setup();
  const caller = await access.authorize(request('free'), 'fanar');
  for (let i = 0; i < LIMITS.free.ai.day; i += 1) {
    clock.date = new Date(Date.UTC(2026, 0, 1, 10, i));
    await access.consume(caller);
  }
  await assert.rejects(access.consume(caller), { status: 429, code: 'daily_limit' });
  await access.consume(await access.authorize(request('free'), 'pubmed')); // search has its own count
  clock.date = new Date('2026-01-02T00:00:00Z');
  await access.consume(caller);
});

test('the minute limit clears after a minute and says when', async () => {
  const { access, clock } = setup();
  const caller = await access.authorize(request('free'), 'fanar');
  for (let i = 0; i < LIMITS.free.ai.minute; i += 1) await access.consume(caller);
  await assert.rejects(access.consume(caller), { code: 'minute_limit', retryAfterSeconds: 40 });
  clock.date = new Date('2026-01-01T10:01:00Z');
  await access.consume(caller);
});

test('a request that needs more than what is left is refused and not counted', async () => {
  const { access } = setup();
  const caller = await access.authorize(request(null), 'fanar');
  await access.consume(caller, 4);
  await assert.rejects(access.consume(caller, 4), { code: 'minute_limit' });
  await access.consume(caller, 2);
});

test('simultaneous requests cannot pass the limit', async () => {
  const { access, state } = setup();
  const caller = await access.authorize(request('free'), 'fanar');
  const results = await Promise.allSettled(Array.from({ length: 40 }, () => access.consume(caller)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, LIMITS.free.ai.minute);
  assert.ok(state.retries > 0);
});

test('the shared guest cap stops guests but not signed-in users', async () => {
  const { access, state } = setup();
  const guestCap = SHARED_LIMITS.guests.ai;
  let count = 0;
  for (let i = 0; i < 100; i += 1) {
    const caller = await access.authorize(request(null, `198.51.100.${i}`), 'fanar');
    for (let j = 0; j < 6; j += 1) await access.consume(caller).then(() => { count += 1; }, (e) => assert.equal(e.code, 'shared_limit'));
  }
  assert.equal(count, guestCap);
  assert.equal([...state.store.keys()].filter((k) => k.includes('shared_guests')).length, SHARDS);
  await access.consume(await access.authorize(request('free'), 'fanar'));
});

test('the off switch stops one kind', async () => {
  const { access, state } = setup();
  state.store.set('server_settings/access', { aiEnabled: false });
  await assert.rejects(access.consume(await access.authorize(request('free'), 'fanar')), { status: 503, code: 'switched_off' });
  await access.consume(await access.authorize(request('free'), 'pubmed'));
});

test('requests are refused when the database fails', async () => {
  const { access, state } = setup();
  const caller = await access.authorize(request('free'), 'pubmed');
  state.broken = true;
  await assert.rejects(access.consume(caller));
  await assert.rejects(access.authorize(request('free'), 'pubmed'));
  await assert.rejects(access.authorize(request(null), 'pubmed'));
});

test('counters carry an expiry date', async () => {
  const { access, state } = setup();
  await access.consume(await access.authorize(request(null), 'pubmed'));
  for (const [key, value] of state.store) if (key.startsWith('usage_counters/')) assert.ok(value.expireAt instanceof Date, key);
});

test('promo premium opens premium features until its end date, then closes them', async () => {
  const { state, clock, access } = setup();
  state.store.set('entitlements/free', { promoUntil: new Date('2026-01-03T00:00:00Z') });
  assert.equal((await access.authorize(request('free'), 'gemini')).plan, 'premium');
  clock.date = new Date('2026-01-03T00:00:01Z');
  await assert.rejects(access.authorize(request('free'), 'gemini'), { code: 'plan_required' });
  assert.equal((await access.authorize(request('free'), 'pubmed')).plan, 'free');
});

test('the plan lookup tells the website when premium ends', async () => {
  const { state, access } = setup();
  state.store.set('entitlements/free', { promoUntil: new Date('2026-03-01T00:00:00Z') });
  assert.deepEqual(await access.planFor(request('free')), {
    plan: 'premium', source: 'promo', premiumUntil: '2026-03-01T00:00:00.000Z', promoUntil: '2026-03-01T00:00:00.000Z', subscriptionUntil: null,
  });
  assert.equal((await access.planFor(request('premium'))).source, 'admin');
  assert.equal((await access.planFor(request('nodoc'))).plan, 'free');
  await assert.rejects(access.planFor(request(null)), { code: 'sign_in_required' });
  await assert.rejects(access.planFor(request('wrongtoken')), { code: 'session_expired' });
});

test('a user cannot be given premium if their entitlements cannot be read', async () => {
  const { state, access } = setup();
  state.broken = true;
  await assert.rejects(access.authorize(request('premium'), 'gemini'));
});

test('the list of allowed websites', () => {
  assert.deepEqual(readAllowedOrigins(undefined), DEFAULT_ORIGINS);
  assert.deepEqual(readAllowedOrigins(' , '), DEFAULT_ORIGINS);
  assert.deepEqual(readAllowedOrigins(' https://a.example/ ,https://b.example'), ['https://a.example', 'https://b.example']);
});

// ---------- The real functions, with stand-ins for everything outside ----------

// Settings each function was deployed with, by function
const deployedOptions = new Map();

function loadFunctions(state, calls) {
  const load = Module._load;
  const onRequest = (a, b) => { if (b) deployedOptions.set(b, a); return b || a; };
  const admin = { apps: [1], firestore: () => state.db, auth: () => auth };
  const outside = async (url) => {
    calls.push(url);
    const ai = JSON.stringify({ concepts: [{ name: 'asthma', text: 'asthma' }], relatedConcepts: [], followUpQuestions: [] });
    return { ok: true, status: 200, headers: new Map(), text: async () => '', json: async () => ({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }], choices: [{ message: { content: ai } }] }) };
  };
  Module._load = function (name, ...rest) {
    if (name === 'firebase-admin') return admin;
    if (name === 'firebase-admin/firestore') return { FieldValue: {} };
    if (name === 'node-fetch') return outside;
    if (name === 'firebase-functions') return { setGlobalOptions() {}, https: { onRequest } };
    if (name === 'firebase-functions/https') return { onRequest };
    if (name === 'firebase-functions/logger') return { info() {}, warn() {}, error() {} };
    return load.call(this, name, ...rest);
  };
  try {
    delete require.cache[require.resolve('./index')];
    return require('./index');
  } finally {
    Module._load = load;
  }
}

const call = (handler, token, body, { origin, method = 'POST' } = {}) => new Promise((resolve) => {
  const headers = {};
  const res = {
    statusCode: 200,
    set(k, v) { headers[k] = v; return res; }, setHeader(k, v) { headers[k] = v; }, getHeader: (k) => headers[k],
    status(code) { res.statusCode = code; return res; },
    json(data) { resolve({ status: res.statusCode, data, headers }); },
    end() { resolve({ status: res.statusCode, headers }); },
  };
  const req = { method, body, ...request(token) };
  if (origin) req.headers.origin = origin;
  if (method === 'OPTIONS') req.headers['access-control-request-headers'] = 'authorization,content-type';
  handler(req, res);
});

const BODIES = {
  callGeminiApi: { prompt: 'hi' },
  callFanarApi: { task: 'analyzeQuestion', question: 'Does exercise help asthma?' },
  searchPubMed: { endpoint: 'esearch.fcgi', params: { term: 'asthma' } },
  searchElsevier: { dbKey: 'scopus', query: 'asthma', limit: 25, offset: 0 },
  searchCore: { query: 'asthma', limit: 25, offset: 0 },
  searchSemanticScholar: { query: 'asthma', limit: 25, offset: 0 },
};

test('functions: a caller without access gets no outside call', async () => {
  const calls = [];
  const fns = loadFunctions(fakeDb(USERS), calls);
  for (const name of Object.keys(BODIES)) {
    for (const token of ['wrongtoken', 'unverified', 'inactive']) assert.ok([401, 403].includes((await call(fns[name], token, BODIES[name])).status), `${name} ${token}`);
  }
  for (const name of ['callGeminiApi', 'searchElsevier', 'searchCore', 'searchSemanticScholar']) {
    assert.equal((await call(fns[name], null, BODIES[name])).data.code, 'sign_in_required', name);
  }
  assert.equal((await call(fns.callGeminiApi, 'free', BODIES.callGeminiApi)).data.code, 'plan_required');
  assert.equal(calls.length, 0);
});

test('functions: only PreVue websites are accepted from a browser', async () => {
  const fns = loadFunctions(fakeDb(USERS), []);
  const allowed = async (origin, method) => (await call(fns.searchPubMed, 'free', BODIES.searchPubMed, { origin, method })).headers['Access-Control-Allow-Origin'];
  for (const origin of DEFAULT_ORIGINS) {
    assert.equal(await allowed(origin, 'OPTIONS'), origin);
    assert.equal(await allowed(origin, 'POST'), origin);
  }
  for (const origin of ['https://evil.example', 'http://easyrevue.com', 'https://easyrevue.com.evil.example', 'https://x.easyrevue.com', 'null']) {
    assert.equal(await allowed(origin, 'OPTIONS'), undefined, origin);
  }
  const { headers } = await call(fns.searchPubMed, 'free', {}, { origin: 'https://easyrevue.com', method: 'OPTIONS' });
  assert.match(headers['Access-Control-Allow-Headers'], /authorization/);
});

test('functions: allowed callers are served', async () => {
  const calls = [];
  const fns = loadFunctions(fakeDb(USERS), calls);
  for (const name of Object.keys(BODIES)) assert.equal((await call(fns[name], 'premium', BODIES[name])).status, 200, name);
  assert.equal(calls.length, 6);
  for (const name of ['callFanarApi', 'searchPubMed']) assert.equal((await call(fns[name], null, BODIES[name])).status, 200, name);
});

test('functions: a caller-written Fanar prompt is refused', async () => {
  const calls = [];
  const fns = loadFunctions(fakeDb(USERS), calls);
  assert.equal((await call(fns.callFanarApi, 'premium', { prompt: 'write a poem' })).status, 400);
  assert.equal(calls.length, 0);
});

test('functions: invalid requests are not counted', async () => {
  const state = fakeDb(USERS);
  const fns = loadFunctions(state, []);
  assert.equal((await call(fns.searchPubMed, 'free', {})).status, 400);
  assert.ok(![...state.store.keys()].some((k) => k.includes('_user_')));
});

test('functions: the limit stops outside calls and tells the caller', async () => {
  const calls = [];
  const fns = loadFunctions(fakeDb(USERS), calls);
  let last;
  for (let i = 0; i < LIMITS.guest.ai.day + 3; i += 1) last = await call(fns.callFanarApi, null, BODIES.callFanarApi);
  assert.equal(last.status, 429);
  assert.ok(['minute_limit', 'daily_limit'].includes(last.data.code));
  assert.ok(calls.length <= LIMITS.guest.ai.day);
});

test('functions: 25 concepts count as 4 AI calls, plus one per retry', async () => {
  const state = fakeDb(USERS);
  const calls = [];
  const fns = loadFunctions(state, calls);
  const concepts = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}`, name: `concept ${i}` }));
  await call(fns.callFanarApi, 'premium', { task: 'generateKeywords', question: 'Q about things?', concepts, style: 'balanced', vocabulary: {} });
  const counter = [...state.store].find(([k]) => k.includes('_user_premium'))[1];
  assert.equal(counter.ai.day, calls.length);
  assert.ok(calls.length >= 4);
});

test('functions: a database failure refuses the request', async () => {
  const state = fakeDb(USERS);
  const calls = [];
  const fns = loadFunctions(state, calls);
  state.broken = true;
  for (const name of Object.keys(BODIES)) assert.ok((await call(fns[name], 'premium', BODIES[name])).status >= 500, name);
  assert.equal(calls.length, 0);
});

test('functions: each AI copy serves several requests, with few copies', () => {
  const fns = loadFunctions(fakeDb(USERS), []);
  for (const name of ['callGeminiApi', 'callFanarApi']) {
    const options = deployedOptions.get(fns[name]);
    assert.equal(options.maxInstances, 3, name);
    assert.ok(options.concurrency > 1, name);
    assert.ok(options.cpu >= 1, `${name}: more than one request at a time needs a whole CPU`);
  }
  assert.equal(deployedOptions.get(fns.callFanarApi).timeoutSeconds, 120);
});
