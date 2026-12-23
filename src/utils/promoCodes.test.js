// Tests for the admin promo code helpers. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { codeStatus, codeLink, codesAsLines, codesAsCsv, filterCodes, redeemByDay } from './promoCodes.js';

const NOW = new Date('2027-01-10T12:00:00Z');
const code = (extra) => ({ code: 'WEBSUMMIT27', type: 'shared', days: 60, maxUses: 10, uses: 0, active: true, redeemBy: null, email: null, note: '', ...extra });

test('status: Off, then Expired, then Used up, else Active', () => {
    assert.equal(codeStatus(code(), NOW), 'Active');
    assert.equal(codeStatus(code({ uses: 10 }), NOW), 'Used up');
    assert.equal(codeStatus(code({ redeemBy: '2027-01-01T20:59:59.999Z', uses: 10 }), NOW), 'Expired');
    assert.equal(codeStatus(code({ active: false, redeemBy: '2027-01-01T20:59:59.999Z' }), NOW), 'Off');
});

test('booth link and copied lines', () => {
    assert.equal(codeLink('REVUE-7KQ4-M9TX'), 'https://easyrevue.com/?code=REVUE-7KQ4-M9TX');
    assert.equal(codesAsLines([code(), code({ code: 'REVUE-AAAA-BBBB', email: 'sara@mail.test' })]), 'WEBSUMMIT27\nsara@mail.test – REVUE-AAAA-BBBB');
});

test('CSV quotes commas and blocks spreadsheet formulas', () => {
    const csv = codesAsCsv([code({ note: 'Booth, day 1' }), code({ note: '=HYPERLINK("x")' })]).split('\n');
    assert.equal(csv[0], 'Email,Code,Type,Days,Use cap,Redeem by,Link,Note');
    assert.ok(csv[1].endsWith(',"Booth, day 1"'));
    assert.ok(csv[2].endsWith(`,"'=HYPERLINK(""x"")"`));
});

test('search and type filter', () => {
    const list = [code(), code({ code: 'REVUE-AAAA-BBBB', type: 'single', email: 'sara@mail.test' }), code({ code: 'VIP', note: 'Investors' })];
    assert.equal(filterCodes(list, 'sara', 'all').length, 1);
    assert.equal(filterCodes(list, 'invest', 'all')[0].code, 'VIP');
    assert.equal(filterCodes(list, '', 'single').length, 1);
});

test('redeem-by shows the day in Qatar that was entered', () => {
    assert.equal(redeemByDay('2027-02-28T20:59:59.999Z'), '2027-02-28');
    assert.equal(redeemByDay(null), '');
});
