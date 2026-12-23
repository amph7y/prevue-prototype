import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { PREMIUM_REMINDER_DAYS, daysLeft, formatPremiumDate } from '../../utils/pendingPromo.js';
import RedeemPromoModal from './RedeemPromoModal.jsx';

// On the dashboard: a reminder before premium with an end date runs out,
// and a "Have a promo code?" link for everyone else.
export default function PremiumNotice() {
    const { isPremium, premiumUntil } = useAuth();
    const [open, setOpen] = useState(false);
    const left = premiumUntil ? daysLeft(premiumUntil) : null;
    const ending = isPremium && left !== null && left <= PREMIUM_REMINDER_DAYS;
    // Admin-granted premium never ends, so there's nothing to show
    if (isPremium && !ending) return null;

    return (
        <>
            {ending ? (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                    <p className="text-sm text-amber-900">
                        Your premium ends on <strong>{formatPremiumDate(premiumUntil)}</strong> ({left <= 1 ? 'in 1 day' : `in ${left} days`}).
                    </p>
                    <button type="button" onClick={() => setOpen(true)} className="text-sm font-semibold text-amber-900 hover:underline">Have another code?</button>
                </div>
            ) : (
                <div className="flex justify-end">
                    <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium text-main-dark hover:underline">Have a promo code?</button>
                </div>
            )}
            {open && <RedeemPromoModal onClose={() => setOpen(false)} />}
        </>
    );
}
