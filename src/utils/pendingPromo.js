// A promo code waiting for the user to sign in: from a booth link (?code=...) or the sign-up form.
// Kept in this browser only, until it is redeemed or refused.

const KEY = 'revue.pendingPromoCode';
const CODE_PATTERN = /^[A-Z0-9-]{4,32}$/;

// Same reading as the server: case and spaces don't matter
export function normalizePromoCode(value) {
    return String(value ?? '').toUpperCase().replace(/\s+/g, '');
}

export function isPromoCodeShape(value) {
    return CODE_PATTERN.test(normalizePromoCode(value));
}

// The code in a link, and the address without it (so it isn't shared again by accident)
export function takeCodeFromUrl(href) {
    const url = new URL(href);
    const code = url.searchParams.get('code');
    if (code === null) return { code: null, cleanUrl: null };
    url.searchParams.delete('code');
    const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
    return { code: isPromoCodeShape(code) ? normalizePromoCode(code) : null, cleanUrl };
}

export function savePendingPromo(code, storage = globalThis.localStorage) {
    try {
        if (isPromoCodeShape(code)) storage.setItem(KEY, normalizePromoCode(code));
    } catch { /* storage blocked: the user can still type the code */ }
}

export function readPendingPromo(storage = globalThis.localStorage) {
    try {
        return storage.getItem(KEY);
    } catch {
        return null;
    }
}

export function clearPendingPromo(storage = globalThis.localStorage) {
    try {
        storage.removeItem(KEY);
    } catch { /* nothing to clear */ }
}

export function formatPremiumDate(date) {
    return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// Shown from this many days before premium ends
export const PREMIUM_REMINDER_DAYS = 7;

export function daysLeft(until, now = new Date()) {
    return Math.ceil((until.getTime() - now.getTime()) / 86400000);
}
