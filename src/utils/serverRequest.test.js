// Tests for the shared request to the server functions.
// Run from the project folder with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServerPost } from './serverRequest.js';

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

function setup(replies, tokens = ['T1', 'T2']) {
    const sent = [];
    const post = createServerPost({
        getToken: async (fresh) => (tokens ? tokens[fresh ? 1 : 0] : null),
        fetchFn: async (url, options) => {
            sent.push(options.headers.Authorization);
            return replies.shift();
        },
    });
    return { post, sent };
}

test('a signed-in user sends a token; a guest sends none', async () => {
    const user = setup([reply(200, {})]);
    await user.post('u', {});
    assert.deepEqual(user.sent, ['Bearer T1']);
    const guest = setup([reply(200, {})], null);
    await guest.post('u', {});
    assert.deepEqual(guest.sent, [undefined]);
});

test('an expired token is renewed once', async () => {
    const good = setup([reply(401, { error: 'old', code: 'session_expired' }), reply(200, {})]);
    assert.equal((await good.post('u', {})).status, 200);
    assert.deepEqual(good.sent, ['Bearer T1', 'Bearer T2']);
    const bad = setup([reply(401, { error: 'old', code: 'session_expired' }), reply(401, { error: 'old', code: 'session_expired' })]);
    await assert.rejects(bad.post('u', {}), { noRetry: true });
    assert.equal(bad.sent.length, 2);
});

test('limit messages are shown to the user and not retried', async () => {
    const { post } = setup([reply(429, { error: 'You have reached your daily limit.', code: 'daily_limit' })]);
    await assert.rejects(post('u', {}), { noRetry: true, userMessage: 'You have reached your daily limit.', status: 429 });
});

test('other errors can be retried', async () => {
    const { post } = setup([reply(502, { error: 'PubMed is not available right now.' })]);
    await assert.rejects(post('u', {}), { noRetry: false, userMessage: null, message: /PubMed/ });
    const html = setup([{ ok: false, status: 500, json: async () => { throw new Error('html'); } }]);
    await assert.rejects(html.post('u', {}), /error \(500\)/);
});
