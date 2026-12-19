import React, { useEffect, useState } from 'react';
import { IndianRupee, History, Save } from 'lucide-react';
import { apiRequest, formatInr } from '../../api.js';

export default function PricingTab({ vegetables, onRefresh, requestConfirm, notify }) {
  const [drafts, setDrafts] = useState({});
  const [reasons, setReasons] = useState({});
  const [history, setHistory] = useState([]);

  async function loadHistory() {
    const res = await apiRequest('/api/admin/prices/history');
    setHistory(res.history || []);
  }

  useEffect(() => {
    const init = {};
    for (const v of vegetables) {
      init[v.id] = {
        price250g: String(v.price_250g),
        price500g: String(v.price_500g),
        price1kg: String(v.price_1kg)
      };
    }
    setDrafts(init);
    loadHistory().catch(() => {});
  }, [vegetables]);

  function handleSavePrice(veg) {
    const d = drafts[veg.id];
    if (!d) return;
    const prev = { '250g': veg.price_250g, '500g': veg.price_500g, '1kg': veg.price_1kg };
    const next = { '250g': Number(d.price250g), '500g': Number(d.price500g), '1kg': Number(d.price1kg) };

    requestConfirm({
      title: `Confirm Price Change: ${veg.name}`,
      message: 'Updated prices apply immediately to customer views, carts, and future orders. Existing confirmed orders remain unchanged.',
      previousValue: prev,
      updatedValue: next,
      confirmLabel: 'Update Prices',
      onConfirm: async () => {
        try {
          await apiRequest(`/api/admin/prices/${veg.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              price250g: next['250g'],
              price500g: next['500g'],
              price1kg: next['1kg'],
              reason: reasons[veg.id] || 'Market rate update'
            })
          });
          await Promise.all([onRefresh(), loadHistory()]);
          notify('success', `Prices updated for ${veg.name}`);
        } catch (err) {
          notify('error', err.message);
        }
      }
    });
  }

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <IndianRupee className="h-5 w-5 text-emerald-600" /> Dynamic Price Management (Decimal INR)
          </h2>
          <p className="text-xs text-slate-500">
            Update 250g, 500g, and 1kg prices independently. Dynamic combo prices recalculate automatically; past confirmed orders keep their historical prices.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2.5 pr-3">Vegetable</th>
                <th className="py-2.5 px-2">250g (₹)</th>
                <th className="py-2.5 px-2">500g (₹)</th>
                <th className="py-2.5 px-2">1kg (₹)</th>
                <th className="py-2.5 px-2">Note / Reason</th>
                <th className="py-2.5 pl-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {vegetables.map((v) => {
                const d = drafts[v.id] || { price250g: v.price_250g, price500g: v.price_500g, price1kg: v.price_1kg };
                const changed =
                  Number(d.price250g) !== v.price_250g ||
                  Number(d.price500g) !== v.price_500g ||
                  Number(d.price1kg) !== v.price_1kg;

                return (
                  <tr key={v.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900">{v.name}</div>
                      <div className="text-xs text-emerald-700 font-semibold">{v.tamil_name}</div>
                    </td>
                    {['price250g', 'price500g', 'price1kg'].map((field) => (
                      <td key={field} className="py-2.5 px-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={d[field]}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [v.id]: { ...d, [field]: e.target.value }
                            }))
                          }
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs font-bold"
                        />
                      </td>
                    ))}
                    <td className="py-2.5 px-2">
                      <input
                        type="text"
                        value={reasons[v.id] || ''}
                        onChange={(e) => setReasons((p) => ({ ...p, [v.id]: e.target.value }))}
                        placeholder="e.g. Morning mandi rate"
                        className="w-40 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <button
                        type="button"
                        disabled={!changed}
                        onClick={() => handleSavePrice(v)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                      >
                        <Save className="h-3.5 w-3.5" /> Save
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Price Change History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
        <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <History className="h-4 w-4 text-emerald-600" /> Price Change History
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3">Date & Time</th>
                <th className="py-2 px-3">Vegetable</th>
                <th className="py-2 px-3">Pack</th>
                <th className="py-2 px-3">Previous</th>
                <th className="py-2 px-3">New</th>
                <th className="py-2 px-3">Owner</th>
                <th className="py-2 pl-3">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400">No price changes recorded yet.</td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 pr-3 text-slate-500">{new Date(h.changed_at).toLocaleString()}</td>
                    <td className="py-2 px-3 font-bold text-slate-900">{h.vegetable_name}</td>
                    <td className="py-2 px-3 font-mono">{h.pack_size}</td>
                    <td className="py-2 px-3 font-mono text-slate-500">{formatInr(h.previous_price)}</td>
                    <td className="py-2 px-3 font-mono font-bold text-emerald-700">{formatInr(h.new_price)}</td>
                    <td className="py-2 px-3 font-semibold">{h.changed_by}</td>
                    <td className="py-2 pl-3 text-slate-600">{h.reason || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
