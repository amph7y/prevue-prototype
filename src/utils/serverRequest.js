// The shared request to ReVue's server functions.

// Refusals that trying again straight away can't fix
const FINAL_CODES = new Set([
    'sign_in_required', 'session_expired', 'email_not_verified', 'account_inactive', 'plan_required',
    'daily_limit', 'minute_limit', 'shared_limit', 'switched_off',
    // Promo codes
    'invalid_code', 'code_already_used', 'code_inactive', 'code_expired', 'code_used_up',
]);

export class ServerError extends Error {
    constructor(status, message, code) {
        super(message);
        this.name = 'ServerError';
        this.status = status;
        this.code = code || null;
        this.noRetry = FINAL_CODES.has(code);
        // Set only for messages written for the user
        this.userMessage = this.noRetry ? message : null;
    }
}

async function readError(response) {
    const body = await response.json().catch(() => null);
    const message = body && typeof body.error === 'string' && body.error ? body.error : `The server replied with an error (${response.status}).`;
    return new ServerError(response.status, message, body && body.code);
}

export function createServerPost({ getToken, fetchFn = (...args) => fetch(...args) }) {
    const send = async (url, body, forceRefresh) => {
        const token = await getToken(forceRefresh);
        return fetchFn(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            body: JSON.stringify(body),
        });
    };
    return async (url, body) => {
        const response = await send(url, body, false);
        if (response.ok) return response;
        const error = await readError(response);
        // An old token is renewed once
        if (error.code !== 'session_expired') throw error;
        const second = await send(url, body, true);
        if (second.ok) return second;
        throw await readError(second);
    };
}
