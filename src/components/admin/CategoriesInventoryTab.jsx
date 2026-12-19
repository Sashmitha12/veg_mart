import React, { useEffect, useState } from 'react';
import { FolderTree, ArrowUp, ArrowDown, Boxes, AlertCircle, RefreshCw } from 'lucide-react';
import { apiRequest, formatStock } from '../../api.js';

export default function CategoriesInventoryTab({ mode, categories, vegetables, onRefresh, requestConfirm, notify }) {
  // Category states
  const [catForm, setCatForm] = useState({ name: '', tamilName: '', description: '' });
  const [renameCat, setRenameCat] = useState(null);
  const [moveTargetCatId, setMoveTargetCatId] = useState(categories[0]?.id ? String(categories[0].id) : '');
  const [selectedVegIds, setSelectedVegIds] = useState([]);

  // Inventory states
  const [invData, setInvData] = useState(null);
  const [invFilter, setInvFilter] = useState('all'); // 'all' | 'low' | 'out'
  const [adjustAmounts, setAdjustAmounts] = useState({});
  const [adjustNotes, setAdjustNotes] = useState({});

  async function loadInventory() {
    const res = await apiRequest('/api/admin/inventory');
    setInvData(res);
  }

  useEffect(() => {
    if (mode === 'inventory') {
      loadInventory().catch(() => {});
    }
  }, [mode, vegetables]);

  async function handleCreateCategory(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify(catForm)
      });
      setCatForm({ name: '', tamilName: '', description: '' });
      await onRefresh();
      notify('success', `Category "${catForm.name}" created`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleMoveOrder(idx, dir) {
    const list = [...categories];
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    await apiRequest('/api/admin/categories/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ orderedIds: list.map((c) => c.id) })
    });
    await onRefresh();
    notify('success', 'Categories reordered');
  }

  function handleToggleCategory(cat) {
    requestConfirm({
      title: cat.is_active ? `Disable Category "${cat.name}"?` : `Enable Category "${cat.name}"?`,
      message: 'Disabling a category hides its products on the storefront until re-enabled.',
      previousValue: { active: Boolean(cat.is_active) },
      updatedValue: { active: !cat.is_active },
      onConfirm: async () => {
        await apiRequest(`/api/admin/categories/${cat.id}`, {
          method: 'PUT',
          body: JSON.stringify({ isActive: !cat.is_active })
        });
        await onRefresh();
        notify('success', `Category "${cat.name}" updated`);
      }
    });
  }

  async function handleRenameSubmit(e) {
    e.preventDefault();
    await apiRequest(`/api/admin/categories/${renameCat.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: renameCat.name,
        tamilName: renameCat.tamil_name,
        description: renameCat.description,
        isActive: Boolean(renameCat.is_active)
      })
    });
    setRenameCat(null);
    await onRefresh();
    notify('success', 'Category renamed');
  }

  async function handleMoveProducts() {
    if (selectedVegIds.length === 0 || !moveTargetCatId) return;
    await apiRequest(`/api/admin/categories/${moveTargetCatId}/move-products`, {
      method: 'POST',
      body: JSON.stringify({ vegetableIds: selectedVegIds })
    });
    setSelectedVegIds([]);
    await onRefresh();
    notify('success', 'Moved selected products to target category');
  }

  function handleAdjustStock(item, adjMode) {
    const rawGrams = Number(adjustAmounts[item.id] ?? 0);
    const note = adjustNotes[item.id] || '';
    const nextLabel =
      adjMode === 'RESTOCK'
        ? `${formatStock(item.stock_grams + rawGrams)} (+${formatStock(rawGrams)})`
        : adjMode === 'MARK_OUT_OF_STOCK'
          ? '0 g (Out of Stock)'
          : `${formatStock(rawGrams)} (Exact correction)`;

    requestConfirm({
      title: `Confirm Stock Update: ${item.name}`,
      message: `Mode: ${adjMode.replace(/_/g, ' ')}`,
      previousValue: { stock: formatStock(item.stock_grams), available: Boolean(item.is_available) },
      updatedValue: { stock: nextLabel, note: note || '—' },
      danger: adjMode === 'MARK_OUT_OF_STOCK',
      onConfirm: async () => {
        try {
          await apiRequest(`/api/admin/inventory/${item.id}/adjust`, {
            method: 'POST',
            body: JSON.stringify({ mode: adjMode, amountGrams: rawGrams, note })
          });
          await Promise.all([onRefresh(), loadInventory()]);
          notify('success', `Stock updated for ${item.name}`);
        } catch (err) {
          notify('error', err.message);
        }
      }
    });
  }

  async function handleToggleAutoDeduct() {
    const next = !invData?.autoDeductStock;
    await apiRequest('/api/admin/inventory/settings/auto-deduct', {
      method: 'PATCH',
      body: JSON.stringify({ enabled: next })
    });
    await loadInventory();
    notify('success', `Automatic stock deduction ${next ? 'enabled' : 'disabled'}`);
  }

  if (mode === 'categories') {
    return (
      <div className="space-y-8">
        <form onSubmit={handleCreateCategory} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <FolderTree className="h-5 w-5 text-emerald-600" /> Create New Vegetable Category
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input required placeholder="Category Name (e.g. Organic)" value={catForm.name} onChange={(e) => setCatForm((p) => ({ ...p, name: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input required placeholder="Tamil Name (e.g. இயற்கை காய்கறிகள்)" value={catForm.tamilName} onChange={(e) => setCatForm((p) => ({ ...p, tamilName: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input placeholder="Short description" value={catForm.description} onChange={(e) => setCatForm((p) => ({ ...p, description: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700">
            Create Category
          </button>
        </form>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h3 className="text-base font-extrabold text-slate-900">Manage & Reorder Categories</h3>
          <div className="divide-y divide-slate-100">
            {categories.map((cat, idx) => (
              <div key={cat.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900">
                    {cat.name} <span className="text-emerald-700 font-semibold">• {cat.tamil_name}</span>
                  </div>
                  <div className="text-xs text-slate-500">{cat.product_count} products • Order #{cat.sort_order}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => handleMoveOrder(idx, -1)} disabled={idx === 0} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                  <button onClick={() => handleMoveOrder(idx, 1)} disabled={idx === categories.length - 1} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                  <button onClick={() => setRenameCat({ ...cat })} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold hover:bg-slate-50">Rename</button>
                  <button
                    onClick={() => handleToggleCategory(cat)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold ${cat.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'}`}
                  >
                    {cat.is_active ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {renameCat && (
            <form onSubmit={handleRenameSubmit} className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex flex-wrap gap-3 items-center">
              <input required value={renameCat.name} onChange={(e) => setRenameCat((p) => ({ ...p, name: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input required value={renameCat.tamil_name} onChange={(e) => setRenameCat((p) => ({ ...p, tamil_name: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white">Save Rename</button>
              <button type="button" onClick={() => setRenameCat(null)} className="text-xs font-semibold text-slate-500">Cancel</button>
            </form>
          )}
        </div>

        {/* Move Products Between Categories */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h3 className="text-base font-extrabold text-slate-900">Move Products Between Categories</h3>
          <div className="flex flex-wrap items-center gap-3">
            <select value={moveTargetCatId} onChange={(e) => setMoveTargetCatId(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
              {categories.map((c) => (
                <option key={c.id} value={c.id}>Move selected to: {c.name}</option>
              ))}
            </select>
            <button onClick={handleMoveProducts} disabled={selectedVegIds.length === 0} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">
              Move {selectedVegIds.length} Selected
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pt-2">
            {vegetables.map((v) => {
              const checked = selectedVegIds.includes(v.id);
              return (
                <label key={v.id} className={`flex items-center gap-2 rounded-xl border p-2.5 text-xs cursor-pointer ${checked ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200'}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setSelectedVegIds((prev) => (e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)))
                    }
                  />
                  <span className="font-bold text-slate-900">{v.name}</span>
                  <span className="text-slate-500 ml-auto">{v.category_name}</span>
                </label>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Inventory Mode
  const items = invData?.items || [];
  const filteredItems = items.filter((i) => {
    if (invFilter === 'low') return i.stock_grams > 0 && i.stock_grams <= i.low_stock_threshold_grams;
    if (invFilter === 'out') return i.stock_grams <= 0 || !i.is_available;
    return true;
  });

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Boxes className="h-5 w-5 text-emerald-600" /> Stock & Inventory Control
            </h2>
            <p className="text-xs text-slate-500">All confirmed orders use serialized DB transactions to prevent overselling.</p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold cursor-pointer">
            <input type="checkbox" checked={Boolean(invData?.autoDeductStock)} onChange={handleToggleAutoDeduct} />
            Auto-Deduct Stock on Confirmed Orders
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            ['all', `All Products (${items.length})`],
            ['low', `Low Stock (${invData?.lowStockItems?.length || 0})`],
            ['out', `Out of Stock / Hidden (${invData?.outOfStockItems?.length || 0})`]
          ].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setInvFilter(k)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
                invFilter === k ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3">Vegetable</th>
                <th className="py-2 px-2">Current Stock</th>
                <th className="py-2 px-2">Amount (grams)</th>
                <th className="py-2 px-2">Note</th>
                <th className="py-2 pl-2 text-right">Stock Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map((it) => (
                <tr key={it.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-bold text-slate-900">{it.name}</div>
                    <div className="text-[11px] text-emerald-700">{it.tamil_name}</div>
                  </td>
                  <td className="py-2.5 px-2">
                    <span className={`font-bold ${it.stock_grams <= it.low_stock_threshold_grams ? 'text-amber-700' : 'text-emerald-800'}`}>
                      {formatStock(it.stock_grams)}
                    </span>
                    {!it.is_available && <span className="ml-1.5 text-[10px] font-bold text-rose-600">(Disabled)</span>}
                  </td>
                  <td className="py-2.5 px-2">
                    <input
                      type="number"
                      min="0"
                      step="250"
                      placeholder="e.g. 5000"
                      value={adjustAmounts[it.id] ?? ''}
                      onChange={(e) => setAdjustAmounts((p) => ({ ...p, [it.id]: e.target.value }))}
                      className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                    />
                  </td>
                  <td className="py-2.5 px-2">
                    <input
                      type="text"
                      placeholder="Reason / batch"
                      value={adjustNotes[it.id] ?? ''}
                      onChange={(e) => setAdjustNotes((p) => ({ ...p, [it.id]: e.target.value }))}
                      className="w-36 rounded-lg border border-slate-200 px-2.5 py-1.5"
                    />
                  </td>
                  <td className="py-2.5 pl-2 text-right">
                    <div className="inline-flex gap-1.5">
                      <button onClick={() => handleAdjustStock(it, 'RESTOCK')} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 font-bold text-white hover:bg-emerald-700">
                        + Add Stock
                      </button>
                      <button onClick={() => handleAdjustStock(it, 'CORRECTION')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-700 hover:bg-slate-50">
                        Set Exact
                      </button>
                      <button onClick={() => handleAdjustStock(it, 'MARK_OUT_OF_STOCK')} className="rounded-lg border border-rose-200 px-2.5 py-1.5 font-bold text-rose-600 hover:bg-rose-50">
                        Out of Stock
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Movement History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
        <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-emerald-600" /> Inventory Movement History
        </h3>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 px-2">Vegetable</th>
                <th className="py-2 px-2">Type</th>
                <th className="py-2 px-2">Change</th>
                <th className="py-2 px-2">Before → After</th>
                <th className="py-2 px-2">By</th>
                <th className="py-2 pl-2">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(invData?.movements || []).map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-3 text-slate-500">{new Date(m.created_at).toLocaleString()}</td>
                  <td className="py-2 px-2 font-bold">{m.vegetable_name}</td>
                  <td className="py-2 px-2 font-mono text-[11px]">{m.movement_type}</td>
                  <td className={`py-2 px-2 font-mono font-bold ${m.delta_grams >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {m.delta_grams >= 0 ? `+${m.delta_grams}g` : `${m.delta_grams}g`}
                  </td>
                  <td className="py-2 px-2 font-mono">{formatStock(m.previous_stock_grams)} → {formatStock(m.new_stock_grams)}</td>
                  <td className="py-2 px-2">{m.performed_by}</td>
                  <td className="py-2 pl-2 text-slate-500">{m.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
