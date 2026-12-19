import React, { useEffect, useState } from 'react';
import { Package, Calendar, Tag, Plus, Trash2, Upload } from 'lucide-react';
import { apiRequest, formatInr } from '../../api.js';

export default function CombosOffersTab({ mode, vegetables, onRefresh, requestConfirm, notify }) {
  const [combos, setCombos] = useState([]);
  const [schedule, setSchedule] = useState([]);
  const [offers, setOffers] = useState([]);

  const [comboForm, setComboForm] = useState({
    name: '',
    tamilName: '',
    description: '',
    imageUrl: '',
    imageStorageKey: null,
    pricingRule: 'SUM_DISCOUNT',
    ruleValue: '10',
    fixedPrice: '0',
    isSeasonal: false,
    seasonTag: '',
    items: [{ vegetableId: vegetables[0]?.id || '', packSize: '500g', quantity: 1 }]
  });

  const [offerForm, setOfferForm] = useState({
    title: '',
    tamilTitle: '',
    description: '',
    offerType: 'PERCENTAGE',
    discountValue: '10',
    minOrderAmount: '100',
    maxDiscountAmount: '50',
    couponCode: '',
    targetComboId: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  });

  async function loadData() {
    const [cRes, sRes, oRes] = await Promise.all([
      apiRequest('/api/admin/combos'),
      apiRequest('/api/admin/weekly-schedule'),
      apiRequest('/api/admin/offers')
    ]);
    setCombos(cRes.combos || []);
    setSchedule(sRes.schedule || []);
    setOffers(oRes.offers || []);
  }

  useEffect(() => {
    loadData().catch(() => {});
  }, [vegetables]);

  async function handleComboImage(file) {
    if (!file) return;
    const fd = new FormData();
    fd.append('image', file);
    fd.append('folder', 'combos');
    try {
      const { image } = await apiRequest('/api/admin/images/upload', { method: 'POST', body: fd });
      setComboForm((p) => ({ ...p, imageUrl: image.url, imageStorageKey: image.storageKey }));
      notify('success', 'Combo image uploaded');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleCreateCombo(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/combos', {
        method: 'POST',
        body: JSON.stringify({
          ...comboForm,
          ruleValue: Number(comboForm.ruleValue),
          fixedPrice: Number(comboForm.fixedPrice)
        })
      });
      setComboForm({
        name: '',
        tamilName: '',
        description: '',
        imageUrl: '',
        imageStorageKey: null,
        pricingRule: 'SUM_DISCOUNT',
        ruleValue: '10',
        fixedPrice: '0',
        isSeasonal: false,
        seasonTag: '',
        items: [{ vegetableId: vegetables[0]?.id || '', packSize: '500g', quantity: 1 }]
      });
      await Promise.all([loadData(), onRefresh()]);
      notify('success', 'Combo pack created with dynamic pricing');
    } catch (err) {
      notify('error', err.message);
    }
  }

  function handleDeleteCombo(combo) {
    requestConfirm({
      title: `Remove Combo "${combo.name}"?`,
      message: 'Historical orders containing this combo will preserve their exact item & price snapshots.',
      previousValue: { name: combo.name, price: combo.price },
      updatedValue: 'REMOVED',
      danger: true,
      onConfirm: async () => {
        await apiRequest(`/api/admin/combos/${combo.id}`, { method: 'DELETE' });
        await Promise.all([loadData(), onRefresh()]);
        notify('success', 'Combo removed');
      }
    });
  }

  async function handleSaveSchedule() {
    await apiRequest('/api/admin/weekly-schedule', {
      method: 'PUT',
      body: JSON.stringify({
        schedule: schedule.map((d) => ({
          dayOfWeek: d.day_of_week,
          comboId: d.combo_id || null,
          customNotes: d.custom_notes,
          isActive: Boolean(d.is_active)
        }))
      })
    });
    await Promise.all([loadData(), onRefresh()]);
    notify('success', '6-Day Weekly Schedule saved');
  }

  async function handleCreateOffer(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/offers', {
        method: 'POST',
        body: JSON.stringify({
          ...offerForm,
          discountValue: Number(offerForm.discountValue),
          minOrderAmount: Number(offerForm.minOrderAmount || 0),
          maxDiscountAmount: offerForm.maxDiscountAmount ? Number(offerForm.maxDiscountAmount) : null,
          targetComboId: offerForm.targetComboId ? Number(offerForm.targetComboId) : null
        })
      });
      setOfferForm((p) => ({ ...p, title: '', tamilTitle: '', description: '', couponCode: '' }));
      await Promise.all([loadData(), onRefresh()]);
      notify('success', 'Offer created');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleToggleOffer(offer) {
    await apiRequest(`/api/admin/offers/${offer.id}/toggle`, { method: 'PATCH' });
    await Promise.all([loadData(), onRefresh()]);
    notify('success', `Offer "${offer.title}" ${offer.is_active ? 'deactivated' : 'activated'}`);
  }

  if (mode === 'combos') {
    return (
      <div className="space-y-8">
        <form onSubmit={handleCreateCombo} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Package className="h-5 w-5 text-emerald-600" /> Create Combo / Seasonal Pack
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input required placeholder="Combo Name" value={comboForm.name} onChange={(e) => setComboForm((p) => ({ ...p, name: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input required placeholder="Tamil Name (தமிழ் பெயர்)" value={comboForm.tamilName} onChange={(e) => setComboForm((p) => ({ ...p, tamilName: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <select value={comboForm.pricingRule} onChange={(e) => setComboForm((p) => ({ ...p, pricingRule: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
              <option value="SUM_DISCOUNT">Auto Price: Ingredient Sum - % Discount</option>
              <option value="SUM_MARKUP">Auto Price: Ingredient Sum + % Markup</option>
              <option value="FIXED">Fixed Manual Price (₹)</option>
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input placeholder="Description" value={comboForm.description} onChange={(e) => setComboForm((p) => ({ ...p, description: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2" />
            {comboForm.pricingRule === 'FIXED' ? (
              <input type="number" step="0.01" placeholder="Fixed Price (₹)" value={comboForm.fixedPrice} onChange={(e) => setComboForm((p) => ({ ...p, fixedPrice: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            ) : (
              <input type="number" step="0.5" placeholder="Discount / Markup %" value={comboForm.ruleValue} onChange={(e) => setComboForm((p) => ({ ...p, ruleValue: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-bold">
              <input type="checkbox" checked={comboForm.isSeasonal} onChange={(e) => setComboForm((p) => ({ ...p, isSeasonal: e.target.checked }))} />
              Seasonal Combo
            </label>
            {comboForm.isSeasonal && (
              <input placeholder="Season tag (e.g. Pongal Special)" value={comboForm.seasonTag} onChange={(e) => setComboForm((p) => ({ ...p, seasonTag: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs" />
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold">
              <Upload className="h-3.5 w-3.5 text-emerald-600" /> Upload Combo Photo
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => handleComboImage(e.target.files?.[0])} />
            </label>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Combo Ingredients (recalculates price automatically when vegetable prices change)</div>
            {comboForm.items.map((it, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <select
                  value={it.vegetableId}
                  onChange={(e) => {
                    const next = [...comboForm.items];
                    next[idx] = { ...it, vegetableId: e.target.value };
                    setComboForm((p) => ({ ...p, items: next }));
                  }}
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  {vegetables.map((v) => (
                    <option key={v.id} value={v.id}>{v.name} ({v.tamil_name})</option>
                  ))}
                </select>
                <select
                  value={it.packSize}
                  onChange={(e) => {
                    const next = [...comboForm.items];
                    next[idx] = { ...it, packSize: e.target.value };
                    setComboForm((p) => ({ ...p, items: next }));
                  }}
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="250g">250g</option>
                  <option value="500g">500g</option>
                  <option value="1kg">1kg</option>
                </select>
                <input
                  type="number"
                  min="1"
                  value={it.quantity}
                  onChange={(e) => {
                    const next = [...comboForm.items];
                    next[idx] = { ...it, quantity: Number(e.target.value) };
                    setComboForm((p) => ({ ...p, items: next }));
                  }}
                  className="w-20 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
            <button
              type="button"
              onClick={() => setComboForm((p) => ({ ...p, items: [...p.items, { vegetableId: vegetables[0]?.id || '', packSize: '250g', quantity: 1 }] }))}
              className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" /> Add Another Ingredient
            </button>
          </div>

          <button type="submit" className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700">
            Save Combo Pack
          </button>
        </form>

        {/* Existing Combos */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {combos.map((c) => (
            <div key={c.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <h4 className="font-extrabold text-slate-900 text-sm">{c.name}</h4>
                  <p className="text-xs font-semibold text-emerald-700">{c.tamil_name}</p>
                </div>
                <span className="font-extrabold text-emerald-700">{formatInr(c.price)}</span>
              </div>
              <div className="text-[11px] text-slate-500">Rule: {c.pricing_rule} ({c.rule_value}%)</div>
              <div className="flex flex-wrap gap-1">
                {c.items.map((it) => (
                  <span key={it.id} className="rounded bg-slate-100 px-2 py-0.5 text-[11px]">{it.vegetable_name} {it.pack_size}×{it.quantity}</span>
                ))}
              </div>
              <div className="pt-2 flex justify-end">
                <button onClick={() => handleDeleteCombo(c)} className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 hover:underline">
                  <Trash2 className="h-3.5 w-3.5" /> Discontinue
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Six-Day Weekly Schedule */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-emerald-600" /> Six-Day Weekly Pack Schedule (Mon – Sat)
            </h3>
            <button onClick={handleSaveSchedule} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700">
              Save Weekly Schedule
            </button>
          </div>
          <div className="space-y-2.5">
            {schedule.map((d, idx) => (
              <div key={d.day_of_week} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center rounded-xl border border-slate-200 p-3">
                <div className="font-bold text-sm">{d.day_name} • <span className="text-emerald-700">{d.day_tamil_name}</span></div>
                <select
                  value={d.combo_id || ''}
                  onChange={(e) => {
                    const next = [...schedule];
                    next[idx] = { ...d, combo_id: e.target.value ? Number(e.target.value) : null };
                    setSchedule(next);
                  }}
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">No Combo Assigned</option>
                  {combos.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({formatInr(c.price)})</option>
                  ))}
                </select>
                <input
                  value={d.custom_notes}
                  onChange={(e) => {
                    const next = [...schedule];
                    next[idx] = { ...d, custom_notes: e.target.value };
                    setSchedule(next);
                  }}
                  placeholder="Schedule note..."
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
                <label className="inline-flex items-center gap-2 text-xs font-bold justify-end">
                  <input
                    type="checkbox"
                    checked={Boolean(d.is_active)}
                    onChange={(e) => {
                      const next = [...schedule];
                      next[idx] = { ...d, is_active: e.target.checked ? 1 : 0 };
                      setSchedule(next);
                    }}
                  />
                  Active
                </label>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Offers Mode
  return (
    <div className="space-y-8">
      <form onSubmit={handleCreateOffer} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
          <Tag className="h-5 w-5 text-emerald-600" /> Create Offer or Coupon Code
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <input required placeholder="Offer Title" value={offerForm.title} onChange={(e) => setOfferForm((p) => ({ ...p, title: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Tamil Title (optional)" value={offerForm.tamilTitle} onChange={(e) => setOfferForm((p) => ({ ...p, tamilTitle: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Coupon Code (e.g. PONGAL20)" value={offerForm.couponCode} onChange={(e) => setOfferForm((p) => ({ ...p, couponCode: e.target.value.toUpperCase() }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase font-mono" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <select value={offerForm.offerType} onChange={(e) => setOfferForm((p) => ({ ...p, offerType: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
            <option value="PERCENTAGE">Percentage (%)</option>
            <option value="FIXED">Fixed Amount (₹)</option>
            <option value="COMBO_SPECIAL">Combo Special (₹)</option>
          </select>
          <input required type="number" step="0.01" placeholder="Discount Value" value={offerForm.discountValue} onChange={(e) => setOfferForm((p) => ({ ...p, discountValue: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input type="number" step="0.01" placeholder="Min Order (₹)" value={offerForm.minOrderAmount} onChange={(e) => setOfferForm((p) => ({ ...p, minOrderAmount: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input required type="date" value={offerForm.startDate} onChange={(e) => setOfferForm((p) => ({ ...p, startDate: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input required type="date" value={offerForm.endDate} onChange={(e) => setOfferForm((p) => ({ ...p, endDate: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700">
          Save Offer
        </button>
      </form>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
        <h3 className="text-base font-extrabold text-slate-900">All Configured Offers & Coupons</h3>
        <div className="divide-y divide-slate-100">
          {offers.map((o) => (
            <div key={o.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-slate-900 text-sm">
                  {o.title} {o.coupon_code && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 font-mono text-xs text-amber-900">{o.coupon_code}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  {o.offer_type} • Value: {o.offer_type === 'PERCENTAGE' ? `${o.discount_value}%` : formatInr(o.discount_value)} • Valid {o.start_date} to {o.end_date}
                </div>
              </div>
              <button
                onClick={() => handleToggleOffer(o)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold ${o.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}
              >
                {o.is_active ? 'Active' : 'Paused'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
