import React, { useEffect, useMemo, useState } from 'react';
import {
  ShoppingBag, Search, Tag, Calendar, Package, Scissors,
  Info, Plus, Minus, Trash2, CheckCircle2, X, ClipboardList, Sparkles,
  Smartphone, Share2, MessageCircle
} from 'lucide-react';
import { apiRequest, formatInr, formatStock } from '../api.js';

export default function CustomerStorefront() {
  const [storefront, setStorefront] = useState(null);
  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState('both'); // 'both' | 'en' | 'ta'
  const [activeCategory, setActiveCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedPacks, setSelectedPacks] = useState({});
  const [selectedCuts, setSelectedCuts] = useState({});
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [checkoutForm, setCheckoutForm] = useState({ customerName: '', customerPhone: '', deliveryAddress: '' });
  const [lastOrder, setLastOrder] = useState(null);
  const [bannerMsg, setBannerMsg] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true)
  );

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function refreshAll() {
    const [sf, ct] = await Promise.all([
      apiRequest('/api/public/storefront'),
      apiRequest('/api/public/cart')
    ]);
    setStorefront(sf);
    setCart(ct);
    setLoading(false);
  }

  useEffect(() => {
    refreshAll().catch((err) => {
      setBannerMsg({ type: 'error', text: err.message });
      setLoading(false);
    });
  }, []);

  function notify(type, text) {
    setBannerMsg({ type, text });
    setTimeout(() => setBannerMsg(null), 4000);
  }

  function displayNames(en, ta) {
    if (lang === 'en') return { primary: en, secondary: null };
    if (lang === 'ta') return { primary: ta || en, secondary: null };
    return { primary: en, secondary: ta };
  }

  const filteredVegetables = useMemo(() => {
    if (!storefront) return [];
    const q = search.trim().toLowerCase();
    return storefront.vegetables.filter((v) => {
      if (activeCategory !== 'all' && Number(v.category_id) !== Number(activeCategory)) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.tamil_name.toLowerCase().includes(q) ||
        v.category_name.toLowerCase().includes(q)
      );
    });
  }, [storefront, activeCategory, search]);

  async function handleAddVeg(veg) {
    const packSize = selectedPacks[veg.id] || '500g';
    const cuts = veg.cutting_style.split(',').map((s) => s.trim()).filter(Boolean);
    const cuttingStyle = selectedCuts[veg.id] || cuts[0] || 'Whole';
    try {
      const updated = await apiRequest('/api/public/cart/items', {
        method: 'POST',
        body: JSON.stringify({
          itemType: 'vegetable',
          vegetableId: veg.id,
          packSize,
          cuttingStyle,
          quantity: 1
        })
      });
      setCart(updated);
      notify('success', `Added ${veg.name} (${packSize}) to cart`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleAddCombo(combo) {
    try {
      const updated = await apiRequest('/api/public/cart/items', {
        method: 'POST',
        body: JSON.stringify({
          itemType: 'combo',
          comboId: combo.id,
          quantity: 1
        })
      });
      setCart(updated);
      notify('success', `Added ${combo.name} to cart`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleUpdateQty(itemId, qty) {
    try {
      const updated = await apiRequest(`/api/public/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: qty })
      });
      setCart(updated);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleApplyCoupon(codeToApply) {
    try {
      const updated = await apiRequest('/api/public/cart/coupon', {
        method: 'POST',
        body: JSON.stringify({ couponCode: codeToApply ?? couponInput })
      });
      setCart(updated);
      if (codeToApply ?? couponInput) {
        notify('success', 'Coupon applied and verified by server');
      }
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleCheckout(e) {
    e.preventDefault();
    try {
      const { order } = await apiRequest('/api/public/checkout', {
        method: 'POST',
        body: JSON.stringify(checkoutForm)
      });
      setLastOrder(order);
      setCheckoutForm({ customerName: '', customerPhone: '', deliveryAddress: '' });
      await refreshAll();
      notify('success', `Order ${order.id} confirmed!`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function openMyOrders() {
    try {
      const res = await apiRequest('/api/public/orders');
      setOrders(res.orders || []);
      setOrdersOpen(true);
    } catch (err) {
      notify('error', err.message);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-emerald-50">
        <div className="text-center">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent mx-auto" />
          <p className="mt-3 text-sm font-medium text-emerald-800">Loading fresh harvest...</p>
        </div>
      </div>
    );
  }

  const cartCount = (cart?.items || []).reduce((sum, i) => sum + i.quantity, 0);
  const storeName = storefront?.settings?.store_name || 'Namma Fresh Veg Mart';
  const storeTamil = storefront?.settings?.store_tamil_name || 'நம்ம ஃபிரெஷ் காய்கறி கடை';
  const storeWhatsapp = storefront?.settings?.store_whatsapp || '';

  async function handleInstallApp() {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        notify('success', 'App installed! Check your Home Screen.');
      }
      return;
    }
    notify('success', 'To install on phone: tap your browser menu (⋮ or Share) → "Add to Home Screen" / "Install App".');
  }

  async function handleShareStore() {
    const url = window.location.origin;
    const text = `${storeName} (${storeTamil}) — Order fresh vegetables in 250g, 500g & 1kg packs: ${url}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: storeName, text, url });
        return;
      } catch {
        // user cancelled or unsupported
      }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url).catch(() => {});
      notify('success', `Store link copied! Opening WhatsApp share...`);
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }

  function sendWhatsAppOrder(orderObj, isCart = false) {
    const items = isCart ? orderObj.items : orderObj.items;
    const lines = items.map((it) =>
      isCart
        ? `• ${it.name} (${it.tamil_name}) ${it.pack_size ? `[${it.pack_size}, ${it.cutting_style}]` : '[Combo]'} × ${it.quantity} = ${formatInr(it.line_total)}`
        : `• ${it.item_name} (${it.item_tamil_name}) ${it.pack_size ? `[${it.pack_size}]` : '[Combo]'} × ${it.quantity} = ${formatInr(it.line_total)}`
    );
    const total = isCart ? orderObj.totalAmount : orderObj.total_amount;
    const header = isCart
      ? `*New Basket Order — ${storeName}*`
      : `*Confirmed Order ${orderObj.id} — ${storeName}*`;
    const details = isCart && checkoutForm.customerName
      ? `\nName: ${checkoutForm.customerName}\nPhone: ${checkoutForm.customerPhone}\nAddress: ${checkoutForm.deliveryAddress}`
      : !isCart
        ? `\nName: ${orderObj.customer_name}\nPhone: ${orderObj.customer_phone}\nAddress: ${orderObj.delivery_address}`
        : '';
    const msg = `${header}\n${lines.join('\n')}\n*Total: ${formatInr(total)}*${details}`;
    const target = storeWhatsapp ? `https://wa.me/${storeWhatsapp}` : 'https://wa.me/';
    window.open(`${target}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/70 via-white to-slate-50">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-emerald-100 bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-600 text-2xl shadow-sm text-white">
              🥬
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 leading-tight">{storeName}</h1>
              <p className="text-xs font-semibold text-emerald-700">{storeTamil}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
              {[
                ['both', 'EN + தமிழ்'],
                ['en', 'EN'],
                ['ta', 'தமிழ்']
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setLang(key)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    lang === key ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {!isStandalone && (
              <button
                onClick={handleInstallApp}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs sm:text-sm font-bold text-emerald-800 hover:bg-emerald-100"
                title="Install as Mobile App"
              >
                <Smartphone className="h-4 w-4 text-emerald-700" />
                <span className="hidden md:inline">Install App</span>
              </button>
            )}

            <button
              onClick={handleShareStore}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
              title="Share Store Link on WhatsApp"
            >
              <Share2 className="h-4 w-4 text-emerald-600" />
              <span className="hidden md:inline">Share</span>
            </button>

            <button
              onClick={openMyOrders}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ClipboardList className="h-4 w-4 text-emerald-600" />
              <span className="hidden sm:inline">My Orders</span>
            </button>

            <button
              onClick={() => setCartOpen(true)}
              className="relative inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs sm:text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Cart</span>
              {cartCount > 0 && (
                <span className="rounded-full bg-amber-300 px-2 py-0.5 text-xs font-extrabold text-slate-900">
                  {cartCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {bannerMsg && (
        <div className="mx-auto max-w-7xl px-4 pt-3">
          <div
            className={`rounded-xl px-4 py-3 text-sm font-semibold shadow-sm border ${
              bannerMsg.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {bannerMsg.text}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-10">
        {/* Hero + Active Offers */}
        <section className="rounded-3xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-900 p-6 sm:p-8 text-white shadow-lg">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-center">
            <div className="lg:col-span-2 space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-emerald-100">
                <Sparkles className="h-3.5 w-3.5" /> Farm-Fresh Daily Harvest • Cut to Order
              </span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
                {lang === 'ta'
                  ? 'புதிய காய்கறிகள் — 250g, 500g & 1kg பேக்குகளில்'
                  : 'Fresh Vegetables in 250g, 500g & 1kg Packs'}
              </h2>
              <p className="text-sm sm:text-base text-emerald-100 max-w-2xl">
                Choose your preferred pack size and custom cutting style. All prices, stock levels, combos, and offers update live from our shop database.
              </p>
              <div className="relative max-w-md pt-2">
                <Search className="absolute left-3.5 top-5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search vegetables in English or தமிழ்..."
                  className="w-full rounded-xl bg-white pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-300"
                />
              </div>
            </div>

            {storefront?.offers?.length > 0 && (
              <div className="rounded-2xl bg-white/10 border border-white/20 p-4 space-y-2.5 backdrop-blur-xs">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Tag className="h-4 w-4" /> Today's Live Offers
                </div>
                {storefront.offers.slice(0, 3).map((offer) => (
                  <div key={offer.id} className="rounded-xl bg-black/20 p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white">{offer.title}</div>
                      {offer.tamil_title && <div className="text-[11px] text-emerald-100">{offer.tamil_title}</div>}
                    </div>
                    {offer.coupon_code && (
                      <button
                        onClick={() => {
                          setCouponInput(offer.coupon_code);
                          handleApplyCoupon(offer.coupon_code);
                        }}
                        className="shrink-0 rounded-lg bg-amber-300 px-2.5 py-1 text-xs font-extrabold text-slate-900 hover:bg-amber-200"
                      >
                        {offer.coupon_code}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Dynamic Category Tabs */}
        <section className="space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <h3 className="text-xl font-extrabold text-slate-900">
              {lang === 'ta' ? 'காய்கறிகள் பட்டியல்' : 'Fresh Vegetables Catalogue'}
            </h3>
            <span className="text-xs font-semibold text-slate-500">
              Showing {filteredVegetables.length} available items
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-2">
            <button
              onClick={() => setActiveCategory('all')}
              className={`shrink-0 rounded-full px-4 py-2 text-xs sm:text-sm font-bold transition ${
                activeCategory === 'all'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50'
              }`}
            >
              {lang === 'ta' ? 'அனைத்தும்' : 'All Categories'}
            </button>
            {storefront?.categories.map((cat) => {
              const title = displayNames(cat.name, cat.tamil_name);
              return (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`shrink-0 rounded-full px-4 py-2 text-xs sm:text-sm font-bold transition ${
                    Number(activeCategory) === Number(cat.id)
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50'
                  }`}
                >
                  {title.primary}
                  {title.secondary ? ` • ${title.secondary}` : ''} ({cat.available_count})
                </button>
              );
            })}
          </div>

          {/* Product Grid */}
          {filteredVegetables.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
              No vegetables match your filter right now.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {filteredVegetables.map((veg) => {
                const pack = selectedPacks[veg.id] || '500g';
                const currentPrice =
                  pack === '250g' ? veg.price_250g : pack === '1kg' ? veg.price_1kg : veg.price_500g;
                const cuts = veg.cutting_style.split(',').map((s) => s.trim()).filter(Boolean);
                const selectedCut = selectedCuts[veg.id] || cuts[0] || 'Whole';
                const title = displayNames(veg.name, veg.tamil_name);

                return (
                  <div
                    key={veg.id}
                    className="group flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs hover:shadow-md transition"
                  >
                    <div className="relative h-44 bg-slate-100 overflow-hidden">
                      <img
                        src={veg.image_url}
                        alt={veg.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                      />
                      <span className="absolute top-2.5 left-2.5 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 shadow-xs">
                        {veg.category_name}
                      </span>
                      <span
                        className={`absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-xs ${
                          veg.stock_grams <= veg.low_stock_threshold_grams
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        Stock: {formatStock(veg.stock_grams)}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col p-4 space-y-3">
                      <div>
                        <h4 className="font-extrabold text-slate-900 text-base leading-snug">{title.primary}</h4>
                        {title.secondary && (
                          <p className="text-xs font-bold text-emerald-700 mt-0.5">{title.secondary}</p>
                        )}
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{veg.description}</p>
                      </div>

                      {/* Pack Weight Selector */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          ['250g', veg.price_250g],
                          ['500g', veg.price_500g],
                          ['1kg', veg.price_1kg]
                        ].map(([size, price]) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => setSelectedPacks((prev) => ({ ...prev, [veg.id]: size }))}
                            className={`rounded-xl border px-2 py-1.5 text-center transition ${
                              pack === size
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                                : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            <div className="text-[11px] font-bold">{size}</div>
                            <div className="text-xs font-extrabold">{formatInr(price)}</div>
                          </button>
                        ))}
                      </div>

                      {/* Cutting Style */}
                      <div className="flex items-center gap-2 text-xs">
                        <Scissors className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <select
                          value={selectedCut}
                          onChange={(e) => setSelectedCuts((prev) => ({ ...prev, [veg.id]: e.target.value }))}
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700"
                        >
                          {cuts.map((c) => (
                            <option key={c} value={c}>
                              Cut: {c}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
                        <Info className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{veg.storage_instructions}</span>
                      </div>

                      <div className="pt-1 mt-auto flex items-center justify-between gap-2">
                        <div>
                          <span className="text-lg font-extrabold text-slate-900">{formatInr(currentPrice)}</span>
                          <span className="text-xs text-slate-500 ml-1">/ {pack}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAddVeg(veg)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Combo Packs */}
        {storefront?.combos?.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <Package className="h-5 w-5 text-emerald-700" />
              <h3 className="text-xl font-extrabold text-slate-900">
                {lang === 'ta' ? 'சிறப்பு காய்கறி காம்போ பேக்குகள்' : 'Value Combo & Seasonal Packs'}
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {storefront.combos.map((combo) => {
                const title = displayNames(combo.name, combo.tamil_name);
                return (
                  <div key={combo.id} className="flex flex-col rounded-2xl border border-emerald-200 bg-white overflow-hidden shadow-xs">
                    <div className="relative h-40 bg-emerald-100">
                      <img src={combo.image_url} alt={combo.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      {combo.is_seasonal ? (
                        <span className="absolute top-2.5 left-2.5 rounded-full bg-amber-300 px-2.5 py-0.5 text-[11px] font-extrabold text-slate-900">
                          {combo.season_tag || 'Seasonal'}
                        </span>
                      ) : null}
                    </div>
                    <div className="p-4 flex-1 flex flex-col space-y-3">
                      <div>
                        <h4 className="font-extrabold text-slate-900">{title.primary}</h4>
                        {title.secondary && <p className="text-xs font-bold text-emerald-700">{title.secondary}</p>}
                        <p className="text-xs text-slate-600 mt-1">{combo.description}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {combo.items.map((it) => (
                          <span key={it.id} className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {it.vegetable_name} ({it.pack_size} × {it.quantity})
                          </span>
                        ))}
                      </div>
                      <div className="pt-2 mt-auto flex items-center justify-between">
                        <span className="text-xl font-extrabold text-emerald-700">{formatInr(combo.price)}</span>
                        <button
                          onClick={() => handleAddCombo(combo)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Pack
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Six-Day Weekly Schedule */}
        {storefront?.weeklySchedule?.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-emerald-700" />
              <h3 className="text-xl font-extrabold text-slate-900">
                {lang === 'ta' ? '6-நாள் வாராந்திர காய்கறி அட்டவணை' : 'Six-Day Weekly Pack Schedule (Mon – Sat)'}
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {storefront.weeklySchedule.map((day) => (
                <div key={day.day_of_week} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-extrabold text-emerald-700">
                      {day.day_name} • {day.day_tamil_name}
                    </span>
                    {day.combo_price ? (
                      <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                        {formatInr(day.combo_price)}
                      </span>
                    ) : null}
                  </div>
                  <div className="font-bold text-slate-900 text-sm">{day.combo_name || 'Chef Choice Veg Box'}</div>
                  {day.combo_tamil_name && <div className="text-xs text-emerald-700 font-semibold">{day.combo_tamil_name}</div>}
                  <p className="text-xs text-slate-500">{day.custom_notes}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Cart & Checkout Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50 backdrop-blur-xs">
          <div className="h-full w-full max-w-md bg-white shadow-2xl flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="text-lg font-extrabold text-slate-900">Your Basket</h3>
              <button onClick={() => setCartOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {lastOrder && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                    <CheckCircle2 className="h-4 w-4" /> Order Confirmed: {lastOrder.id}
                  </div>
                  <p className="text-xs text-emerald-700">
                    Total Paid: <strong>{formatInr(lastOrder.total_amount)}</strong>. Historical prices are permanently locked for this order.
                  </p>
                  <button
                    type="button"
                    onClick={() => sendWhatsAppOrder(lastOrder, false)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Send Receipt on WhatsApp
                  </button>
                </div>
              )}

              {(!cart || cart.items.length === 0) ? (
                <div className="text-center py-12 text-slate-500 text-sm">
                  Your cart is empty. Add fresh vegetables or combo packs!
                </div>
              ) : (
                <>
                  {cart.items.map((item) => (
                    <div key={item.id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{item.name}</div>
                        <div className="text-xs text-emerald-700 font-semibold">{item.tamil_name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {item.item_type === 'vegetable'
                            ? `${item.pack_size} • ${item.cutting_style} • ${formatInr(item.unit_price)}`
                            : `Combo Pack • ${formatInr(item.unit_price)}`}
                        </div>
                        {item.issue && <div className="text-xs font-semibold text-rose-600 mt-1">{item.issue}</div>}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                          className="rounded-lg border border-slate-200 p-1 hover:bg-slate-100"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center text-sm font-bold">{item.quantity}</span>
                        <button
                          onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                          className="rounded-lg border border-slate-200 p-1 hover:bg-slate-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleUpdateQty(item.id, 0)}
                          className="rounded-lg p-1 text-rose-500 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Coupon Input */}
                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                      placeholder="Coupon code (e.g. FRESH10)"
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyCoupon()}
                      className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                    >
                      Apply
                    </button>
                  </div>
                  {cart.couponError && <p className="text-xs font-semibold text-rose-600">{cart.couponError}</p>}

                  {/* Server-Recalculated Totals */}
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-sm">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal (live DB prices)</span>
                      <span>{formatInr(cart.subtotal)}</span>
                    </div>
                    {cart.discountAmount > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Discount ({cart.appliedOffer?.coupon_code})</span>
                        <span>-{formatInr(cart.discountAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
                      <span>Total</span>
                      <span>{formatInr(cart.totalAmount)}</span>
                    </div>
                  </div>

                  {/* Checkout Form */}
                  <form onSubmit={handleCheckout} className="space-y-3 pt-2">
                    <h4 className="font-bold text-sm text-slate-900">Delivery Details</h4>
                    <input
                      required
                      placeholder="Your Name"
                      value={checkoutForm.customerName}
                      onChange={(e) => setCheckoutForm((p) => ({ ...p, customerName: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    <input
                      required
                      placeholder="Phone Number"
                      value={checkoutForm.customerPhone}
                      onChange={(e) => setCheckoutForm((p) => ({ ...p, customerPhone: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    <textarea
                      required
                      rows={2}
                      placeholder="Delivery Address"
                      value={checkoutForm.deliveryAddress}
                      onChange={(e) => setCheckoutForm((p) => ({ ...p, deliveryAddress: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={cart.hasUnavailableItems}
                      className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Place Order • {formatInr(cart.totalAmount)}
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWhatsAppOrder(cart, true)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-50 py-2.5 text-xs font-extrabold text-emerald-800 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-4 w-4" /> Send Basket via WhatsApp
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Customer Orders Modal */}
      {ordersOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Your Orders (Historical Price Snapshot)</h3>
              <button onClick={() => setOrdersOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            {orders.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">No orders placed from this browser yet.</p>
            ) : (
              orders.map((ord) => (
                <div key={ord.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-sm text-slate-900">{ord.id}</span>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">{ord.status}</span>
                  </div>
                  <div className="text-xs text-slate-500">{new Date(ord.created_at).toLocaleString()}</div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {ord.items.map((it) => (
                      <div key={it.id} className="py-1.5 flex justify-between">
                        <span>
                          {it.item_name} {it.pack_size ? `(${it.pack_size})` : ''} × {it.quantity}
                        </span>
                        <span className="font-bold">{formatInr(it.line_total)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-extrabold">
                    <span>Total Paid</span>
                    <span>{formatInr(ord.total_amount)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
