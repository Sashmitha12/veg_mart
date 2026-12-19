import express from 'express';
import multer from 'multer';
import { createRequireOwnerAuth } from './authRoutes.js';
import { recalculateComboPrices, recordAuditLog, runInTransaction } from '../db.js';
import { getComboWithItems, getOrderById, roundInr } from '../services/pricingService.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;
}

export function createAdminRouter(db, storageService) {
  const router = express.Router();
  const requireOwnerAuth = createRequireOwnerAuth(db);

  // Every route under /api/admin/* strictly requires verified owner authentication
  router.use(requireOwnerAuth);

  // 1. Dashboard Overview
  router.get('/overview', (_req, res) => {
    const totalVegetables = db.prepare('SELECT COUNT(*) AS c FROM vegetables').get().c;
    const activeVegetables = db.prepare('SELECT COUNT(*) AS c FROM vegetables WHERE is_available = 1 AND stock_grams > 0').get().c;
    const lowStockCount = db.prepare('SELECT COUNT(*) AS c FROM vegetables WHERE stock_grams > 0 AND stock_grams <= low_stock_threshold_grams').get().c;
    const outOfStockCount = db.prepare('SELECT COUNT(*) AS c FROM vegetables WHERE stock_grams <= 0 OR is_available = 0').get().c;
    const totalCategories = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
    const activeCombos = db.prepare('SELECT COUNT(*) AS c FROM combos WHERE is_active = 1').get().c;
    const activeOffers = db.prepare('SELECT COUNT(*) AS c FROM offers WHERE is_active = 1').get().c;
    const totalOrders = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
    const revenueRow = db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE status != 'CANCELLED'").get();
    const autoDeduct = db.prepare("SELECT value FROM store_settings WHERE key = 'auto_deduct_stock'").get();
    const settingsRows = db.prepare('SELECT key, value FROM store_settings').all();
    const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));

    const recentAudits = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 10').all();
    const lowStockItems = db.prepare(`
      SELECT id, name, tamil_name, stock_grams, low_stock_threshold_grams, is_available
      FROM vegetables
      WHERE stock_grams <= low_stock_threshold_grams
      ORDER BY stock_grams ASC
    `).all();

    return res.json({
      stats: {
        totalVegetables,
        activeVegetables,
        lowStockCount,
        outOfStockCount,
        totalCategories,
        activeCombos,
        activeOffers,
        totalOrders,
        totalRevenue: roundInr(revenueRow.total)
      },
      settings,
      autoDeductStock: !autoDeduct || autoDeduct.value === 'true',
      lowStockItems,
      recentAudits
    });
  });

  router.patch('/settings', (req, res) => {
    const { storeName, storeTamilName, storeWhatsapp = '' } = req.body || {};
    if (!storeName || !storeTamilName) {
      return res.status(400).json({ error: 'Both English and Tamil shop names are required.' });
    }
    const cleanWa = String(storeWhatsapp || '').replace(/[^\d]/g, '');
    const prevRows = db.prepare("SELECT key, value FROM store_settings WHERE key IN ('store_name', 'store_tamil_name', 'store_whatsapp')").all();
    const prev = Object.fromEntries(prevRows.map((r) => [r.key, r.value]));
    const now = new Date().toISOString();
    const upsert = db.prepare(`
      INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    upsert.run('store_name', String(storeName).trim(), now);
    upsert.run('store_tamil_name', String(storeTamilName).trim(), now);
    upsert.run('store_whatsapp', cleanWa, now);
    recordAuditLog(db, {
      action: 'UPDATE_STORE_SETTINGS',
      entityType: 'store_settings',
      previousValue: prev,
      updatedValue: { store_name: String(storeName).trim(), store_tamil_name: String(storeTamilName).trim(), store_whatsapp: cleanWa },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ storeName: String(storeName).trim(), storeTamilName: String(storeTamilName).trim(), storeWhatsapp: cleanWa });
  });

  // 2. Vegetable Catalogue Management
  router.get('/vegetables', (_req, res) => {
    const vegetables = db.prepare(`
      SELECT v.*, c.name AS category_name, c.tamil_name AS category_tamil_name
      FROM vegetables v
      JOIN categories c ON c.id = v.category_id
      ORDER BY c.sort_order ASC, v.id DESC
    `).all();
    return res.json({ vegetables });
  });

  router.post('/vegetables', (req, res) => {
    const {
      name,
      tamilName,
      categoryId,
      description,
      imageUrl,
      imageStorageKey = null,
      price250g,
      price500g,
      price1kg,
      stockGrams,
      lowStockThresholdGrams = 2000,
      cuttingStyle = 'Whole, Chopped, Diced',
      isAvailable = true,
      storageInstructions = 'Keep refrigerated in a breathable bag.'
    } = req.body || {};

    if (!name || !tamilName || !categoryId || !description) {
      return res.status(400).json({ error: 'Vegetable name, Tamil name, category, and description are required.' });
    }
    const p250 = roundInr(price250g);
    const p500 = roundInr(price500g);
    const p1k = roundInr(price1kg);
    const stock = Math.max(0, Math.round(Number(stockGrams ?? 0)));
    if ([p250, p500, p1k].some((p) => Number.isNaN(p) || p < 0)) {
      return res.status(400).json({ error: 'Valid decimal INR prices are required for 250g, 500g, and 1kg.' });
    }

    const cat = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(Number(categoryId));
    if (!cat) {
      return res.status(404).json({ error: 'Selected category does not exist.' });
    }

    const finalImage =
      imageUrl && String(imageUrl).trim()
        ? String(imageUrl).trim()
        : `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" rx="24" fill="#16a34a"/><text x="200" y="155" text-anchor="middle" font-size="80">🥬</text><text x="200" y="250" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#fff">${String(name).slice(0, 24)}</text></svg>`)}`;

    const created = runInTransaction(db, () => {
      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO vegetables (
          category_id, name, tamil_name, description, image_url, image_storage_key,
          price_250g, price_500g, price_1kg, stock_grams, low_stock_threshold_grams,
          cutting_style, is_available, storage_instructions, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        cat.id,
        String(name).trim(),
        String(tamilName).trim(),
        String(description).trim(),
        finalImage,
        imageStorageKey,
        p250,
        p500,
        p1k,
        stock,
        Math.max(250, Math.round(Number(lowStockThresholdGrams || 2000))),
        String(cuttingStyle).trim(),
        isAvailable && stock > 0 ? 1 : isAvailable ? 1 : 0,
        String(storageInstructions).trim(),
        now,
        now
      );
      const id = Number(info.lastInsertRowid);

      db.prepare(`
        INSERT INTO inventory_movements (
          vegetable_id, vegetable_name, movement_type, delta_grams,
          previous_stock_grams, new_stock_grams, note, performed_by, created_at
        ) VALUES (?, ?, 'INITIAL', ?, 0, ?, 'New vegetable added', ?, ?)
      `).run(id, String(name).trim(), stock, stock, req.owner.username, now);

      recordAuditLog(db, {
        action: 'CREATE_VEGETABLE',
        entityType: 'vegetable',
        entityId: id,
        updatedValue: { name, tamilName, category: cat.name, p250, p500, p1k, stockGrams: stock },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });

      return db.prepare(`
        SELECT v.*, c.name AS category_name, c.tamil_name AS category_tamil_name
        FROM vegetables v JOIN categories c ON c.id = v.category_id
        WHERE v.id = ?
      `).get(id);
    });

    return res.status(201).json({ vegetable: created });
  });

  router.put('/vegetables/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Vegetable not found.' });

    const {
      name = prev.name,
      tamilName = prev.tamil_name,
      categoryId = prev.category_id,
      description = prev.description,
      imageUrl = prev.image_url,
      imageStorageKey = prev.image_storage_key,
      cuttingStyle = prev.cutting_style,
      storageInstructions = prev.storage_instructions,
      isAvailable = Boolean(prev.is_available),
      lowStockThresholdGrams = prev.low_stock_threshold_grams,
      stockGrams
    } = req.body || {};

    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(Number(categoryId));
    if (!cat) return res.status(404).json({ error: 'Target category does not exist.' });

    const nextStock = stockGrams !== undefined ? Math.max(0, Math.round(Number(stockGrams))) : prev.stock_grams;
    const now = new Date().toISOString();

    const updated = runInTransaction(db, () => {
      db.prepare(`
        UPDATE vegetables
        SET category_id = ?, name = ?, tamil_name = ?, description = ?,
            image_url = ?, image_storage_key = ?, cutting_style = ?,
            storage_instructions = ?, is_available = ?, low_stock_threshold_grams = ?,
            stock_grams = ?, updated_at = ?
        WHERE id = ?
      `).run(
        cat.id,
        String(name).trim(),
        String(tamilName).trim(),
        String(description).trim(),
        String(imageUrl).trim(),
        imageStorageKey,
        String(cuttingStyle).trim(),
        String(storageInstructions).trim(),
        isAvailable ? 1 : 0,
        Math.max(250, Math.round(Number(lowStockThresholdGrams))),
        nextStock,
        now,
        id
      );

      if (nextStock !== prev.stock_grams) {
        db.prepare(`
          INSERT INTO inventory_movements (
            vegetable_id, vegetable_name, movement_type, delta_grams,
            previous_stock_grams, new_stock_grams, note, performed_by, created_at
          ) VALUES (?, ?, 'CORRECTION', ?, ?, ?, 'Updated via product editor', ?, ?)
        `).run(id, String(name).trim(), nextStock - prev.stock_grams, prev.stock_grams, nextStock, req.owner.username, now);
      }

      const nextRow = db.prepare(`
        SELECT v.*, c.name AS category_name, c.tamil_name AS category_tamil_name
        FROM vegetables v JOIN categories c ON c.id = v.category_id
        WHERE v.id = ?
      `).get(id);

      recordAuditLog(db, {
        action: 'UPDATE_VEGETABLE',
        entityType: 'vegetable',
        entityId: id,
        previousValue: {
          name: prev.name,
          tamilName: prev.tamil_name,
          categoryId: prev.category_id,
          isAvailable: Boolean(prev.is_available),
          stockGrams: prev.stock_grams,
          cuttingStyle: prev.cutting_style
        },
        updatedValue: {
          name: nextRow.name,
          tamilName: nextRow.tamil_name,
          categoryId: nextRow.category_id,
          isAvailable: Boolean(nextRow.is_available),
          stockGrams: nextRow.stock_grams,
          cuttingStyle: nextRow.cutting_style
        },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });

      return nextRow;
    });

    return res.json({ vegetable: updated });
  });

  router.patch('/vegetables/:id/availability', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Vegetable not found.' });

    const nextAvailable = req.body?.isAvailable !== undefined ? (req.body.isAvailable ? 1 : 0) : prev.is_available ? 0 : 1;
    const now = new Date().toISOString();

    db.prepare('UPDATE vegetables SET is_available = ?, updated_at = ? WHERE id = ?').run(nextAvailable, now, id);
    recordAuditLog(db, {
      action: nextAvailable ? 'ENABLE_VEGETABLE' : 'DISABLE_VEGETABLE',
      entityType: 'vegetable',
      entityId: id,
      previousValue: { name: prev.name, isAvailable: Boolean(prev.is_available) },
      updatedValue: { name: prev.name, isAvailable: Boolean(nextAvailable) },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });

    const vegetable = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    return res.json({ vegetable });
  });

  router.delete('/vegetables/:id', async (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Vegetable not found.' });

    runInTransaction(db, () => {
      db.prepare('DELETE FROM vegetables WHERE id = ?').run(id);
      recalculateComboPrices(db);
      recordAuditLog(db, {
        action: 'DELETE_VEGETABLE',
        entityType: 'vegetable',
        entityId: id,
        previousValue: { name: prev.name, tamilName: prev.tamil_name, categoryId: prev.category_id },
        updatedValue: null,
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
    });

    if (prev.image_storage_key) {
      await storageService.deleteImage(prev.image_storage_key);
    }

    return res.json({ success: true });
  });

  // 3. Dynamic Price Management
  router.patch('/prices/:vegetableId', (req, res) => {
    const id = Number(req.params.vegetableId);
    const prev = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Vegetable not found.' });

    const next250 = req.body?.price250g !== undefined ? roundInr(req.body.price250g) : prev.price_250g;
    const next500 = req.body?.price500g !== undefined ? roundInr(req.body.price500g) : prev.price_500g;
    const next1kg = req.body?.price1kg !== undefined ? roundInr(req.body.price1kg) : prev.price_1kg;
    const reason = String(req.body?.reason || '').trim();

    if ([next250, next500, next1kg].some((v) => Number.isNaN(v) || v < 0)) {
      return res.status(400).json({ error: 'All prices must be valid non-negative numbers.' });
    }

    const updated = runInTransaction(db, () => {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE vegetables
        SET price_250g = ?, price_500g = ?, price_1kg = ?, updated_at = ?
        WHERE id = ?
      `).run(next250, next500, next1kg, now, id);

      const insertHist = db.prepare(`
        INSERT INTO price_history (vegetable_id, vegetable_name, pack_size, previous_price, new_price, changed_by, reason, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      if (next250 !== prev.price_250g) {
        insertHist.run(id, prev.name, '250g', prev.price_250g, next250, req.owner.username, reason, now);
      }
      if (next500 !== prev.price_500g) {
        insertHist.run(id, prev.name, '500g', prev.price_500g, next500, req.owner.username, reason, now);
      }
      if (next1kg !== prev.price_1kg) {
        insertHist.run(id, prev.name, '1kg', prev.price_1kg, next1kg, req.owner.username, reason, now);
      }

      // Dynamically recalculate any ingredient-linked combo pricing for future orders
      recalculateComboPrices(db);

      recordAuditLog(db, {
        action: 'UPDATE_PRICES',
        entityType: 'vegetable_price',
        entityId: id,
        previousValue: { name: prev.name, price250g: prev.price_250g, price500g: prev.price_500g, price1kg: prev.price_1kg },
        updatedValue: { name: prev.name, price250g: next250, price500g: next500, price1kg: next1kg, reason },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });

      return db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
    });

    return res.json({ vegetable: updated });
  });

  router.get('/prices/history', (_req, res) => {
    const history = db.prepare('SELECT * FROM price_history ORDER BY id DESC LIMIT 200').all();
    return res.json({ history });
  });

  // 4. Category Management
  router.get('/categories', (_req, res) => {
    const categories = db.prepare(`
      SELECT c.*, COUNT(v.id) AS product_count
      FROM categories c
      LEFT JOIN vegetables v ON v.category_id = c.id
      GROUP BY c.id
      ORDER BY c.sort_order ASC, c.id ASC
    `).all();
    return res.json({ categories });
  });

  router.post('/categories', (req, res) => {
    const { name, tamilName, description = '', isActive = true } = req.body || {};
    if (!name || !tamilName) {
      return res.status(400).json({ error: 'Category name and Tamil name are required.' });
    }
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
    const baseSlug = slugify(name);
    const slugExists = db.prepare('SELECT id FROM categories WHERE slug = ?').get(baseSlug);
    const slug = slugExists ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;
    const now = new Date().toISOString();

    const info = db.prepare(`
      INSERT INTO categories (slug, name, tamil_name, description, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(slug, String(name).trim(), String(tamilName).trim(), String(description).trim(), maxOrder + 1, isActive ? 1 : 0, now, now);

    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(info.lastInsertRowid));
    recordAuditLog(db, {
      action: 'CREATE_CATEGORY',
      entityType: 'category',
      entityId: category.id,
      updatedValue: { name: category.name, tamilName: category.tamil_name, isActive: Boolean(category.is_active) },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });

    return res.status(201).json({ category });
  });

  router.put('/categories/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Category not found.' });

    const {
      name = prev.name,
      tamilName = prev.tamil_name,
      description = prev.description,
      isActive = Boolean(prev.is_active)
    } = req.body || {};

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE categories SET name = ?, tamil_name = ?, description = ?, is_active = ?, updated_at = ? WHERE id = ?
    `).run(String(name).trim(), String(tamilName).trim(), String(description).trim(), isActive ? 1 : 0, now, id);

    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    recordAuditLog(db, {
      action: 'UPDATE_CATEGORY',
      entityType: 'category',
      entityId: id,
      previousValue: { name: prev.name, tamilName: prev.tamil_name, isActive: Boolean(prev.is_active) },
      updatedValue: { name: category.name, tamilName: category.tamil_name, isActive: Boolean(category.is_active) },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });

    return res.json({ category });
  });

  router.patch('/categories/reorder', (req, res) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds.map(Number) : [];
    if (orderedIds.length === 0) {
      return res.status(400).json({ error: 'orderedIds array is required.' });
    }
    const now = new Date().toISOString();
    runInTransaction(db, () => {
      const stmt = db.prepare('UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ?');
      orderedIds.forEach((catId, index) => {
        stmt.run(index + 1, now, catId);
      });
      recordAuditLog(db, {
        action: 'REORDER_CATEGORIES',
        entityType: 'category',
        updatedValue: { orderedIds },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
    });
    const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
    return res.json({ categories });
  });

  router.post('/categories/:id/move-products', (req, res) => {
    const targetCategoryId = Number(req.params.id);
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(targetCategoryId);
    if (!cat) return res.status(404).json({ error: 'Target category not found.' });

    const vegetableIds = Array.isArray(req.body?.vegetableIds) ? req.body.vegetableIds.map(Number) : [];
    if (vegetableIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one vegetable to move.' });
    }

    const now = new Date().toISOString();
    runInTransaction(db, () => {
      const stmt = db.prepare('UPDATE vegetables SET category_id = ?, updated_at = ? WHERE id = ?');
      for (const vid of vegetableIds) {
        stmt.run(targetCategoryId, now, vid);
      }
      recordAuditLog(db, {
        action: 'MOVE_PRODUCTS_CATEGORY',
        entityType: 'category',
        entityId: targetCategoryId,
        updatedValue: { targetCategory: cat.name, vegetableIds },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
    });
    return res.json({ success: true });
  });

  // 5. Image Upload & Management
  router.get('/images', (_req, res) => {
    const images = db.prepare('SELECT * FROM product_images ORDER BY id DESC LIMIT 100').all();
    return res.json({ images });
  });

  router.post('/images/upload', upload.single('image'), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No image file provided.' });
      }
      const folder = req.body?.folder === 'combos' ? 'combos' : 'products';
      const saved = await storageService.saveImage({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        folder
      });
      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO product_images (entity_type, entity_id, storage_provider, storage_key, url, mime_type, size_bytes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        folder === 'combos' ? 'combo' : 'vegetable',
        Number(req.body?.entityId || 0),
        saved.provider,
        saved.storageKey,
        saved.url,
        saved.mimeType,
        saved.sizeBytes,
        now
      );
      recordAuditLog(db, {
        action: 'UPLOAD_IMAGE',
        entityType: 'image',
        entityId: info.lastInsertRowid,
        updatedValue: { url: saved.url, mimeType: saved.mimeType, sizeBytes: saved.sizeBytes },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
      return res.status(201).json({
        image: {
          id: Number(info.lastInsertRowid),
          ...saved
        }
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.delete('/images/:id', async (req, res) => {
    const id = Number(req.params.id);
    const img = db.prepare('SELECT * FROM product_images WHERE id = ?').get(id);
    if (!img) return res.status(404).json({ error: 'Image record not found.' });
    if (img.storage_key) {
      await storageService.deleteImage(img.storage_key);
    }
    db.prepare('DELETE FROM product_images WHERE id = ?').run(id);
    recordAuditLog(db, {
      action: 'DELETE_IMAGE',
      entityType: 'image',
      entityId: id,
      previousValue: { url: img.url, storageKey: img.storage_key },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true });
  });

  // 6. Stock & Inventory Control
  router.get('/inventory', (_req, res) => {
    const items = db.prepare(`
      SELECT v.id, v.name, v.tamil_name, v.stock_grams, v.low_stock_threshold_grams, v.is_available, c.name AS category_name
      FROM vegetables v
      JOIN categories c ON c.id = v.category_id
      ORDER BY v.stock_grams ASC, v.name ASC
    `).all();
    const movements = db.prepare('SELECT * FROM inventory_movements ORDER BY id DESC LIMIT 200').all();
    const autoDeduct = db.prepare("SELECT value FROM store_settings WHERE key = 'auto_deduct_stock'").get();
    return res.json({
      items,
      lowStockItems: items.filter((i) => i.stock_grams > 0 && i.stock_grams <= i.low_stock_threshold_grams),
      outOfStockItems: items.filter((i) => i.stock_grams <= 0 || !i.is_available),
      movements,
      autoDeductStock: !autoDeduct || autoDeduct.value === 'true'
    });
  });

  router.post('/inventory/:vegetableId/adjust', (req, res) => {
    const id = Number(req.params.vegetableId);
    const { mode = 'RESTOCK', amountGrams, note = '' } = req.body || {};

    try {
      const updated = runInTransaction(db, () => {
        const prev = db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
        if (!prev) {
          const e = new Error('Vegetable not found.');
          e.statusCode = 404;
          throw e;
        }

        const grams = Math.round(Number(amountGrams || 0));
        let newStock = prev.stock_grams;
        let nextAvailable = prev.is_available;
        let movementType = 'CORRECTION';

        if (mode === 'RESTOCK') {
          if (grams <= 0) throw new Error('Restock amount must be greater than 0g.');
          newStock = prev.stock_grams + grams;
          nextAvailable = 1;
          movementType = 'RESTOCK';
        } else if (mode === 'CORRECTION') {
          if (grams < 0) throw new Error('Stock quantity cannot be negative.');
          newStock = grams;
          nextAvailable = newStock > 0 ? prev.is_available : 0;
          movementType = 'CORRECTION';
        } else if (mode === 'MARK_OUT_OF_STOCK') {
          newStock = 0;
          nextAvailable = 0;
          movementType = 'MARK_OUT_OF_STOCK';
        } else {
          throw new Error('Invalid inventory adjustment mode.');
        }

        const now = new Date().toISOString();
        db.prepare('UPDATE vegetables SET stock_grams = ?, is_available = ?, updated_at = ? WHERE id = ?').run(
          newStock,
          nextAvailable,
          now,
          id
        );

        db.prepare(`
          INSERT INTO inventory_movements (
            vegetable_id, vegetable_name, movement_type, delta_grams,
            previous_stock_grams, new_stock_grams, note, performed_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          prev.name,
          movementType,
          newStock - prev.stock_grams,
          prev.stock_grams,
          newStock,
          String(note).trim(),
          req.owner.username,
          now
        );

        recordAuditLog(db, {
          action: `INVENTORY_${movementType}`,
          entityType: 'inventory',
          entityId: id,
          previousValue: { name: prev.name, stockGrams: prev.stock_grams, isAvailable: Boolean(prev.is_available) },
          updatedValue: { name: prev.name, stockGrams: newStock, isAvailable: Boolean(nextAvailable), note },
          performedBy: req.owner.username,
          ipAddress: req.ip
        });

        return db.prepare('SELECT * FROM vegetables WHERE id = ?').get(id);
      });

      return res.json({ vegetable: updated });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
  });

  router.patch('/inventory/settings/auto-deduct', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const prevRow = db.prepare("SELECT value FROM store_settings WHERE key = 'auto_deduct_stock'").get();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO store_settings (key, value, updated_at) VALUES ('auto_deduct_stock', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(enabled ? 'true' : 'false', now);

    recordAuditLog(db, {
      action: 'TOGGLE_AUTO_DEDUCT_STOCK',
      entityType: 'store_settings',
      entityId: 'auto_deduct_stock',
      previousValue: { autoDeductStock: prevRow ? prevRow.value === 'true' : true },
      updatedValue: { autoDeductStock: enabled },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });

    return res.json({ autoDeductStock: enabled });
  });

  // 7. Combo & Six-Day Weekly Pack Management
  router.get('/combos', (_req, res) => {
    const rows = db.prepare('SELECT * FROM combos ORDER BY id DESC').all();
    const combos = rows.map((c) => getComboWithItems(db, c.id));
    return res.json({ combos });
  });

  router.post('/combos', (req, res) => {
    const {
      name,
      tamilName,
      description = '',
      imageUrl,
      imageStorageKey = null,
      pricingRule = 'SUM_DISCOUNT',
      ruleValue = 10,
      fixedPrice = 0,
      isSeasonal = false,
      seasonTag = '',
      isActive = true,
      items = []
    } = req.body || {};

    if (!name || !tamilName || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Combo name, Tamil name, and at least one ingredient are required.' });
    }

    const finalImage =
      imageUrl && String(imageUrl).trim()
        ? String(imageUrl).trim()
        : `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" rx="24" fill="#0d9488"/><text x="200" y="155" text-anchor="middle" font-size="80">🧺</text><text x="200" y="250" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#fff">${String(name).slice(0, 22)}</text></svg>`)}`;

    const combo = runInTransaction(db, () => {
      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO combos (name, tamil_name, description, image_url, image_storage_key, pricing_rule, rule_value, price, is_seasonal, season_tag, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(name).trim(),
        String(tamilName).trim(),
        String(description).trim(),
        finalImage,
        imageStorageKey,
        pricingRule,
        Number(ruleValue || 0),
        roundInr(fixedPrice || 0),
        isSeasonal ? 1 : 0,
        String(seasonTag || '').trim(),
        isActive ? 1 : 0,
        now,
        now
      );
      const comboId = Number(info.lastInsertRowid);
      const insItem = db.prepare('INSERT INTO combo_items (combo_id, vegetable_id, pack_size, quantity) VALUES (?, ?, ?, ?)');
      for (const it of items) {
        insItem.run(comboId, Number(it.vegetableId), it.packSize, Math.max(1, Number(it.quantity || 1)));
      }
      recalculateComboPrices(db, comboId);
      const created = getComboWithItems(db, comboId);
      recordAuditLog(db, {
        action: 'CREATE_COMBO',
        entityType: 'combo',
        entityId: comboId,
        updatedValue: { name: created.name, price: created.price, pricingRule, itemsCount: items.length },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
      return created;
    });

    return res.status(201).json({ combo });
  });

  router.put('/combos/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = getComboWithItems(db, id);
    if (!prev) return res.status(404).json({ error: 'Combo not found.' });

    const {
      name = prev.name,
      tamilName = prev.tamil_name,
      description = prev.description,
      imageUrl = prev.image_url,
      imageStorageKey = prev.image_storage_key,
      pricingRule = prev.pricing_rule,
      ruleValue = prev.rule_value,
      fixedPrice = prev.price,
      isSeasonal = Boolean(prev.is_seasonal),
      seasonTag = prev.season_tag,
      isActive = Boolean(prev.is_active),
      items
    } = req.body || {};

    const updated = runInTransaction(db, () => {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE combos
        SET name = ?, tamil_name = ?, description = ?, image_url = ?, image_storage_key = ?,
            pricing_rule = ?, rule_value = ?, price = ?, is_seasonal = ?, season_tag = ?,
            is_active = ?, updated_at = ?
        WHERE id = ?
      `).run(
        String(name).trim(),
        String(tamilName).trim(),
        String(description).trim(),
        String(imageUrl).trim(),
        imageStorageKey,
        pricingRule,
        Number(ruleValue || 0),
        roundInr(fixedPrice || 0),
        isSeasonal ? 1 : 0,
        String(seasonTag || '').trim(),
        isActive ? 1 : 0,
        now,
        id
      );

      if (Array.isArray(items) && items.length > 0) {
        db.prepare('DELETE FROM combo_items WHERE combo_id = ?').run(id);
        const insItem = db.prepare('INSERT INTO combo_items (combo_id, vegetable_id, pack_size, quantity) VALUES (?, ?, ?, ?)');
        for (const it of items) {
          insItem.run(id, Number(it.vegetableId), it.packSize, Math.max(1, Number(it.quantity || 1)));
        }
      }

      recalculateComboPrices(db, id);
      const nextCombo = getComboWithItems(db, id);
      recordAuditLog(db, {
        action: 'UPDATE_COMBO',
        entityType: 'combo',
        entityId: id,
        previousValue: { name: prev.name, price: prev.price, isActive: Boolean(prev.is_active) },
        updatedValue: { name: nextCombo.name, price: nextCombo.price, isActive: Boolean(nextCombo.is_active) },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
      return nextCombo;
    });

    return res.json({ combo: updated });
  });

  router.delete('/combos/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM combos WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Combo not found.' });
    db.prepare('DELETE FROM combos WHERE id = ?').run(id);
    recordAuditLog(db, {
      action: 'DELETE_COMBO',
      entityType: 'combo',
      entityId: id,
      previousValue: { name: prev.name, price: prev.price },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true });
  });

  router.get('/weekly-schedule', (_req, res) => {
    const schedule = db.prepare(`
      SELECT ws.*, c.name AS combo_name, c.tamil_name AS combo_tamil_name, c.price AS combo_price
      FROM weekly_schedule ws
      LEFT JOIN combos c ON c.id = ws.combo_id
      ORDER BY ws.day_of_week ASC
    `).all();
    return res.json({ schedule });
  });

  router.put('/weekly-schedule', (req, res) => {
    const days = Array.isArray(req.body?.schedule) ? req.body.schedule : [];
    if (days.length === 0) return res.status(400).json({ error: 'Schedule entries are required.' });

    const prev = db.prepare('SELECT * FROM weekly_schedule ORDER BY day_of_week ASC').all();
    const now = new Date().toISOString();
    runInTransaction(db, () => {
      const stmt = db.prepare(`
        UPDATE weekly_schedule
        SET combo_id = ?, custom_notes = ?, is_active = ?, updated_at = ?
        WHERE day_of_week = ?
      `);
      for (const d of days) {
        stmt.run(d.comboId ? Number(d.comboId) : null, String(d.customNotes || '').trim(), d.isActive ? 1 : 0, now, Number(d.dayOfWeek));
      }
      recordAuditLog(db, {
        action: 'UPDATE_WEEKLY_SCHEDULE',
        entityType: 'weekly_schedule',
        previousValue: prev.map((p) => ({ day: p.day_name, comboId: p.combo_id, active: Boolean(p.is_active) })),
        updatedValue: days,
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
    });

    const schedule = db.prepare(`
      SELECT ws.*, c.name AS combo_name, c.tamil_name AS combo_tamil_name, c.price AS combo_price
      FROM weekly_schedule ws
      LEFT JOIN combos c ON c.id = ws.combo_id
      ORDER BY ws.day_of_week ASC
    `).all();
    return res.json({ schedule });
  });

  // 8. Offers & Discounts Management
  router.get('/offers', (_req, res) => {
    const offers = db.prepare('SELECT * FROM offers ORDER BY id DESC').all();
    return res.json({ offers });
  });

  router.post('/offers', (req, res) => {
    const {
      title,
      tamilTitle = '',
      description = '',
      offerType = 'PERCENTAGE',
      discountValue,
      minOrderAmount = 0,
      maxDiscountAmount = null,
      couponCode = null,
      targetComboId = null,
      startDate,
      endDate,
      isActive = true
    } = req.body || {};

    if (!title || discountValue === undefined || !startDate || !endDate) {
      return res.status(400).json({ error: 'Title, discount value, start date, and end date are required.' });
    }
    const cleanCode = couponCode ? String(couponCode).trim().toUpperCase() : null;
    const now = new Date().toISOString();
    try {
      const info = db.prepare(`
        INSERT INTO offers (
          title, tamil_title, description, offer_type, discount_value,
          min_order_amount, max_discount_amount, coupon_code, target_combo_id,
          start_date, end_date, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(title).trim(),
        String(tamilTitle).trim(),
        String(description).trim(),
        offerType,
        roundInr(discountValue),
        roundInr(minOrderAmount || 0),
        maxDiscountAmount !== null && maxDiscountAmount !== '' ? roundInr(maxDiscountAmount) : null,
        cleanCode,
        targetComboId ? Number(targetComboId) : null,
        startDate,
        endDate,
        isActive ? 1 : 0,
        now,
        now
      );
      const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(info.lastInsertRowid));
      recordAuditLog(db, {
        action: 'CREATE_OFFER',
        entityType: 'offer',
        entityId: offer.id,
        updatedValue: { title: offer.title, couponCode: offer.coupon_code, discountValue: offer.discount_value },
        performedBy: req.owner.username,
        ipAddress: req.ip
      });
      return res.status(201).json({ offer });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.put('/offers/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Offer not found.' });

    const {
      title = prev.title,
      tamilTitle = prev.tamil_title,
      description = prev.description,
      offerType = prev.offer_type,
      discountValue = prev.discount_value,
      minOrderAmount = prev.min_order_amount,
      maxDiscountAmount = prev.max_discount_amount,
      couponCode = prev.coupon_code,
      targetComboId = prev.target_combo_id,
      startDate = prev.start_date,
      endDate = prev.end_date,
      isActive = Boolean(prev.is_active)
    } = req.body || {};

    const now = new Date().toISOString();
    const cleanCode = couponCode ? String(couponCode).trim().toUpperCase() : null;
    db.prepare(`
      UPDATE offers
      SET title = ?, tamil_title = ?, description = ?, offer_type = ?, discount_value = ?,
          min_order_amount = ?, max_discount_amount = ?, coupon_code = ?, target_combo_id = ?,
          start_date = ?, end_date = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(
      String(title).trim(),
      String(tamilTitle).trim(),
      String(description).trim(),
      offerType,
      roundInr(discountValue),
      roundInr(minOrderAmount || 0),
      maxDiscountAmount !== null && maxDiscountAmount !== '' ? roundInr(maxDiscountAmount) : null,
      cleanCode,
      targetComboId ? Number(targetComboId) : null,
      startDate,
      endDate,
      isActive ? 1 : 0,
      now,
      id
    );

    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    recordAuditLog(db, {
      action: 'UPDATE_OFFER',
      entityType: 'offer',
      entityId: id,
      previousValue: { title: prev.title, discountValue: prev.discount_value, isActive: Boolean(prev.is_active) },
      updatedValue: { title: offer.title, discountValue: offer.discount_value, isActive: Boolean(offer.is_active) },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ offer });
  });

  router.patch('/offers/:id/toggle', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Offer not found.' });
    const next = prev.is_active ? 0 : 1;
    db.prepare('UPDATE offers SET is_active = ?, updated_at = ? WHERE id = ?').run(next, new Date().toISOString(), id);
    recordAuditLog(db, {
      action: next ? 'ACTIVATE_OFFER' : 'DEACTIVATE_OFFER',
      entityType: 'offer',
      entityId: id,
      previousValue: { title: prev.title, isActive: Boolean(prev.is_active) },
      updatedValue: { title: prev.title, isActive: Boolean(next) },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ offer: db.prepare('SELECT * FROM offers WHERE id = ?').get(id) });
  });

  router.delete('/offers/:id', (req, res) => {
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    if (!prev) return res.status(404).json({ error: 'Offer not found.' });
    db.prepare('DELETE FROM offers WHERE id = ?').run(id);
    recordAuditLog(db, {
      action: 'DELETE_OFFER',
      entityType: 'offer',
      entityId: id,
      previousValue: { title: prev.title, couponCode: prev.coupon_code },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true });
  });

  // 9. Orders Management (Owner-only visibility into all customer orders)
  router.get('/orders', (_req, res) => {
    const rows = db.prepare('SELECT id FROM orders ORDER BY created_at DESC LIMIT 200').all();
    const orders = rows.map((r) => getOrderById(db, r.id));
    return res.json({ orders });
  });

  router.patch('/orders/:orderId/status', (req, res) => {
    const { orderId } = req.params;
    const { status } = req.body || {};
    const allowed = ['CONFIRMED', 'PACKING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid order status.' });
    }
    const prev = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!prev) return res.status(404).json({ error: 'Order not found.' });

    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
    recordAuditLog(db, {
      action: 'UPDATE_ORDER_STATUS',
      entityType: 'order',
      entityId: orderId,
      previousValue: { status: prev.status },
      updatedValue: { status },
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ order: getOrderById(db, orderId) });
  });

  // 10. Full Audit Log History
  router.get('/audit-logs', (_req, res) => {
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300').all();
    return res.json({ logs });
  });

  return router;
}
