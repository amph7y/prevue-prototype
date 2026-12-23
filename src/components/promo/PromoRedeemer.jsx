import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { clearPendingPromo, formatPremiumDate, readPendingPromo, savePendingPromo, takeCodeFromUrl } from '../../utils/pendingPromo.js';
import { promoErrorMessage } from './RedeemPromoModal.jsx';

// Asks the app to open the sign-up or sign-in page (App.jsx listens)
export const OPEN_AUTH_EVENT = 'revue:open-auth';

/**
 * Handles a code from a booth link (?code=...) or the sign-up form:
 * redeems it once the user is signed in, and until then shows a banner.
 */
export default function PromoRedeemer() {
    const { isAuthenticated, loading, redeemPromoCode } = useAuth();
    const [pending, setPending] = useState(() => readPendingPromo());
    const [hidden, setHidden] = useState(false);
    const working = useRef(false);

    // A code in the address is kept, then removed from the address
    useEffect(() => {
        const { code, cleanUrl } = takeCodeFromUrl(window.location.href);
        if (cleanUrl !== null) window.history.replaceState({}, document.title, cleanUrl);
        if (code) {
            savePendingPromo(code);
            setPending(code);
            setHidden(false);
        }
    }, []);

    // The sign-up form saves a code too
    useEffect(() => {
        const onSaved = () => setPending(readPendingPromo());
        window.addEventListener('revue:promo-saved', onSaved);
        return () => window.removeEventListener('revue:promo-saved', onSaved);
    }, []);

    useEffect(() => {
        if (loading || !isAuthenticated || !pending || working.current) return;
        working.current = true;
        (async () => {
            try {
                const result = await redeemPromoCode(pending);
                toast.success(`Code ${pending} applied. Premium is on until ${formatPremiumDate(new Date(result.promoUntil))}.`, { duration: 7000 });
                clearPendingPromo();
                setPending(null);
            } catch (error) {
                // A refused code is dropped; a network problem keeps it for the next visit
                if (error?.userMessage) {
                    toast.error(`${pending}: ${promoErrorMessage(error)}`, { duration: 7000 });
                    clearPendingPromo();
                    setPending(null);
                } else {
                    toast.error('Could not apply your promo code right now. It will be tried again next time.');
                }
            } finally {
                working.current = false;
            }
        })();
    }, [loading, isAuthenticated, pending, redeemPromoCode]);

    if (loading || isAuthenticated || !pending || hidden) return null;

    const open = (view) => window.dispatchEvent(new CustomEvent(OPEN_AUTH_EVENT, { detail: view }));
    return (
        <>
        {/* Room at the bottom of the page, so the banner never covers the last lines */}
        <div aria-hidden="true" className="h-36 sm:h-20" />
        <div role="status" className="fixed inset-x-0 bottom-0 z-[55] border-t border-teal-200 bg-teal-50 px-4 py-3 shadow-lg">
            <div className="mx-auto flex max-w-5xl flex-col items-center gap-3 sm:flex-row sm:justify-between">
                <p className="text-sm text-gray-800 text-center sm:text-left">
                    Sign up or sign in to get premium with code <span className="font-mono font-semibold">{pending}</span>.
                </p>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={() => open('register')} className="rounded-md bg-main px-4 py-2 text-sm font-semibold text-white hover:bg-main-dark">Sign up</button>
                    <button type="button" onClick={() => open('login')} className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">Sign in</button>
                    <button type="button" onClick={() => setHidden(true)} aria-label="Hide" className="px-2 text-gray-500 hover:text-gray-800">✕</button>
                </div>
            </div>
        </div>
        </>
    );
}
