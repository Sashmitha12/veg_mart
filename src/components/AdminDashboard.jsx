import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard, Sprout, IndianRupee, FolderTree, Boxes,
  Package, Tag, ClipboardList, ScrollText, Shield, LogOut, Store
} from 'lucide-react';
import { apiRequest, formatInr, formatStock } from '../api.js';
import ConfirmModal from './ConfirmModal.jsx';
import ProductsTab from './admin/ProductsTab.jsx';
import PricingTab from './admin/PricingTab.jsx';
import CategoriesInventoryTab from './admin/CategoriesInventoryTab.jsx';
import CombosOffersTab from './admin/CombosOffersTab.jsx';
import OrdersSecurityTab from './admin/OrdersSecurityTab.jsx';

const TABS = [
  ['overview', 'Overview', LayoutDashboard],
  ['products', 'Vegetables', Sprout],
  ['pricing', 'Price Mgmt', IndianRupee],
  ['categories', 'Categories', FolderTree],
  ['inventory', 'Inventory', Boxes],
  ['combos', 'Combos & 6-Day', Package],
  ['offers', 'Offers', Tag],
  ['orders', 'Orders', ClipboardList],
  ['audit', 'Audit Logs', ScrollText],
  ['security', 'Owner Security', Shield]
];

export default function AdminDashboard({ owner, onLogout, onNavigateStore }) {
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [vegetables, setVegetables] = useState([]);
  const [categories, setCategories] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [banner, setBanner] = useState(null);
  const [shopForm, setShopForm] = useState({ storeName: '', storeTamilName: '', storeWhatsapp: '' });

  async function refreshCore() {
    const [ov, vegRes, catRes] = await Promise.all([
      apiRequest('/api/admin/overview'),
      apiRequest('/api/admin/vegetables'),
      apiRequest('/api/admin/categories')
    ]);
    setOverview(ov);
    setShopForm({
      storeName: ov.settings?.store_name || 'Namma Fresh Veg Mart',
      storeTamilName: ov.settings?.store_tamil_name || 'நம்ம ஃபிரெஷ் காய்கறி கடை',
      storeWhatsapp: ov.settings?.store_whatsapp || ''
    });
    setVegetables(vegRes.vegetables || []);
    setCategories(catRes.categories || []);
  }

  async function handleSaveShopName(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(shopForm)
      });
      await refreshCore();
      notify('success', 'Shop name updated in English & தமிழ் — now live on storefront!');
    } catch (err) {
      notify('error', err.message);
    }
  }

  useEffect(() => {
    refreshCore().catch((err) => notify('error', err.message));
  }, []);

  function notify(type, text) {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 4500);
  }

  function requestConfirm(cfg) {
    setConfirmState(cfg);
  }

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-slate-900 text-white">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-extrabold">Owner Admin Control Center</h1>
            <p className="text-xs text-emerald-300">Signed in as {owner.displayName} (@{owner.username})</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onNavigateStore}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-bold hover:bg-white/20"
            >
              <Store className="h-4 w-4" /> View Live Storefront
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold hover:bg-rose-700"
            >
              <LogOut className="h-4 w-4" /> Sign Out
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <div className="mx-auto max-w-7xl px-4 pb-2 flex gap-1.5 overflow-x-auto">
          {TABS.map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                tab === key ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">
        {banner && (
          <div
            className={`rounded-xl px-4 py-3 text-sm font-semibold border shadow-xs ${
              banner.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {banner.text}
          </div>
        )}

        {tab === 'overview' && overview && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                ['Total Vegetables', overview.stats.totalVegetables, 'bg-white'],
                ['Active on Store', overview.stats.activeVegetables, 'bg-emerald-50'],
                ['Low Stock Alerts', overview.stats.lowStockCount, 'bg-amber-50'],
                ['Out of Stock / Hidden', overview.stats.outOfStockCount, 'bg-rose-50'],
                ['Categories', overview.stats.totalCategories, 'bg-white'],
                ['Active Combos', overview.stats.activeCombos, 'bg-white'],
                ['Active Offers', overview.stats.activeOffers, 'bg-white'],
                ['Orders & Revenue', `${overview.stats.totalOrders} (${formatInr(overview.stats.totalRevenue)})`, 'bg-emerald-50']
              ].map(([label, val, bg]) => (
                <div key={label} className={`rounded-2xl border border-slate-200 p-4 shadow-xs ${bg}`}>
                  <div className="text-xs font-bold text-slate-500 uppercase">{label}</div>
                  <div className="mt-1 text-xl font-extrabold text-slate-900">{val}</div>
                </div>
              ))}
            </div>

            <form onSubmit={handleSaveShopName} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Shop Name & WhatsApp Number (English & தமிழ்)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center">
                <input
                  required
                  value={shopForm.storeName}
                  onChange={(e) => setShopForm((p) => ({ ...p, storeName: e.target.value }))}
                  placeholder="Shop Name (English)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  required
                  value={shopForm.storeTamilName}
                  onChange={(e) => setShopForm((p) => ({ ...p, storeTamilName: e.target.value }))}
                  placeholder="கடை பெயர் (தமிழ்)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  value={shopForm.storeWhatsapp}
                  onChange={(e) => setShopForm((p) => ({ ...p, storeWhatsapp: e.target.value }))}
                  placeholder="WhatsApp (e.g. 919876543210)"
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700">
                  Save Shop Info
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">Low-Stock & Out-of-Stock Watchlist</h3>
                {overview.lowStockItems.length === 0 ? (
                  <p className="text-xs text-slate-500">All vegetables have healthy stock levels.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {overview.lowStockItems.map((it) => (
                      <div key={it.id} className="py-2 flex justify-between">
                        <span className="font-bold">{it.name} ({it.tamil_name})</span>
                        <span className="font-mono font-bold text-amber-700">{formatStock(it.stock_grams)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">Recent Admin Audit Activity</h3>
                <div className="divide-y divide-slate-100 text-xs">
                  {overview.recentAudits.map((a) => (
                    <div key={a.id} className="py-2 flex justify-between gap-2">
                      <span className="font-mono font-bold text-slate-800">{a.action}</span>
                      <span className="text-slate-500">{new Date(a.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'products' && (
          <ProductsTab
            vegetables={vegetables}
            categories={categories}
            onRefresh={refreshCore}
            requestConfirm={requestConfirm}
            notify={notify}
          />
        )}

        {tab === 'pricing' && (
          <PricingTab
            vegetables={vegetables}
            onRefresh={refreshCore}
            requestConfirm={requestConfirm}
            notify={notify}
          />
        )}

        {(tab === 'categories' || tab === 'inventory') && (
          <CategoriesInventoryTab
            mode={tab}
            categories={categories}
            vegetables={vegetables}
            onRefresh={refreshCore}
            requestConfirm={requestConfirm}
            notify={notify}
          />
        )}

        {(tab === 'combos' || tab === 'offers') && (
          <CombosOffersTab
            mode={tab}
            vegetables={vegetables}
            onRefresh={refreshCore}
            requestConfirm={requestConfirm}
            notify={notify}
          />
        )}

        {(tab === 'orders' || tab === 'audit' || tab === 'security') && (
          <OrdersSecurityTab mode={tab} notify={notify} />
        )}
      </main>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title}
        message={confirmState?.message}
        previousValue={confirmState?.previousValue}
        updatedValue={confirmState?.updatedValue}
        danger={confirmState?.danger}
        confirmLabel={confirmState?.confirmLabel}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          const fn = confirmState?.onConfirm;
          setConfirmState(null);
          if (fn) await fn();
        }}
      />
    </div>
  );
}
