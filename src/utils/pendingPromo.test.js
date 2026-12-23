// Tests for promo codes waiting for sign-in. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePromoCode, takeCodeFromUrl, savePendingPromo, readPendingPromo, clearPendingPromo, daysLeft } from './pendingPromo.js';

const memory = () => {
    const map = new Map();
    return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
};

test('codes are read like the server reads them', () => {
    assert.equal(normalizePromoCode(' websummit 27 '), 'WEBSUMMIT27');
});

test('a booth link gives the code, and the address without it', () => {
    assert.deepEqual(takeCodeFromUrl('https://easyrevue.com/?code=websummit27'), { code: 'WEBSUMMIT27', cleanUrl: '/' });
    assert.deepEqual(takeCodeFromUrl('https://easyrevue.com/?ref=a&code=VIP-2027#top'), { code: 'VIP-2027', cleanUrl: '/?ref=a#top' });
    assert.deepEqual(takeCodeFromUrl('https://easyrevue.com/?code=<script>'), { code: null, cleanUrl: '/' });
    assert.deepEqual(takeCodeFromUrl('https://easyrevue.com/'), { code: null, cleanUrl: null });
});

test('a pending code is kept until cleared, and odd values are ignored', () => {
    const storage = memory();
    savePendingPromo('bad code!', storage);
    assert.equal(readPendingPromo(storage), null);
    savePendingPromo('websummit27', storage);
    assert.equal(readPendingPromo(storage), 'WEBSUMMIT27');
    clearPendingPromo(storage);
    assert.equal(readPendingPromo(storage), null);
});

test('days left round up, so the last day still counts', () => {
    const now = new Date('2027-03-01T10:00:00Z');
    assert.equal(daysLeft(new Date('2027-03-08T10:00:00Z'), now), 7);
    assert.equal(daysLeft(new Date('2027-03-01T11:00:00Z'), now), 1);
});
