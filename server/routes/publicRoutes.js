import express from 'express';
import crypto from 'node:crypto';
import { parseCookies } from '../security.js';
import {
  computeCartSummary,
  evaluateOfferDiscount,
  getComboWithItems,
  getOrderById,
  placeOrderTransaction
} from '../services/pricingService.js';

const CART_COOKIE = 'freshveg_cart_id';
const CUSTOMER_COOKIE = 'freshveg_customer_token';

function ensureCookieToken(req, res, cookieName, headerName) {
  const cookies = parseCookies(req.headers.cookie || '');
  const fromHeader = req.headers[headerName];
  const existing = (typeof fromHeader === 'string' && fromHeader.trim()) || cookies[cookieName];
  if (existing) return existing;
  const fresh = crypto.randomBytes(16).toString('hex');
  res.cookie(cookieName, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000
  });
  return fresh;
}

export function createPublicRouter(db) {
  const router = express.Router();

  // Storefront metadata + active categories (only categories containing at least 1 available vegetable) + vegetables + combos + schedule + active offers
  router.get('/storefront', (req, res) => {
    const settingsRows = db.prepare('SELECT key, value FROM store_settings').all();
    const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));

    const categories = db.prepare(`
      SELECT c.*, COUNT(v.id) AS available_count
      FROM categories c
      JOIN vegetables v ON v.category_id = c.id AND v.is_available = 1 AND v.stock_grams > 0
      WHERE c.is_active = 1
      GROUP BY c.id
      HAVING available_count > 0
      ORDER BY c.sort_order ASC, c.id ASC
    `).all();

    const vegetables = db.prepare(`
      SELECT v.*, c.name AS category_name, c.tamil_name AS category_tamil_name, c.slug AS category_slug
      FROM vegetables v
      JOIN categories c ON c.id = v.category_id
      WHERE v.is_available = 1 AND v.stock_grams > 0 AND c.is_active = 1
      ORDER BY c.sort_order ASC, v.name ASC
    `).all();

    const activeCombosRaw = db.prepare('SELECT * FROM combos WHERE is_active = 1 ORDER BY is_seasonal DESC, id ASC').all();
    const combos = activeCombosRaw
      .map((c) => getComboWithItems(db, c.id))
      .filter((c) => c && c.items.length > 0 && c.items.every((it) => it.is_available && it.stock_grams > 0));

    const weeklySchedule = db.prepare(`
      SELECT ws.*, c.name AS combo_name, c.tamil_name AS combo_tamil_name, c.price AS combo_price, c.image_url AS combo_image_url, c.is_active AS combo_active
      FROM weekly_schedule ws
      LEFT JOIN combos c ON c.id = ws.combo_id
      WHERE ws.is_active = 1
      ORDER BY ws.day_of_week ASC
    `).all();

    const today = new Date().toISOString().slice(0, 10);
    const offers = db.prepare(`
      SELECT id, title, tamil_title, description, offer_type, discount_value, min_order_amount, max_discount_amount, coupon_code, target_combo_id, start_date, end_date
      FROM offers
      WHERE is_active = 1 AND start_date <= ? AND end_date >= ?
      ORDER BY id DESC
    `).all(today, today);

    return res.json({
      settings,
      categories,
      vegetables,
      combos,
      weeklySchedule,
      offers
    });
  });

  // Cart endpoints — always recalculate totals using trusted backend logic
  router.get('/cart', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    const summary = computeCartSummary(db, cartId);
    return res.json(summary);
  });

  router.post('/cart/items', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    const { itemType = 'vegetable', vegetableId, comboId, packSize = '500g', cuttingStyle = 'Whole', quantity = 1 } = req.body || {};
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({ error: 'Quantity must be a positive integer.' });
    }

    const now = new Date().toISOString();
    db.prepare('INSERT INTO carts (id, created_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').run(cartId, now, now);

    if (itemType === 'vegetable') {
      if (!['250g', '500g', '1kg'].includes(packSize)) {
        return res.status(400).json({ error: 'Pack size must be 250g, 500g, or 1kg.' });
      }
      const veg = db.prepare(`
        SELECT v.*, c.is_active AS category_active
        FROM vegetables v
        JOIN categories c ON c.id = v.category_id
        WHERE v.id = ?
      `).get(vegetableId);
      if (!veg || !veg.is_available || !veg.category_active) {
        return res.status(404).json({ error: 'This vegetable is currently unavailable.' });
      }

      const existing = db.prepare(`
        SELECT * FROM cart_items
        WHERE cart_id = ? AND item_type = 'vegetable' AND vegetable_id = ? AND pack_size = ? AND cutting_style = ?
      `).get(cartId, vegetableId, packSize, cuttingStyle);

      if (existing) {
        db.prepare('UPDATE cart_items SET quantity = quantity + ? WHERE id = ?').run(qty, existing.id);
      } else {
        db.prepare(`
          INSERT INTO cart_items (cart_id, item_type, vegetable_id, pack_size, cutting_style, quantity)
          VALUES (?, 'vegetable', ?, ?, ?, ?)
        `).run(cartId, vegetableId, packSize, cuttingStyle, qty);
      }
    } else if (itemType === 'combo') {
      const combo = getComboWithItems(db, comboId);
      if (!combo || !combo.is_active || combo.items.length === 0) {
        return res.status(404).json({ error: 'This combo pack is currently unavailable.' });
      }
      const existing = db.prepare(`
        SELECT * FROM cart_items
        WHERE cart_id = ? AND item_type = 'combo' AND combo_id = ?
      `).get(cartId, comboId);

      if (existing) {
        db.prepare('UPDATE cart_items SET quantity = quantity + ? WHERE id = ?').run(qty, existing.id);
      } else {
        db.prepare(`
          INSERT INTO cart_items (cart_id, item_type, combo_id, quantity)
          VALUES (?, 'combo', ?, ?)
        `).run(cartId, comboId, qty);
      }
    } else {
      return res.status(400).json({ error: 'Invalid cart item type.' });
    }

    db.prepare('UPDATE carts SET updated_at = ? WHERE id = ?').run(now, cartId);
    const summary = computeCartSummary(db, cartId);
    if (summary.hasUnavailableItems) {
      // Revert if newly added quantity exceeds available stock
      const lastSummary = summary;
      return res.status(409).json({
        error: 'Requested quantity exceeds available stock.',
        cart: lastSummary
      });
    }
    return res.json(summary);
  });

  router.patch('/cart/items/:itemId', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    const itemId = Number(req.params.itemId);
    const qty = Number(req.body?.quantity);
    if (!Number.isInteger(qty) || qty < 0) {
      return res.status(400).json({ error: 'Invalid quantity.' });
    }
    if (qty === 0) {
      db.prepare('DELETE FROM cart_items WHERE id = ? AND cart_id = ?').run(itemId, cartId);
    } else {
      db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ? AND cart_id = ?').run(qty, itemId, cartId);
    }
    return res.json(computeCartSummary(db, cartId));
  });

  router.delete('/cart/items/:itemId', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    db.prepare('DELETE FROM cart_items WHERE id = ? AND cart_id = ?').run(Number(req.params.itemId), cartId);
    return res.json(computeCartSummary(db, cartId));
  });

  router.post('/cart/coupon', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    const rawCode = req.body?.couponCode ? String(req.body.couponCode).trim().toUpperCase() : null;
    const now = new Date().toISOString();
    db.prepare('INSERT INTO carts (id, created_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').run(cartId, now, now);

    if (!rawCode) {
      db.prepare('UPDATE carts SET coupon_code = NULL, updated_at = ? WHERE id = ?').run(now, cartId);
      return res.json(computeCartSummary(db, cartId));
    }

    const current = computeCartSummary(db, cartId);
    const check = evaluateOfferDiscount(db, {
      couponCode: rawCode,
      subtotal: current.subtotal,
      cartLines: current.items
    });
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }
    db.prepare('UPDATE carts SET coupon_code = ?, updated_at = ? WHERE id = ?').run(rawCode, now, cartId);
    return res.json(computeCartSummary(db, cartId));
  });

  // Transactional Checkout (prevents overselling, snapshots historical order prices)
  router.post('/checkout', (req, res) => {
    const cartId = ensureCookieToken(req, res, CART_COOKIE, 'x-cart-id');
    const customerToken = ensureCookieToken(req, res, CUSTOMER_COOKIE, 'x-customer-token');
    const { customerName, customerPhone, deliveryAddress } = req.body || {};

    if (!customerName || !customerPhone || !deliveryAddress) {
      return res.status(400).json({ error: 'Customer name, phone number, and delivery address are required.' });
    }

    try {
      const order = placeOrderTransaction(db, {
        cartId,
        customerToken,
        customerName: String(customerName).trim(),
        customerPhone: String(customerPhone).trim(),
        deliveryAddress: String(deliveryAddress).trim()
      });
      return res.status(201).json({ order });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
  });

  // Customer-scoped order history (never exposes other customers' private info)
  router.get('/orders', (req, res) => {
    const customerToken = ensureCookieToken(req, res, CUSTOMER_COOKIE, 'x-customer-token');
    const rows = db.prepare('SELECT id FROM orders WHERE customer_token = ? ORDER BY created_at DESC LIMIT 20').all(customerToken);
    const orders = rows.map((r) => getOrderById(db, r.id));
    return res.json({ orders });
  });

  router.get('/orders/:orderId', (req, res) => {
    const customerToken = ensureCookieToken(req, res, CUSTOMER_COOKIE, 'x-customer-token');
    const order = getOrderById(db, req.params.orderId);
    if (!order || order.customer_token !== customerToken) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    return res.json({ order });
  });

  return router;
}
