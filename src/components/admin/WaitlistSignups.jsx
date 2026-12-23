import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import adminApi from '../../api/adminApi.js';
import Spinner from '../common/Spinner.jsx';
import { csvCell } from '../../utils/promoCodes.js';

const formatDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export function filterEntries(entries, search) {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => [e.name, e.email, e.phone].some((field) => field && field.toLowerCase().includes(q)));
}

function downloadCsv(entries) {
    const header = ['Name', 'Email', 'Phone', 'Notify', 'First signed up', 'Last updated', 'Times submitted'];
    const rows = entries.map((e) => [e.name, e.email, e.phone, e.notify ? 'Yes' : 'No', e.createdAt || '', e.updatedAt || '', e.submissions]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `revue-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
}

// Admin tab: everyone who used "Join the list" on the landing page (saved on the server)
export default function WaitlistSignups() {
    const [entries, setEntries] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const result = await adminApi.listWaitlist();
            setEntries(result.entries || []);
        } catch (error) {
            toast.error(error.message || 'Could not load the sign-ups.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const shown = filterEntries(entries, search);
    const wantNews = entries.filter((e) => e.notify).length;

    return (
        <div className="bg-white rounded-lg shadow">
            <div className="p-4 border-b border-gray-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                    <h3 className="text-lg font-semibold text-gray-900">Join the List sign-ups</h3>
                    <p className="text-sm text-gray-500">{entries.length} people, {wantNews} want to be notified</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <input aria-label="Search sign-ups" className="rounded-md border border-gray-300 px-3 py-2 text-sm" placeholder="Search name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
                    <button type="button" onClick={() => downloadCsv(shown)} disabled={!shown.length} className="px-3 py-2 rounded-md bg-main text-ink text-sm font-semibold hover:bg-main-dark disabled:opacity-50">Download CSV</button>
                    <button type="button" onClick={load} className="px-3 py-2 rounded-md border border-gray-300 text-sm hover:bg-gray-50">Refresh</button>
                </div>
            </div>
            {loading ? (
                <div className="p-10 flex justify-center"><Spinner /></div>
            ) : shown.length === 0 ? (
                <p className="p-10 text-center text-sm text-gray-500">{entries.length ? 'No sign-ups match.' : 'No sign-ups yet.'}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200 text-sm">
                        <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                            <tr>
                                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Phone</th>
                                <th className="px-4 py-3">Notify</th><th className="px-4 py-3">Signed up</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {shown.map((e) => (
                                <tr key={e.id} className="hover:bg-gray-50">
                                    <td className="px-4 py-3 text-gray-900">{e.name}</td>
                                    <td className="px-4 py-3 text-gray-900"><a className="text-main-ink hover:underline" href={`mailto:${e.email}`}>{e.email}</a></td>
                                    <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{e.phone || '—'}</td>
                                    <td className="px-4 py-3 text-gray-700">{e.notify ? 'Yes' : 'No'}</td>
                                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap" title={e.submissions > 1 ? `Submitted ${e.submissions} times, last ${formatDate(e.updatedAt)}` : undefined}>
                                        {formatDate(e.createdAt)}{e.submissions > 1 && <span className="ml-1 text-xs text-gray-400">(×{e.submissions})</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
