
import toast from 'react-hot-toast';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Standardized error handling for user-facing messages
export function handleError(error, context = '', showToast = true) {
    console.error(`Error${context ? ` in ${context}` : ''}:`, error);
    
    const userMessage = error?.userMessage || 'An error occurred. Please contact the administrator if this persists.';
    
    if (showToast) {
        // The same server message (such as a reached limit) is shown once, not once per database
        toast.error(userMessage, error?.userMessage ? { id: userMessage } : undefined);
    }
    
    return userMessage;
}


export async function retryAsync(fn, { tries = 5, baseDelayMs = 800, factor = 3 } = {}) {
    let attempt = 0;
    let lastError;
    while (attempt < tries) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            attempt += 1;
            if (attempt >= tries || err?.noRetry) break;
            const delay = baseDelayMs * Math.pow(factor, attempt - 1);
            await sleep(delay);
        }
    }
    throw lastError;
};
