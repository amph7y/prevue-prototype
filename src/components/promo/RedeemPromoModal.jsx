import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatPremiumDate, isPromoCodeShape } from '../../utils/pendingPromo.js';

// The server's own wording for refused codes; anything else gets a general message
export function promoErrorMessage(error) {
    return error?.userMessage || 'Could not redeem the code. Please try again.';
}

export default function RedeemPromoModal({ onClose }) {
    const { redeemPromoCode } = useAuth();
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const inputRef = useRef(null);

    useEffect(() => {
        inputRef.current?.focus();
        const onKey = (event) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    const submit = async (event) => {
        event.preventDefault();
        if (!isPromoCodeShape(code)) {
            setError('Codes are 4 to 32 letters, numbers or dashes.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const result = await redeemPromoCode(code);
            toast.success(`Premium is on until ${formatPremiumDate(new Date(result.promoUntil))}.`, { duration: 6000 });
            onClose();
        } catch (err) {
            setError(promoErrorMessage(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="redeem-title" className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl space-y-4">
                <div>
                    <h2 id="redeem-title" className="text-lg font-semibold text-gray-900">Redeem a promo code</h2>
                    <p className="mt-1 text-sm text-gray-600">Enter your code to get ReVue premium.</p>
                </div>
                <div>
                    <label htmlFor="promo-code" className="sr-only">Promo code</label>
                    <input id="promo-code" ref={inputRef} value={code} onChange={(e) => { setCode(e.target.value); setError(''); }}
                        placeholder="Enter your code" maxLength={40} autoComplete="off" spellCheck={false}
                        aria-invalid={!!error} aria-describedby={error ? 'promo-error' : undefined}
                        className="block w-full rounded-md border border-gray-300 px-3 py-2 font-mono uppercase tracking-wide placeholder:normal-case placeholder:font-sans placeholder:tracking-normal focus:border-main focus:outline-none focus:ring-1 focus:ring-main" />
                    {error && <p id="promo-error" className="mt-2 text-sm text-red-600">{error}</p>}
                </div>
                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-700 hover:underline">Cancel</button>
                    <button type="submit" disabled={saving || !code.trim()} className="rounded-md bg-main px-4 py-2 text-sm font-semibold text-white hover:bg-main-dark disabled:opacity-50">
                        {saving ? 'Redeeming…' : 'Redeem'}
                    </button>
                </div>
            </form>
        </div>
    );
}
RedeemPromoModal.propTypes = { onClose: PropTypes.func.isRequired };
