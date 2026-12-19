import React, { useState } from 'react';
import { Plus, Upload, Trash2, Edit3, Eye, EyeOff, Image as ImageIcon } from 'lucide-react';
import { apiRequest, formatInr, formatStock } from '../../api.js';

const EMPTY_FORM = {
  name: '',
  tamilName: '',
  categoryId: '',
  description: '',
  imageUrl: '',
  imageStorageKey: null,
  price250g: '',
  price500g: '',
  price1kg: '',
  stockGrams: '10000',
  lowStockThresholdGrams: '2000',
  cuttingStyle: 'Whole, Chopped, Diced',
  isAvailable: true,
  storageInstructions: 'Keep refrigerated in a breathable produce bag.'
};

export default function ProductsTab({ vegetables, categories, onRefresh, requestConfirm, notify }) {
  const [form, setForm] = useState({
    ...EMPTY_FORM,
    categoryId: categories[0]?.id ? String(categories[0].id) : ''
  });
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');

  async function handleImageFile(file, isEdit = false) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      notify('error', 'Only JPEG, PNG, or WEBP images are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notify('error', 'Image must be 5 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      fd.append('folder', 'products');
      const { image } = await apiRequest('/api/admin/images/upload', {
        method: 'POST',
        body: fd
      });
      if (isEdit) {
        setEditing((p) => ({ ...p, imageUrl: image.url, imageStorageKey: image.storageKey }));
      } else {
        setForm((p) => ({ ...p, imageUrl: image.url, imageStorageKey: image.storageKey }));
      }
      notify('success', 'Product image uploaded & validated');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateProduct(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/vegetables', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          categoryId: Number(form.categoryId || categories[0]?.id)
        })
      });
      setForm({ ...EMPTY_FORM, categoryId: categories[0]?.id ? String(categories[0].id) : '' });
      await onRefresh();
      notify('success', `Saved "${form.name}" to database — now live on storefront!`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  function handleSaveEdit(e) {
    e.preventDefault();
    const target = editing;
    requestConfirm({
      title: 'Confirm Vegetable Update',
      message: `Save changes to "${target.name}" in the live database?`,
      previousValue: { name: target.origName, categoryId: target.origCategoryId, available: target.origAvailable },
      updatedValue: { name: target.name, categoryId: Number(target.categoryId), available: target.isAvailable },
      onConfirm: async () => {
        try {
          await apiRequest(`/api/admin/vegetables/${target.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: target.name,
              tamilName: target.tamilName,
              categoryId: Number(target.categoryId),
              description: target.description,
              imageUrl: target.imageUrl,
              imageStorageKey: target.imageStorageKey,
              cuttingStyle: target.cuttingStyle,
              storageInstructions: target.storageInstructions,
              isAvailable: target.isAvailable,
              stockGrams: Number(target.stockGrams)
            })
          });
          setEditing(null);
          await onRefresh();
          notify('success', `Updated "${target.name}"`);
        } catch (err) {
          notify('error', err.message);
        }
      }
    });
  }

  function handleToggleAvailability(veg) {
    requestConfirm({
      title: veg.is_available ? 'Disable Product?' : 'Enable Product?',
      message: veg.is_available
        ? `Hide "${veg.name}" from the customer storefront?`
        : `Make "${veg.name}" visible in the customer storefront?`,
      previousValue: { available: Boolean(veg.is_available) },
      updatedValue: { available: !veg.is_available },
      onConfirm: async () => {
        await apiRequest(`/api/admin/vegetables/${veg.id}/availability`, {
          method: 'PATCH',
          body: JSON.stringify({ isAvailable: !veg.is_available })
        });
        await onRefresh();
        notify('success', `${veg.name} is now ${!veg.is_available ? 'enabled' : 'disabled'}`);
      }
    });
  }

  function handleDelete(veg) {
    requestConfirm({
      title: 'Delete Vegetable Permanently?',
      message: `Deleting "${veg.name}" removes it from the catalogue and recalculates any linked combos.`,
      previousValue: { id: veg.id, name: veg.name, stock: formatStock(veg.stock_grams) },
      updatedValue: 'DELETED',
      danger: true,
      confirmLabel: 'Delete Product',
      onConfirm: async () => {
        await apiRequest(`/api/admin/vegetables/${veg.id}`, { method: 'DELETE' });
        await onRefresh();
        notify('success', `Deleted "${veg.name}"`);
      }
    });
  }

  const filtered = vegetables.filter((v) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return v.name.toLowerCase().includes(q) || v.tamil_name.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-8">
      {/* 1. Add New Vegetable Form */}
      <form onSubmit={handleCreateProduct} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Plus className="h-5 w-5 text-emerald-600" /> Add New Vegetable
            </h2>
            <p className="text-xs text-slate-500">Saved items immediately appear in the customer storefront under their category.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Vegetable Name *</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Ridge Gourd"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Tamil Name (தமிழ் பெயர்) *</label>
            <input
              required
              value={form.tamilName}
              onChange={(e) => setForm((p) => ({ ...p, tamilName: e.target.value }))}
              placeholder="e.g. பீர்க்கங்காய்"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Product Category *</label>
            <select
              required
              value={form.categoryId || categories[0]?.id || ''}
              onChange={(e) => setForm((p) => ({ ...p, categoryId: e.target.value }))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.tamil_name})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Product Description *</label>
            <textarea
              required
              rows={2}
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Fresh tender farm harvest description..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Storage Instructions</label>
            <textarea
              rows={2}
              value={form.storageInstructions}
              onChange={(e) => setForm((p) => ({ ...p, storageInstructions: e.target.value }))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Price 250g (₹) *</label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              value={form.price250g}
              onChange={(e) => setForm((p) => ({ ...p, price250g: e.target.value }))}
              placeholder="15.00"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Price 500g (₹) *</label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              value={form.price500g}
              onChange={(e) => setForm((p) => ({ ...p, price500g: e.target.value }))}
              placeholder="28.00"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Price 1kg (₹) *</label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              value={form.price1kg}
              onChange={(e) => setForm((p) => ({ ...p, price1kg: e.target.value }))}
              placeholder="54.00"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Available Stock (grams) *</label>
            <input
              required
              type="number"
              min="0"
              step="250"
              value={form.stockGrams}
              onChange={(e) => setForm((p) => ({ ...p, stockGrams: e.target.value }))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Availability Status</label>
            <select
              value={form.isAvailable ? '1' : '0'}
              onChange={(e) => setForm((p) => ({ ...p, isAvailable: e.target.value === '1' }))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="1">Available (Active)</option>
              <option value="0">Disabled (Hidden)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Cutting Style Options (comma-separated)</label>
            <input
              value={form.cuttingStyle}
              onChange={(e) => setForm((p) => ({ ...p, cuttingStyle: e.target.value }))}
              placeholder="Whole, Peeled & Diced, Sliced"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Product Image Upload (Preview & Validation)</label>
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">
                <Upload className="h-4 w-4 text-emerald-600" />
                {uploading ? 'Uploading...' : 'Upload Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleImageFile(e.target.files?.[0], false)}
                />
              </label>
              {form.imageUrl && (
                <div className="flex items-center gap-2">
                  <img src={form.imageUrl} alt="Preview" className="h-10 w-10 rounded-lg object-cover border border-slate-200" />
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, imageUrl: '', imageStorageKey: null }))}
                    className="text-xs font-semibold text-rose-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700"
          >
            Save Product
          </button>
        </div>
      </form>

      {/* 2. Existing Vegetables Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-slate-900">All Vegetables ({filtered.length})</h3>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by English or Tamil name..."
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm w-full sm:w-64"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-xs uppercase">
                <th className="py-2.5 pr-3">Product</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">250g / 500g / 1kg</th>
                <th className="py-2.5 px-3">Stock</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((veg) => (
                <tr key={veg.id} className="hover:bg-slate-50/80">
                  <td className="py-3 pr-3">
                    <div className="flex items-center gap-3">
                      <img src={veg.image_url} alt={veg.name} className="h-10 w-10 rounded-xl object-cover border border-slate-200 shrink-0" />
                      <div>
                        <div className="font-bold text-slate-900">{veg.name}</div>
                        <div className="text-xs font-semibold text-emerald-700">{veg.tamil_name}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-xs font-medium text-slate-600">{veg.category_name}</td>
                  <td className="py-3 px-3 font-mono text-xs font-bold text-slate-800">
                    {formatInr(veg.price_250g)} / {formatInr(veg.price_500g)} / {formatInr(veg.price_1kg)}
                  </td>
                  <td className="py-3 px-3 font-semibold text-xs">{formatStock(veg.stock_grams)}</td>
                  <td className="py-3 px-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        veg.is_available && veg.stock_grams > 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {veg.is_available && veg.stock_grams > 0 ? 'Active' : 'Hidden / Out'}
                    </span>
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          setEditing({
                            id: veg.id,
                            name: veg.name,
                            tamilName: veg.tamil_name,
                            categoryId: String(veg.category_id),
                            description: veg.description,
                            imageUrl: veg.image_url,
                            imageStorageKey: veg.image_storage_key,
                            cuttingStyle: veg.cutting_style,
                            storageInstructions: veg.storage_instructions,
                            isAvailable: Boolean(veg.is_available),
                            stockGrams: String(veg.stock_grams),
                            origName: veg.name,
                            origCategoryId: veg.category_id,
                            origAvailable: Boolean(veg.is_available)
                          })
                        }
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                        title="Edit Vegetable"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleToggleAvailability(veg)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                        title={veg.is_available ? 'Disable Product' : 'Enable Product'}
                      >
                        {veg.is_available ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                      <button
                        onClick={() => handleDelete(veg)}
                        className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                        title="Delete Product"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <form onSubmit={handleSaveEdit} className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Edit Vegetable: {editing.origName}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">Vegetable Name</label>
                <input required value={editing.name} onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Tamil Name</label>
                <input required value={editing.tamilName} onChange={(e) => setEditing((p) => ({ ...p, tamilName: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Category</label>
                <select value={editing.categoryId} onChange={(e) => setEditing((p) => ({ ...p, categoryId: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Stock (grams)</label>
                <input type="number" min="0" value={editing.stockGrams} onChange={(e) => setEditing((p) => ({ ...p, stockGrams: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Description</label>
              <textarea rows={2} value={editing.description} onChange={(e) => setEditing((p) => ({ ...p, description: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">Cutting Options</label>
                <input value={editing.cuttingStyle} onChange={(e) => setEditing((p) => ({ ...p, cuttingStyle: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Storage Instructions</label>
                <input value={editing.storageInstructions} onChange={(e) => setEditing((p) => ({ ...p, storageInstructions: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                <img src={editing.imageUrl} alt="" className="h-12 w-12 rounded-xl object-cover border border-slate-200" />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold hover:bg-slate-50">
                  <ImageIcon className="h-4 w-4 text-emerald-600" /> Replace Photo
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => handleImageFile(e.target.files?.[0], true)} />
                </label>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-bold">
                <input type="checkbox" checked={editing.isAvailable} onChange={(e) => setEditing((p) => ({ ...p, isAvailable: e.target.checked }))} />
                Available to customers
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
              <button type="button" onClick={() => setEditing(null)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button>
              <button type="submit" className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700">Review & Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
