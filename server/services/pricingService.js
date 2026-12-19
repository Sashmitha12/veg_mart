import crypto from 'node:crypto';
import { getVegetablePackPrice, packSizeToGrams, runInTransaction } from '../db.js';

export function roundInr(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function getComboWithItems(db, comboId) {
  const combo = db.prepare('SELECT * FROM combos WHERE id = ?').get(comboId);
  if (!combo) return null;
  const items = db.prepare(`
    SELECT ci.*, v.name AS vegetable_name, v.tamil_name AS vegetable_tamil_name,
           v.price_250g, v.price_500g, v.price_1kg, v.stock_grams, v.is_available
    FROM combo_items ci
    JOIN vegetables v ON v.id = ci.vegetable_id
    WHERE ci.combo_id = ?
  `).all(comboId);
  return { ...combo, items };
}

/**
 * Evaluate an offer/coupon code against computed cart lines on the backend.
 */
export function evaluateOfferDiscount(db, { couponCode, subtotal, cartLines }) {
  const today = new Date().toISOString().slice(0, 10);
  let offer = null;

  if (couponCode) {
    const code = String(couponCode).trim().toUpperCase();
    offer = db.prepare(`
      SELECT * FROM offers
      WHERE UPPER(coupon_code) = ? AND is_active = 1 AND start_date <= ? AND end_date >= ?
    `).get(code, today, today);

    if (!offer) {
      return {
        valid: false,
        error: `Coupon "${code}" is invalid, inactive, or expired.`,
        discountAmount: 0,
        offer: null
      };
    }
  } else {
    return { valid: true, error: null, discountAmount: 0, offer: null };
  }

  if (subtotal < Number(offer.min_order_amount || 0)) {
    return {
      valid: false,
      error: `Minimum order of ₹${offer.min_order_amount} required for coupon "${offer.coupon_code}".`,
      discountAmount: 0,
      offer
    };
  }

  if (offer.offer_type === 'COMBO_SPECIAL') {
    const hasTargetCombo = offer.target_combo_id
      ? cartLines.some((l) => l.item_type === 'combo' && Number(l.combo_id) === Number(offer.target_combo_id))
      : cartLines.some((l) => l.item_type === 'combo');
    if (!hasTargetCombo) {
      return {
        valid: false,
        error: `Coupon "${offer.coupon_code}" requires the eligible combo pack in your cart.`,
        discountAmount: 0,
        offer
      };
    }
  }

  let discount = 0;
  if (offer.offer_type === 'PERCENTAGE') {
    discount = subtotal * (Number(offer.discount_value) / 100);
  } else {
    discount = Number(offer.discount_value);
  }

  if (offer.max_discount_amount !== null && offer.max_discount_amount !== undefined) {
    discount = Math.min(discount, Number(offer.max_discount_amount));
  }
  discount = Math.min(subtotal, Math.max(0, roundInr(discount)));

  return {
    valid: true,
    error: null,
    discountAmount: discount,
    offer
  };
}

/**
 * Recompute full cart state from trusted database records.
 */
export function computeCartSummary(db, cartId) {
  const cart = db.prepare('SELECT * FROM carts WHERE id = ?').get(cartId);
  if (!cart) {
    return {
      cartId,
      items: [],
      subtotal: 0,
      discountAmount: 0,
      totalAmount: 0,
      couponCode: null,
      appliedOffer: null,
      couponError: null,
      hasUnavailableItems: false
    };
  }

  const rawItems = db.prepare('SELECT * FROM cart_items WHERE cart_id = ? ORDER BY id ASC').all(cartId);
  const items = [];
  let subtotal = 0;
  let hasUnavailableItems = false;

  // Track aggregate demand in grams per vegetable across regular items & combos
  const requiredGramsByVeg = new Map();

  for (const row of rawItems) {
    if (row.item_type === 'vegetable') {
      const veg = db.prepare(`
        SELECT v.*, c.is_active AS category_active, c.name AS category_name
        FROM vegetables v
        JOIN categories c ON c.id = v.category_id
        WHERE v.id = ?
      `).get(row.vegetable_id);

      if (!veg || !veg.is_available || !veg.category_active) {
        hasUnavailableItems = true;
        items.push({
          id: row.id,
          item_type: 'vegetable',
          vegetable_id: row.vegetable_id,
          name: veg ? veg.name : 'Unavailable Vegetable',
          tamil_name: veg ? veg.tamil_name : 'கிடைக்கவில்லை',
          pack_size: row.pack_size,
          cutting_style: row.cutting_style,
          quantity: row.quantity,
          unit_price: 0,
          line_total: 0,
          available: false,
          issue: 'Product is currently unavailable'
        });
        continue;
      }

      const unitPrice = roundInr(getVegetablePackPrice(veg, row.pack_size));
      const lineTotal = roundInr(unitPrice * row.quantity);
      const gramsNeeded = packSizeToGrams(row.pack_size) * row.quantity;
      const totalVegDemand = (requiredGramsByVeg.get(veg.id) || 0) + gramsNeeded;
      requiredGramsByVeg.set(veg.id, totalVegDemand);

      const inStock = veg.stock_grams >= totalVegDemand;
      if (!inStock) hasUnavailableItems = true;

      subtotal = roundInr(subtotal + lineTotal);
      items.push({
        id: row.id,
        item_type: 'vegetable',
        vegetable_id: veg.id,
        name: veg.name,
        tamil_name: veg.tamil_name,
        image_url: veg.image_url,
        pack_size: row.pack_size,
        cutting_style: row.cutting_style,
        quantity: row.quantity,
        unit_price: unitPrice,
        line_total: lineTotal,
        stock_grams: veg.stock_grams,
        available: inStock,
        issue: inStock ? null : `Only ${(veg.stock_grams / 1000).toFixed(2)} kg left in stock`
      });
    } else if (row.item_type === 'combo') {
      const combo = getComboWithItems(db, row.combo_id);
      if (!combo || !combo.is_active || combo.items.length === 0) {
        hasUnavailableItems = true;
        items.push({
          id: row.id,
          item_type: 'combo',
          combo_id: row.combo_id,
          name: combo ? combo.name : 'Unavailable Combo',
          tamil_name: combo ? combo.tamil_name : 'கிடைக்கவில்லை',
          quantity: row.quantity,
          unit_price: 0,
          line_total: 0,
          available: false,
          issue: 'Combo is currently unavailable'
        });
        continue;
      }

      let comboStockOk = true;
      for (const ci of combo.items) {
        const needed = packSizeToGrams(ci.pack_size) * ci.quantity * row.quantity;
        const agg = (requiredGramsByVeg.get(ci.vegetable_id) || 0) + needed;
        requiredGramsByVeg.set(ci.vegetable_id, agg);
        if (!ci.is_available || ci.stock_grams < agg) {
          comboStockOk = false;
        }
      }
      if (!comboStockOk) hasUnavailableItems = true;

      const unitPrice = roundInr(combo.price);
      const lineTotal = roundInr(unitPrice * row.quantity);
      subtotal = roundInr(subtotal + lineTotal);

      items.push({
        id: row.id,
        item_type: 'combo',
        combo_id: combo.id,
        name: combo.name,
        tamil_name: combo.tamil_name,
        image_url: combo.image_url,
        quantity: row.quantity,
        unit_price: unitPrice,
        line_total: lineTotal,
        ingredients: combo.items,
        available: comboStockOk,
        issue: comboStockOk ? null : 'Insufficient stock for one or more combo ingredients'
      });
    }
  }

  const offerEval = evaluateOfferDiscount(db, {
    couponCode: cart.coupon_code,
    subtotal,
    cartLines: items
  });

  const discountAmount = offerEval.valid ? offerEval.discountAmount : 0;
  const totalAmount = Math.max(0, roundInr(subtotal - discountAmount));

  return {
    cartId,
    items,
    subtotal,
    discountAmount,
    totalAmount,
    couponCode: cart.coupon_code,
    appliedOffer: offerEval.valid ? offerEval.offer : null,
    couponError: offerEval.valid ? null : offerEval.error,
    hasUnavailableItems
  };
}

/**
 * Place an order inside an exclusive SQLite IMMEDIATE transaction to prevent overselling
 * and preserve an immutable historical snapshot of all prices, items, and discounts.
 */
export function placeOrderTransaction(db, { cartId, customerToken, customerName, customerPhone, deliveryAddress }) {
  return runInTransaction(db, () => {
    const summary = computeCartSummary(db, cartId);
    if (summary.items.length === 0) {
      const err = new Error('Your cart is empty.');
      err.statusCode = 400;
      throw err;
    }
    if (summary.hasUnavailableItems) {
      const err = new Error('One or more items in your cart are unavailable or exceed current stock.');
      err.statusCode = 409;
      throw err;
    }
    if (summary.couponCode && summary.couponError) {
      const err = new Error(summary.couponError);
      err.statusCode = 400;
      throw err;
    }

    // Aggregate exact stock required per vegetable inside the transaction lock
    const demandGrams = new Map();
    for (const item of summary.items) {
      if (item.item_type === 'vegetable') {
        const g = packSizeToGrams(item.pack_size) * item.quantity;
        demandGrams.set(item.vegetable_id, (demandGrams.get(item.vegetable_id) || 0) + g);
      } else if (item.item_type === 'combo') {
        for (const ing of item.ingredients) {
          const g = packSizeToGrams(ing.pack_size) * ing.quantity * item.quantity;
          demandGrams.set(ing.vegetable_id, (demandGrams.get(ing.vegetable_id) || 0) + g);
        }
      }
    }

    const autoDeductSetting = db.prepare("SELECT value FROM store_settings WHERE key = 'auto_deduct_stock'").get();
    const shouldDeductStock = !autoDeductSetting || autoDeductSetting.value === 'true';

    const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    const getVegStmt = db.prepare('SELECT id, name, stock_grams, is_available FROM vegetables WHERE id = ?');
    const deductStmt = db.prepare(`
      UPDATE vegetables
      SET stock_grams = stock_grams - ?,
          is_available = CASE WHEN stock_grams - ? <= 0 THEN 0 ELSE is_available END,
          updated_at = ?
      WHERE id = ? AND stock_grams >= ?
    `);
    const insertMoveStmt = db.prepare(`
      INSERT INTO inventory_movements (
        vegetable_id, vegetable_name, movement_type, delta_grams,
        previous_stock_grams, new_stock_grams, reference_id, note, performed_by, created_at
      ) VALUES (?, ?, 'ORDER_DEDUCTION', ?, ?, ?, ?, ?, 'customer_checkout', ?)
    `);

    for (const [vegId, gramsNeeded] of demandGrams.entries()) {
      const veg = getVegStmt.get(vegId);
      if (!veg || !veg.is_available || veg.stock_grams < gramsNeeded) {
        const err = new Error(`Insufficient stock for ${veg ? veg.name : 'requested item'}.`);
        err.statusCode = 409;
        throw err;
      }
      if (shouldDeductStock) {
        const res = deductStmt.run(gramsNeeded, gramsNeeded, now, vegId, gramsNeeded);
        if (res.changes !== 1) {
          const err = new Error(`Concurrent stock conflict for ${veg.name}. Please try again.`);
          err.statusCode = 409;
          throw err;
        }
        insertMoveStmt.run(
          vegId,
          veg.name,
          -gramsNeeded,
          veg.stock_grams,
          veg.stock_grams - gramsNeeded,
          orderId,
          `Auto-deducted for order ${orderId}`,
          now
        );
      }
    }

    db.prepare(`
      INSERT INTO orders (
        id, customer_token, customer_name, customer_phone, delivery_address,
        status, subtotal, discount_amount, applied_offer_title, applied_coupon_code,
        total_amount, stock_deducted, created_at
      ) VALUES (?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      customerToken,
      customerName,
      customerPhone,
      deliveryAddress,
      summary.subtotal,
      summary.discountAmount,
      summary.appliedOffer ? summary.appliedOffer.title : null,
      summary.appliedOffer ? summary.appliedOffer.coupon_code : null,
      summary.totalAmount,
      shouldDeductStock ? 1 : 0,
      now
    );

    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (
        order_id, item_type, item_id, item_name, item_tamil_name,
        pack_size, cutting_style, quantity, unit_price, line_total, combo_snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of summary.items) {
      insertOrderItem.run(
        orderId,
        item.item_type,
        item.item_type === 'vegetable' ? item.vegetable_id : item.combo_id,
        item.name,
        item.tamil_name,
        item.pack_size || null,
        item.cutting_style || null,
        item.quantity,
        item.unit_price,
        item.line_total,
        item.item_type === 'combo' ? JSON.stringify(item.ingredients) : null
      );
    }

    // Clear cart after order snapshot is saved
    db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cartId);
    db.prepare('UPDATE carts SET coupon_code = NULL, updated_at = ? WHERE id = ?').run(now, cartId);

    return getOrderById(db, orderId);
  });
}

export function getOrderById(db, orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return null;
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(orderId);
  return { ...order, items };
}
