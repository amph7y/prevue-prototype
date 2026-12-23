'use strict';

// Tests for the waitlist. Firestore is a small stand-in. Run inside functions/functions with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWaitlistService } = require('./waitlist');

function fakeDb() {
  const store = new Map();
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
    collection: (name) => ({ doc: (id) => ({ path: `${name}/${id}` }), orderBy: (field, direction) => query(name, field, direction) }),
    runTransaction: async (fn) => fn({ get: async (ref) => read(ref.path), set: (ref, data) => store.set(ref.path, structuredClone(data)) }),
  };
  return { db, store };
}

function setup() {
  const state = fakeDb();
  const clock = { date: new Date('2027-01-10T09:00:00Z') };
  return { ...state, clock, waitlist: createWaitlistService({ db: state.db, now: () => clock.date }) };
}

test('an entry is saved and shown to admins', async () => {
  const { waitlist } = setup();
  await waitlist.join({ name: '  Sara  Ali ', email: 'Sara@Example.com', phone: '+974 5555 1234', notify: true });
  const { entries } = await waitlist.list();
  assert.equal(entries.length, 1);
  assert.deepEqual({ ...entries[0], id: undefined }, {
    id: undefined, name: 'Sara Ali', email: 'sara@example.com', phone: '+974 5555 1234', notify: true,
    submissions: 1, createdAt: '2027-01-10T09:00:00.000Z', updatedAt: '2027-01-10T09:00:00.000Z',
  });
});

test('signing up again with the same email updates the entry instead of adding a copy', async () => {
  const { waitlist, clock } = setup();
  await waitlist.join({ name: 'Sara', email: 'sara@example.com' });
  clock.date = new Date('2027-01-12T09:00:00Z');
  await waitlist.join({ name: 'Sara Ali', email: 'SARA@example.com', phone: '123' });
  const { entries } = await waitlist.list();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'Sara Ali');
  assert.equal(entries[0].submissions, 2);
  assert.equal(entries[0].createdAt, '2027-01-10T09:00:00.000Z');
  assert.equal(entries[0].updatedAt, '2027-01-12T09:00:00.000Z');
});

test('bad input is refused with a clear message', async () => {
  const { waitlist } = setup();
  await assert.rejects(waitlist.join({ email: 'a@b.co' }), { status: 400, message: 'Please enter your name.' });
  await assert.rejects(waitlist.join({ name: 'A', email: 'not-an-email' }), { status: 400, message: 'Please enter a valid email address.' });
  await assert.rejects(waitlist.join({ name: 'A', email: 'a@b.co', phone: '<script>' }), { status: 400, message: 'Please enter a valid phone number.' });
  await assert.rejects(waitlist.join({ name: 'x'.repeat(101), email: 'a@b.co' }), { status: 400 });
  await assert.rejects(waitlist.join(null), { status: 400 });
});

test('a bot that fills the hidden field is told "done" but nothing is saved', async () => {
  const { waitlist, store } = setup();
  assert.deepEqual(await waitlist.join({ name: 'Bot', email: 'bot@spam.test', website: 'http://spam' }), { ok: true });
  assert.equal(store.size, 0);
});

test('the list is newest first', async () => {
  const { waitlist, clock } = setup();
  await waitlist.join({ name: 'First', email: 'first@example.com' });
  clock.date = new Date('2027-01-11T09:00:00Z');
  await waitlist.join({ name: 'Second', email: 'second@example.com' });
  const { entries } = await waitlist.list();
  assert.deepEqual(entries.map((e) => e.name), ['Second', 'First']);
});
