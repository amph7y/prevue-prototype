import React, { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import adminApi from '../../api/adminApi.js';
import Spinner from '../common/Spinner.jsx';
import { codeLink, codeStatus, codesAsCsv, codesAsLines, filterCodes, redeemByDay } from '../../utils/promoCodes.js';

const DAY_PRESETS = [30, 60, 90];
const STATUS_STYLES = {
    Active: 'bg-green-100 text-green-800',
    Off: 'bg-gray-200 text-gray-700',
    Expired: 'bg-amber-100 text-amber-800',
    'Used up': 'bg-red-100 text-red-700',
};
const inputClass = 'mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
const formatDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

async function copyText(text, what) {
    try {
        await navigator.clipboard.writeText(text);
        toast.success(`${what} copied`);
    } catch {
        toast.error('Could not copy. Select the text and copy it by hand.');
    }
}

function downloadCsv(codes) {
    const blob = new Blob([codesAsCsv(codes)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `promo-codes-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
}

// ---------- Create ----------

function CreatePromoForm({ onCreated }) {
    const [type, setType] = useState('shared');
    const [code, setCode] = useState('');
    const [emails, setEmails] = useState('');
    const [days, setDays] = useState(60);
    const [maxUses, setMaxUses] = useState(300);
    const [redeemBy, setRedeemBy] = useState('');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);

    const emailCount = useMemo(() => new Set(emails.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)).size, [emails]);

    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
            const settings = { type, days: Number(days), redeemBy: redeemBy || null, note };
            if (type === 'shared') Object.assign(settings, { code: code.trim() || undefined, maxUses: Number(maxUses) });
            else settings.emails = emails;
            const result = await adminApi.createPromoCodes(settings);
            toast.success(result.codes.length === 1 ? `Code ${result.codes[0].code} created` : `${result.codes.length} codes created`);
            setCode('');
            setEmails('');
            onCreated(result.codes);
        } catch (error) {
            toast.error(error.message || 'Could not create the codes.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} className="bg-white rounded-lg shadow p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h3 className="text-lg font-semibold text-gray-900">Create promo codes</h3>
                <div className="inline-flex rounded-md border border-gray-300 overflow-hidden" role="group" aria-label="Code type">
                    {[['shared', 'Shared'], ['single', 'Single-use']].map(([value, label]) => (
                        <button key={value} type="button" onClick={() => setType(value)} aria-pressed={type === value}
                            className={`px-4 py-2 text-sm font-medium ${type === value ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                            {label}
                        </button>
                    ))}
                </div>
            </div>
            <p className="text-sm text-gray-600">
                {type === 'shared'
                    ? 'One code for many people, such as WEBSUMMIT27. Each account can use it once, up to the use cap.'
                    : 'One code per email. Each code works only for the account with that email, and only once.'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {type === 'shared' ? (
                    <>
                        <label className="block text-sm font-medium text-gray-700">
                            Code name <span className="font-normal text-gray-500">(leave blank to generate one)</span>
                            <input className={`${inputClass} uppercase`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="WEBSUMMIT27" maxLength={32} />
                        </label>
                        <label className="block text-sm font-medium text-gray-700">
                            Use cap
                            <input className={inputClass} type="number" min={1} max={10000} required value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
                        </label>
                    </>
                ) : (
                    <label className="block text-sm font-medium text-gray-700 md:col-span-2">
                        Emails <span className="font-normal text-gray-500">(one per line, up to 200; {emailCount} entered)</span>
                        <textarea className={`${inputClass} h-32 font-mono`} required value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={'sara@example.com\nomar@example.com'} />
                    </label>
                )}

                <div className="block text-sm font-medium text-gray-700">
                    Premium days
                    <div className="mt-1 flex gap-2">
                        {DAY_PRESETS.map((preset) => (
                            <button key={preset} type="button" onClick={() => setDays(preset)}
                                className={`px-3 py-2 rounded-md border text-sm ${Number(days) === preset ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                                {preset}
                            </button>
                        ))}
                        <input aria-label="Premium days" className="w-24 rounded-md border border-gray-300 px-3 py-2 text-sm" type="number" min={1} max={366} required value={days} onChange={(e) => setDays(e.target.value)} />
                    </div>
                </div>
                <label className="block text-sm font-medium text-gray-700">
                    Redeem by <span className="font-normal text-gray-500">(optional; works until the end of that day, Qatar time)</span>
                    <input className={inputClass} type="date" value={redeemBy} onChange={(e) => setRedeemBy(e.target.value)} />
                </label>
                <label className="block text-sm font-medium text-gray-700 md:col-span-2">
                    Note <span className="font-normal text-gray-500">(only admins see it)</span>
                    <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Web Summit booth, day 1" />
                </label>
            </div>

            <div className="flex justify-end">
                <button type="submit" disabled={saving} className="px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
                    {saving ? 'Creating…' : type === 'shared' ? 'Create code' : `Create ${emailCount || ''} code${emailCount === 1 ? '' : 's'}`}
                </button>
            </div>
        </form>
    );
}
CreatePromoForm.propTypes = { onCreated: PropTypes.func.isRequired };

// ---------- Just created ----------

function CreatedCodes({ codes, onClose }) {
    return (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <p className="text-sm font-semibold text-green-900">
                    {codes.length === 1 ? 'New code' : `${codes.length} new codes`}. Send them yourself: ReVue doesn&apos;t email them.
                </p>
                <div className="flex gap-2">
                    <button type="button" onClick={() => copyText(codesAsLines(codes), codes.length === 1 ? 'Code' : 'Codes')} className="px-3 py-1.5 rounded-md bg-white border border-green-300 text-sm text-green-900 hover:bg-green-100">Copy all</button>
                    <button type="button" onClick={() => downloadCsv(codes)} className="px-3 py-1.5 rounded-md bg-white border border-green-300 text-sm text-green-900 hover:bg-green-100">Download CSV</button>
                    <button type="button" onClick={onClose} className="px-3 py-1.5 text-sm text-green-900 hover:underline">Close</button>
                </div>
            </div>
            <pre className="max-h-48 overflow-auto rounded bg-white p-3 text-sm font-mono text-gray-800 border border-green-100">{codesAsLines(codes)}</pre>
        </div>
    );
}
CreatedCodes.propTypes = { codes: PropTypes.array.isRequired, onClose: PropTypes.func.isRequired };

// ---------- Edit cap and date ----------

function EditCode({ code, onSave, onCancel }) {
    const [maxUses, setMaxUses] = useState(code.maxUses);
    const [redeemBy, setRedeemBy] = useState(redeemByDay(code.redeemBy));
    const save = () => {
        const changes = { code: code.code };
        if (code.type === 'shared' && Number(maxUses) !== code.maxUses) changes.maxUses = Number(maxUses);
        if (redeemBy !== redeemByDay(code.redeemBy)) changes.redeemBy = redeemBy || null;
        if (Object.keys(changes).length === 1) return onCancel();
        return onSave(changes);
    };
    return (
        <div className="flex flex-wrap items-end gap-3 p-3 bg-blue-50 rounded-md">
            {code.type === 'shared' && (
                <label className="text-sm text-gray-700">Use cap
                    <input className={`${inputClass} w-28`} type="number" min={Math.max(1, code.uses)} max={10000} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
                </label>
            )}
            <label className="text-sm text-gray-700">Redeem by
                <input className={inputClass} type="date" value={redeemBy} onChange={(e) => setRedeemBy(e.target.value)} />
            </label>
            <button type="button" onClick={save} className="px-3 py-2 rounded-md bg-blue-600 text-white text-sm">Save</button>
            <button type="button" onClick={onCancel} className="px-3 py-2 text-sm text-gray-700 hover:underline">Cancel</button>
        </div>
    );
}
EditCode.propTypes = { code: PropTypes.object.isRequired, onSave: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired };

// ---------- Page ----------

export default function PromoCodes() {
    const [codes, setCodes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [created, setCreated] = useState(null);
    const [search, setSearch] = useState('');
    const [typeFilter, setTypeFilter] = useState('all');
    const [openCode, setOpenCode] = useState(null);
    const [editingCode, setEditingCode] = useState(null);
    const [busyCode, setBusyCode] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const result = await adminApi.listPromoCodes();
            setCodes(result.codes || []);
        } catch (error) {
            toast.error(error.message || 'Could not load the promo codes.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const update = async (changes) => {
        setBusyCode(changes.code);
        try {
            await adminApi.updatePromoCode(changes);
            setEditingCode(null);
            await load();
        } catch (error) {
            toast.error(error.message || 'Could not update the code.');
        } finally {
            setBusyCode(null);
        }
    };

    const shown = filterCodes(codes, search, typeFilter);
    const totalUses = codes.reduce((sum, c) => sum + c.uses, 0);

    return (
        <div className="space-y-6">
            <CreatePromoForm onCreated={(list) => { setCreated(list); load(); }} />
            {created && <CreatedCodes codes={created} onClose={() => setCreated(null)} />}

            <div className="bg-white rounded-lg shadow">
                <div className="p-4 border-b border-gray-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div>
                        <h3 className="text-lg font-semibold text-gray-900">Promo codes</h3>
                        <p className="text-sm text-gray-500">{codes.length} codes, {totalUses} redemptions</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <input aria-label="Search codes" className="rounded-md border border-gray-300 px-3 py-2 text-sm" placeholder="Search code, email or note" value={search} onChange={(e) => setSearch(e.target.value)} />
                        <select aria-label="Type" className="rounded-md border border-gray-300 px-3 py-2 text-sm" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                            <option value="all">All types</option>
                            <option value="shared">Shared</option>
                            <option value="single">Single-use</option>
                        </select>
                        <button type="button" onClick={() => downloadCsv(shown)} disabled={!shown.length} className="px-3 py-2 rounded-md border border-gray-300 text-sm hover:bg-gray-50 disabled:opacity-50">Download CSV</button>
                        <button type="button" onClick={load} className="px-3 py-2 rounded-md border border-gray-300 text-sm hover:bg-gray-50">Refresh</button>
                    </div>
                </div>

                {loading ? (
                    <div className="p-10 flex justify-center"><Spinner /></div>
                ) : shown.length === 0 ? (
                    <p className="p-10 text-center text-sm text-gray-500">{codes.length ? 'No codes match.' : 'No promo codes yet. Create one above.'}</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-gray-200 text-sm">
                            <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                                <tr>
                                    <th className="px-4 py-3">Code</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Days</th>
                                    <th className="px-4 py-3">Uses</th><th className="px-4 py-3">Redeem by</th><th className="px-4 py-3">Status</th>
                                    <th className="px-4 py-3">Note</th><th className="px-4 py-3">Created</th><th className="px-4 py-3 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200">
                                {shown.map((c) => {
                                    const status = codeStatus(c);
                                    const open = openCode === c.code;
                                    return (
                                        <React.Fragment key={c.code}>
                                            <tr className={`hover:bg-gray-50 ${open ? 'bg-gray-50' : ''}`}>
                                                <td className="px-4 py-3">
                                                    <button type="button" onClick={() => setOpenCode(open ? null : c.code)} aria-expanded={open} className="font-mono font-semibold text-gray-900 hover:text-blue-700">
                                                        {open ? '▾' : '▸'} {c.code}
                                                    </button>
                                                    {c.email && <div className="text-xs text-gray-500">{c.email}</div>}
                                                </td>
                                                <td className="px-4 py-3 text-gray-700">{c.type === 'single' ? 'Single-use' : 'Shared'}</td>
                                                <td className="px-4 py-3 text-gray-700">{c.days}</td>
                                                <td className="px-4 py-3 text-gray-700">{c.uses}/{c.maxUses}</td>
                                                <td className="px-4 py-3 text-gray-700">{c.redeemBy ? redeemByDay(c.redeemBy) : '—'}</td>
                                                <td className="px-4 py-3"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}>{status}</span></td>
                                                <td className="px-4 py-3 text-gray-600 max-w-[14rem] truncate" title={c.note}>{c.note || '—'}</td>
                                                <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{formatDate(c.createdAt)}</td>
                                                <td className="px-4 py-3">
                                                    <div className="flex justify-end gap-3 whitespace-nowrap text-blue-700">
                                                        <button type="button" onClick={() => copyText(c.code, 'Code')} className="hover:underline">Copy</button>
                                                        <button type="button" onClick={() => copyText(codeLink(c.code), 'Link')} className="hover:underline">Link</button>
                                                        <button type="button" onClick={() => setEditingCode(editingCode === c.code ? null : c.code)} className="hover:underline">Edit</button>
                                                        <button type="button" disabled={busyCode === c.code} onClick={() => update({ code: c.code, active: !c.active })} className={`hover:underline disabled:opacity-50 ${c.active ? 'text-red-600' : 'text-green-700'}`}>
                                                            {c.active ? 'Switch off' : 'Switch on'}
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                            {editingCode === c.code && (
                                                <tr><td colSpan={9} className="px-4 py-2"><EditCode code={c} onSave={update} onCancel={() => setEditingCode(null)} /></td></tr>
                                            )}
                                            {open && (
                                                <tr>
                                                    <td colSpan={9} className="px-8 py-3 bg-gray-50">
                                                        {c.redemptions.length === 0 ? (
                                                            <p className="text-sm text-gray-500">Nobody has redeemed this code yet.</p>
                                                        ) : (
                                                            <table className="text-sm">
                                                                <thead className="text-left text-xs uppercase text-gray-500">
                                                                    <tr><th className="pr-8 py-1">Email</th><th className="pr-8 py-1">Redeemed</th><th className="py-1">Premium until</th></tr>
                                                                </thead>
                                                                <tbody>
                                                                    {c.redemptions.map((r) => (
                                                                        <tr key={r.uid}><td className="pr-8 py-1">{r.email || r.uid}</td><td className="pr-8 py-1">{formatDate(r.redeemedAt)}</td><td className="py-1">{formatDate(r.promoUntil)}</td></tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        )}
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
