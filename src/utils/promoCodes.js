// Helpers for the admin promo codes page. The server does every check; these only display.

export const SITE_URL = 'https://easyrevue.com';

// Active, Off, Expired or Used up, in that order of importance
export function codeStatus(code, now = new Date()) {
    if (!code.active) return 'Off';
    if (code.redeemBy && new Date(code.redeemBy) <= now) return 'Expired';
    if (code.uses >= code.maxUses) return 'Used up';
    return 'Active';
}

// The link for a booth QR code: opening it starts redeeming the code
export function codeLink(code) {
    return `${SITE_URL}/?code=${encodeURIComponent(code)}`;
}

// One line per code, for pasting into an email or chat
export function codesAsLines(codes) {
    return codes.map((c) => (c.email ? `${c.email} – ${c.code}` : c.code)).join('\n');
}

export const csvCell = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    // A leading = + - @ would run as a formula in Excel
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function codesAsCsv(codes) {
    const header = ['Email', 'Code', 'Type', 'Days', 'Use cap', 'Redeem by', 'Link', 'Note'];
    const rows = codes.map((c) => [c.email || '', c.code, c.type, c.days, c.maxUses, c.redeemBy ? c.redeemBy.slice(0, 10) : '', codeLink(c.code), c.note || '']);
    return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
}

// Search by code, email or note; filter by type ('all', 'shared', 'single')
export function filterCodes(codes, search, type = 'all') {
    const q = search.trim().toLowerCase();
    return codes.filter((c) => (type === 'all' || c.type === type)
        && (!q || [c.code, c.email, c.note].some((field) => field && field.toLowerCase().includes(q))));
}

// The redeem-by date as the admin entered it (stored as the end of that day in Qatar)
export function redeemByDay(iso) {
    if (!iso) return '';
    return new Date(new Date(iso).getTime() + 3 * 3600000).toISOString().slice(0, 10);
}
