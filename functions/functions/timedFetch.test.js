'use strict';

// Tests for the time limit on calls to outside services.
// Run inside functions/functions with:  npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTimedFetch } = require('./timedFetch');

const LIMIT = { timeoutMs: 50, service: 'The AI service' };

// A stand-in that answers after `delayMs`, or never, and stops when told to, like fetch
const slowFetch = (delayMs, reply = { ok: true }) => (url, { signal }) => new Promise((resolve, reject) => {
  const timer = delayMs === Infinity ? null : setTimeout(() => resolve(reply), delayMs);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
});

test('a reply in time is passed on', async () => {
  const timed = createTimedFetch(slowFetch(5, { ok: true, value: 7 }));
  assert.equal(await timed('u', {}, LIMIT, async (r) => r.value), 7);
});

test('a reply that never comes becomes a clear 504 error', async () => {
  const timed = createTimedFetch(slowFetch(Infinity));
  const started = Date.now();
  await assert.rejects(timed('u', {}, LIMIT, async () => 'x'), {
    status: 504, code: 'upstream_timeout', message: 'The AI service took too long to reply. Please try again.',
  });
  assert.ok(Date.now() - started < 1000);
});

test('a reply whose content never finishes is also stopped', async () => {
  const timed = createTimedFetch(slowFetch(1));
  const neverEnds = () => new Promise(() => {});
  await assert.rejects(timed('u', {}, LIMIT, neverEnds), { status: 504, code: 'upstream_timeout' });
});

test('a reading error that swallows the stop still counts as too slow', async () => {
  const timed = createTimedFetch(slowFetch(1));
  const swallows = () => new Promise((resolve) => setTimeout(() => resolve({}), 120));
  await assert.rejects(timed('u', {}, LIMIT, swallows), { code: 'upstream_timeout' });
});

test('other errors are passed on unchanged', async () => {
  const timed = createTimedFetch(async () => { throw new Error('network down'); });
  await assert.rejects(timed('u', {}, LIMIT, async () => null), /network down/);
  const badReply = createTimedFetch(slowFetch(1));
  await assert.rejects(badReply('u', {}, LIMIT, async () => { throw new Error('bad reply'); }), /bad reply/);
});

test('a fetch that ignores the stop is still given up on', async () => {
  const timed = createTimedFetch(() => new Promise(() => {}));
  await assert.rejects(timed('u', {}, LIMIT, async () => null), { code: 'upstream_timeout' });
});
