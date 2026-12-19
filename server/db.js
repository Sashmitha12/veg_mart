import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { generateRecoveryCodes, generateTotpSecret, hashPassword } from './security.js';

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initializeSchema(db);
  return db;
}

function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner_account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      recovery_code_hashes TEXT NOT NULL DEFAULT '[]',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS owner_sessions (
      id TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES owner_account(id) ON DELETE CASCADE,
      two_factor_verified INTEGER NOT NULL DEFAULT 0,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      tamil_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vegetables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      tamil_name TEXT NOT NULL,
      description TEXT NOT NULL,
      image_url TEXT NOT NULL,
      image_storage_key TEXT,
      price_250g REAL NOT NULL CHECK (price_250g >= 0),
      price_500g REAL NOT NULL CHECK (price_500g >= 0),
      price_1kg REAL NOT NULL CHECK (price_1kg >= 0),
      stock_grams INTEGER NOT NULL DEFAULT 0 CHECK (stock_grams >= 0),
      low_stock_threshold_grams INTEGER NOT NULL DEFAULT 2000,
      cutting_style TEXT NOT NULL DEFAULT 'Whole, Chopped, Diced',
      is_available INTEGER NOT NULL DEFAULT 1,
      storage_instructions TEXT NOT NULL DEFAULT 'Keep refrigerated in a breathable bag.',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      storage_provider TEXT NOT NULL,
      storage_key TEXT,
      url TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vegetable_id INTEGER NOT NULL REFERENCES vegetables(id) ON DELETE CASCADE,
      vegetable_name TEXT NOT NULL,
      pack_size TEXT NOT NULL CHECK (pack_size IN ('250g', '500g', '1kg')),
      previous_price REAL NOT NULL,
      new_price REAL NOT NULL,
      changed_by TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vegetable_id INTEGER NOT NULL REFERENCES vegetables(id) ON DELETE CASCADE,
      vegetable_name TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      delta_grams INTEGER NOT NULL,
      previous_stock_grams INTEGER NOT NULL,
      new_stock_grams INTEGER NOT NULL,
      reference_id TEXT,
      note TEXT NOT NULL DEFAULT '',
      performed_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS combos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tamil_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      image_storage_key TEXT,
      pricing_rule TEXT NOT NULL DEFAULT 'SUM_DISCOUNT' CHECK (pricing_rule IN ('FIXED', 'SUM_DISCOUNT', 'SUM_MARKUP')),
      rule_value REAL NOT NULL DEFAULT 10,
      price REAL NOT NULL CHECK (price >= 0),
      is_seasonal INTEGER NOT NULL DEFAULT 0,
      season_tag TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS combo_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      combo_id INTEGER NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
      vegetable_id INTEGER NOT NULL REFERENCES vegetables(id) ON DELETE CASCADE,
      pack_size TEXT NOT NULL CHECK (pack_size IN ('250g', '500g', '1kg')),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0)
    );

    CREATE TABLE IF NOT EXISTS weekly_schedule (
      day_of_week INTEGER PRIMARY KEY CHECK (day_of_week BETWEEN 1 AND 6),
      day_name TEXT NOT NULL,
      day_tamil_name TEXT NOT NULL,
      combo_id INTEGER REFERENCES combos(id) ON DELETE SET NULL,
      custom_notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      tamil_title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      offer_type TEXT NOT NULL CHECK (offer_type IN ('PERCENTAGE', 'FIXED', 'COMBO_SPECIAL')),
      discount_value REAL NOT NULL CHECK (discount_value >= 0),
      min_order_amount REAL NOT NULL DEFAULT 0,
      max_discount_amount REAL,
      coupon_code TEXT UNIQUE,
      target_combo_id INTEGER REFERENCES combos(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS carts (
      id TEXT PRIMARY KEY,
      coupon_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL CHECK (item_type IN ('vegetable', 'combo')),
      vegetable_id INTEGER REFERENCES vegetables(id) ON DELETE CASCADE,
      combo_id INTEGER REFERENCES combos(id) ON DELETE CASCADE,
      pack_size TEXT CHECK (pack_size IN ('250g', '500g', '1kg')),
      cutting_style TEXT NOT NULL DEFAULT 'Whole',
      quantity INTEGER NOT NULL CHECK (quantity > 0)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer_token TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      delivery_address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'CONFIRMED',
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      applied_offer_title TEXT,
      applied_coupon_code TEXT,
      total_amount REAL NOT NULL,
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL CHECK (item_type IN ('vegetable', 'combo')),
      item_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      item_tamil_name TEXT NOT NULL,
      pack_size TEXT,
      cutting_style TEXT,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      line_total REAL NOT NULL,
      combo_snapshot_json TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      previous_value TEXT,
      updated_value TEXT,
      performed_by TEXT NOT NULL,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if connection already rolled back
    }
    throw err;
  }
}

export function recordAuditLog(db, { action, entityType, entityId = null, previousValue = null, updatedValue = null, performedBy, ipAddress = null }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO audit_logs (action, entity_type, entity_id, previous_value, updated_value, performed_by, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    action,
    entityType,
    entityId !== null && entityId !== undefined ? String(entityId) : null,
    previousValue !== null && previousValue !== undefined ? JSON.stringify(previousValue) : null,
    updatedValue !== null && updatedValue !== undefined ? JSON.stringify(updatedValue) : null,
    performedBy,
    ipAddress,
    now
  );
}

export function bootstrapOwnerAccount(db, { bootstrapFilePath, initialPasswordOverride } = {}) {
  const existing = db.prepare('SELECT id, username, email FROM owner_account WHERE id = 1').get();
  if (existing) return null;

  const username = process.env.OWNER_USERNAME || 'shopowner';
  const email = process.env.OWNER_EMAIL || 'owner@freshvegmart.local';
  const displayName = process.env.OWNER_DISPLAY_NAME || 'Shop Owner';
  const envPass = initialPasswordOverride || process.env.OWNER_INITIAL_PASSWORD;
  const generatedPass = envPass || `VegOwner#${crypto.randomBytes(6).toString('hex')}`;
  const { plain: recoveryCodes, hashes: recoveryHashes } = generateRecoveryCodes(6);
  const totpSecret = generateTotpSecret();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO owner_account (id, username, email, display_name, password_hash, totp_secret, totp_enabled, recovery_code_hashes, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    username,
    email,
    displayName,
    hashPassword(generatedPass),
    totpSecret,
    JSON.stringify(recoveryHashes),
    now
  );

  if (bootstrapFilePath) {
    fs.mkdirSync(path.dirname(bootstrapFilePath), { recursive: true });
    const content = [
      'FRESH VEG MART - ONE-TIME OWNER BOOTSTRAP CREDENTIALS',
      '======================================================',
      `Username: ${username}`,
      `Email:    ${email}`,
      `Password: ${generatedPass}`,
      '',
      'Recovery Codes (keep safe for password recovery):',
      ...recoveryCodes.map((c, i) => `  ${i + 1}. ${c}`),
      '',
      'IMPORTANT: Log in at /admin/login, change your password, and enable 2FA in Security Settings.'
    ].join('\n');
    fs.writeFileSync(bootstrapFilePath, content, { encoding: 'utf8' });
  }

  return { username, email, recoveryCodes };
}

function resolveSeedImageUrl(slug, fallbackEmoji, bg1, bg2, label) {
  const realDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'uploads/real');
  for (const ext of ['.jpg', '.png', '.webp']) {
    if (fs.existsSync(path.join(realDir, `${slug}${ext}`))) {
      return `/media/real/${slug}${ext}`;
    }
  }
  return makeVegSvgDataUri(fallbackEmoji, bg1, bg2, label);
}

function makeVegSvgDataUri(emoji, bg1, bg2, label) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="400" height="300" rx="24" fill="url(#g)"/>
    <circle cx="200" cy="135" r="82" fill="rgba(255,255,255,0.22)"/>
    <text x="200" y="160" text-anchor="middle" font-size="96">${emoji}</text>
    <text x="200" y="262" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="22" fill="#ffffff">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function seedInitialCatalog(db) {
  const now = new Date().toISOString();

  // Settings
  const upsertSetting = db.prepare(`
    INSERT INTO store_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO NOTHING
  `);
  upsertSetting.run('auto_deduct_stock', 'true', now);
  upsertSetting.run('store_name', 'Namma Fresh Veg Mart', now);
  upsertSetting.run('store_tamil_name', 'நம்ம ஃபிரெஷ் காய்கறி கடை', now);

  const catCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  if (catCount > 0) return;

  const categories = [
    { slug: 'daily-essentials', name: 'Daily Essentials', tamil_name: 'அன்றாட காய்கறிகள்', description: 'Everyday cooking staples picked fresh every morning', sort_order: 1 },
    { slug: 'greens-herbs', name: 'Greens & Herbs', tamil_name: 'கீரைகள் & இலைகள்', description: 'Fresh farm greens, curry leaves, and aromatic herbs', sort_order: 2 },
    { slug: 'roots-tubers', name: 'Roots & Tubers', tamil_name: 'கிழங்கு வகைகள்', description: 'Earthy potatoes, carrots, beetroot, and yam', sort_order: 3 },
    { slug: 'gourds-pods', name: 'Gourds & Beans', tamil_name: 'கொடி & பீன்ஸ் வகைகள்', description: 'Tender gourds, drumstick, beans, and okra', sort_order: 4 },
    { slug: 'exotic-salad', name: 'Salad & Stir-Fry', tamil_name: 'சாலட் & சிறப்பு காய்கள்', description: 'Crisp capsicum, broccoli, cucumber, and sweet corn', sort_order: 5 }
  ];

  const insertCat = db.prepare(`
    INSERT INTO categories (slug, name, tamil_name, description, sort_order, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const catIds = {};
  for (const c of categories) {
    const info = insertCat.run(c.slug, c.name, c.tamil_name, c.description, c.sort_order, now, now);
    catIds[c.slug] = Number(info.lastInsertRowid);
  }

  const vegList = [
    ['daily-essentials', 'Country Tomato', 'நாட்டு தக்காளி', 'Juicy farm-ripe country tomatoes ideal for rasam, sambar, and curries.', '🍅', '#ef4444', '#b91c1c', 12, 22, 42, 25000, 'Whole, Chopped, Puree Ready', 'Store at cool room temperature or refrigerate for up to 5 days.'],
    ['daily-essentials', 'Small Onion (Shallots)', 'சின்ன வெங்காயம்', 'Sweet and pungent sambar shallots sourced from Pollachi farms.', '🧅', '#a855f7', '#7e22ce', 24, 46, 88, 18000, 'Whole, Peeled, Sliced', 'Keep in a dry, ventilated basket away from moisture.'],
    ['daily-essentials', 'Big Onion', 'பெரிய வெங்காயம்', 'Crisp red onions suited for biryani, gravies, and salads.', '🧅', '#ec4899', '#be185d', 11, 20, 38, 30000, 'Whole, Sliced, Finely Chopped', 'Store in a cool, dark, airy wire rack.'],
    ['daily-essentials', 'Green Chilli', 'பச்சை மிளகாய்', 'Fiery tender green chillies for daily tempering and chutneys.', '🌶️', '#16a34a', '#15803d', 18, 34, 65, 6000, 'Whole, Slit, Chopped', 'Wrap in paper towel inside an airtight box in the fridge.'],
    ['greens-herbs', 'Coriander Leaves', 'கொத்தமல்லி', 'Fragrant garden-fresh coriander bunches with tender stems.', '🌿', '#22c55e', '#15803d', 15, 28, 52, 5000, 'Whole Bunch, Cleaned & Chopped', 'Wrap roots in damp cloth and refrigerate.'],
    ['greens-herbs', 'Curry Leaves', 'கறிவேப்பிலை', 'Aromatic native curry leaves harvested at dawn.', '🍃', '#10b981', '#047857', 12, 22, 40, 4000, 'On Stem, Stripped Leaves', 'Store in an airtight container lined with tissue paper.'],
    ['greens-herbs', 'Araikeerai', 'அரைக்கீரை', 'Nutritious tender green amaranth leaves rich in iron.', '🥬', '#16a34a', '#166534', 18, 34, 64, 5500, 'Whole Bunch, Cleaned & Chopped', 'Consume within 2 days; keep chilled in a perforated bag.'],
    ['greens-herbs', 'Mint Leaves', 'புதினா', 'Cooling fresh pudina leaves for chutneys and biryani.', '🌿', '#14b8a6', '#0f766e', 16, 30, 56, 4500, 'On Stem, Plucked Leaves', 'Store wrapped in a slightly damp paper towel in refrigerator.'],
    ['roots-tubers', 'Ooty Carrot', 'ஊட்டி கேரட்', 'Sweet, crunchy orange carrots fresh from the Nilgiris.', '🥕', '#f97316', '#c2410c', 18, 34, 65, 16000, 'Whole, Grated, Diced, Julienne', 'Remove leafy tops and store in crisper drawer.'],
    ['roots-tubers', 'Potato', 'உருளைக்கிழங்கு', 'Thin-skinned Agra potatoes great for roast, mash, and kurma.', '🥔', '#d97706', '#92400e', 12, 22, 42, 28000, 'Whole, Peeled & Cubed, Wedges', 'Store in a cool, dark place; do not refrigerate.'],
    ['roots-tubers', 'Beetroot', 'பீட்ரூட்', 'Deep crimson beetroots packed with natural sweetness.', '🍠', '#be123c', '#881337', 15, 28, 54, 11000, 'Whole, Grated, Diced', 'Refrigerate in a dry produce bag for up to 10 days.'],
    ['roots-tubers', 'Garlic', 'பூண்டு', 'Bold, aromatic hill garlic bulbs with tight cloves.', '🧄', '#cbd5e1', '#64748b', 48, 92, 180, 9000, 'Whole Bulbs, Peeled Cloves', 'Keep in a dry ventilated mesh bag at room temp.'],
    ['gourds-pods', 'Ladies Finger (Okra)', 'வெண்டைக்காய்', 'Tender, snap-fresh okra pods with zero woody ends.', '🫑', '#22c55e', '#166534', 15, 28, 54, 12000, 'Whole, Ring Cut, Fry Cut', 'Keep dry and refrigerate in paper bag; wash only before cooking.'],
    ['gourds-pods', 'Brinjal (Purple)', 'கத்திரிக்காய்', 'Glossy violet brinjals perfect for ennai kathirikai and sambar.', '🍆', '#7c3aed', '#5b21b6', 16, 30, 58, 13500, 'Whole, Quartered, Cubed', 'Store in cool crisper away from direct ice.'],
    ['gourds-pods', 'Drumstick', 'முருங்கைக்காய்', 'Fleshy, aromatic drumsticks ideal for sambar and poriyal.', '🥢', '#65a30d', '#3f6212', 22, 42, 80, 8000, 'Whole, 2-Inch Cut Pieces', 'Wrap in newspaper and refrigerate up to 5 days.'],
    ['gourds-pods', 'French Beans', 'பீன்ஸ்', 'Crisp stringless green beans trimmed for quick stir-fries.', '🫛', '#15803d', '#14532d', 20, 38, 72, 10000, 'Whole, Finely Chopped, Diagonal Cut', 'Keep in breathable bag in vegetable crisper.'],
    ['gourds-pods', 'Snake Gourd', 'புடலங்காய்', 'Tender pale-green snake gourd for kootu and poriyal.', '🥒', '#84cc16', '#4d7c0f', 12, 22, 42, 9500, 'Whole, Half-Moon Sliced, Finely Chopped', 'Refrigerate wrapped loosely in cling film or paper.'],
    ['exotic-salad', 'Green Capsicum', 'குடைமிளகாய் (பச்சை)', 'Crunchy glossy bell peppers for fried rice, chilly dishes, and salads.', '🫑', '#16a34a', '#15803d', 20, 38, 72, 7500, 'Whole, Diced, Julienne Strips', 'Refrigerate dry in crisper drawer for up to a week.'],
    ['exotic-salad', 'Cucumber', 'வெள்ளரிக்காய்', 'Hydrating crisp green cucumbers for raita and fresh salads.', '🥒', '#10b981', '#047857', 12, 22, 40, 14000, 'Whole, Round Sliced, Diced', 'Keep refrigerated at 7-10°C for maximum crunch.'],
    ['exotic-salad', 'Broccoli', 'ப்ரோக்கோலி', 'Fresh green florets harvested cool for steaming, soups, and stir-fries.', '🥦', '#059669', '#065f46', 42, 80, 155, 1500, 'Whole Head, Cut Florets', 'Store unwashed in perforated bag inside fridge; use within 3 days.']
  ];

  const insertVeg = db.prepare(`
    INSERT INTO vegetables (
      category_id, name, tamil_name, description, image_url,
      price_250g, price_500g, price_1kg, stock_grams, low_stock_threshold_grams,
      cutting_style, is_available, storage_instructions, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 2000, ?, 1, ?, ?, ?)
  `);
  const insertMove = db.prepare(`
    INSERT INTO inventory_movements (
      vegetable_id, vegetable_name, movement_type, delta_grams,
      previous_stock_grams, new_stock_grams, note, performed_by, created_at
    ) VALUES (?, ?, 'INITIAL', ?, 0, ?, 'Initial catalogue seed', 'system', ?)
  `);

  const vegIds = {};
  for (const v of vegList) {
    const [catSlug, name, tamilName, desc, emoji, bg1, bg2, p250, p500, p1kg, stockGrams, cutting, storage] = v;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const imgUrl = resolveSeedImageUrl(slug, emoji, bg1, bg2, name);
    const info = insertVeg.run(
      catIds[catSlug], name, tamilName, desc, imgUrl,
      p250, p500, p1kg, stockGrams, cutting, storage, now, now
    );
    const id = Number(info.lastInsertRowid);
    vegIds[name] = id;
    insertMove.run(id, name, stockGrams, stockGrams, now);
  }

  // Seed 3 curated combos (prices dynamically computed from ingredient sum minus discount)
  const insertCombo = db.prepare(`
    INSERT INTO combos (name, tamil_name, description, image_url, pricing_rule, rule_value, price, is_seasonal, season_tag, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const insertComboItem = db.prepare(`
    INSERT INTO combo_items (combo_id, vegetable_id, pack_size, quantity)
    VALUES (?, ?, ?, ?)
  `);

  const sambarComboId = Number(insertCombo.run(
    'South Indian Sambar Pack',
    'சாம்பார் காய்கறி காம்போ',
    'Everything you need for authentic homestyle sambar: shallots, tomato, drumstick, brinjal, carrot, and curry leaves.',
    resolveSeedImageUrl('combo-south-indian-sambar-pack', '🍲', '#ea580c', '#9a3412', 'Sambar Pack'),
    'SUM_DISCOUNT',
    10,
    0,
    0,
    '',
    now,
    now
  ).lastInsertRowid);

  for (const [vName, pack, qty] of [
    ['Small Onion (Shallots)', '250g', 1],
    ['Country Tomato', '500g', 1],
    ['Drumstick', '250g', 1],
    ['Brinjal (Purple)', '250g', 1],
    ['Ooty Carrot', '250g', 1],
    ['Curry Leaves', '250g', 1]
  ]) {
    insertComboItem.run(sambarComboId, vegIds[vName], pack, qty);
  }

  const familyPackId = Number(insertCombo.run(
    'Weekly Family Essentials Box',
    'வாராந்திர குடும்ப காய்கறி பேக்',
    'Full-week kitchen staples including onion, tomato, potato, carrot, okra, beans, coriander, and chillies.',
    resolveSeedImageUrl('combo-weekly-family-essentials-box', '🧺', '#16a34a', '#166534', 'Family Box'),
    'SUM_DISCOUNT',
    12,
    0,
    0,
    '',
    now,
    now
  ).lastInsertRowid);

  for (const [vName, pack, qty] of [
    ['Big Onion', '1kg', 1],
    ['Country Tomato', '1kg', 1],
    ['Potato', '1kg', 1],
    ['Ooty Carrot', '500g', 1],
    ['Ladies Finger (Okra)', '500g', 1],
    ['French Beans', '500g', 1],
    ['Coriander Leaves', '250g', 1],
    ['Green Chilli', '250g', 1]
  ]) {
    insertComboItem.run(familyPackId, vegIds[vName], pack, qty);
  }

  const saladComboId = Number(insertCombo.run(
    'Fresh Salad & Greens Detox Pack',
    'சாலட் & கீரை ஹெல்த் பேக்',
    'Crisp seasonal cucumber, carrot, beetroot, capsicum, broccoli, and mint.',
    resolveSeedImageUrl('combo-fresh-salad-greens-detox-pack', '🥗', '#0d9488', '#115e59', 'Salad Detox'),
    'SUM_DISCOUNT',
    15,
    0,
    1,
    'Summer Fresh',
    now,
    now
  ).lastInsertRowid);

  for (const [vName, pack, qty] of [
    ['Cucumber', '500g', 1],
    ['Ooty Carrot', '500g', 1],
    ['Beetroot', '250g', 1],
    ['Green Capsicum', '250g', 1],
    ['Mint Leaves', '250g', 1]
  ]) {
    insertComboItem.run(saladComboId, vegIds[vName], pack, qty);
  }

  // Recompute initial combo prices from ingredients
  recalculateComboPrices(db);

  // Seed 6-Day Weekly Schedule (Monday - Saturday)
  const days = [
    [1, 'Monday', 'திங்கள்', sambarComboId, 'Fresh morning Sambar harvest special'],
    [2, 'Tuesday', 'செவ்வாய்', familyPackId, 'Mid-week Family Stock-up Pack'],
    [3, 'Wednesday', 'புதன்', saladComboId, 'Wellness Greens & Crunch Wednesday'],
    [4, 'Thursday', 'வியாழன்', sambarComboId, 'Traditional Tamil Lunch Combo'],
    [5, 'Friday', 'வெள்ளி', familyPackId, 'Weekend Prep Bulk Savings'],
    [6, 'Saturday', 'சனி', saladComboId, 'Saturday Detox & Fresh Salad Special']
  ];
  const insertDay = db.prepare(`
    INSERT INTO weekly_schedule (day_of_week, day_name, day_tamil_name, combo_id, custom_notes, is_active, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);
  for (const [dow, dName, dTamil, cId, note] of days) {
    insertDay.run(dow, dName, dTamil, cId, note, now);
  }

  // Seed active offers
  const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const insertOffer = db.prepare(`
    INSERT INTO offers (title, tamil_title, description, offer_type, discount_value, min_order_amount, max_discount_amount, coupon_code, target_combo_id, start_date, end_date, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  insertOffer.run(
    'Fresh Harvest 10% Off',
    'புதிய அறுவடை 10% தள்ளுபடி',
    'Get 10% off on orders of ₹150 or more using code FRESH10.',
    'PERCENTAGE',
    10,
    150,
    100,
    'FRESH10',
    null,
    yesterday,
    nextYear,
    now,
    now
  );
  insertOffer.run(
    'Flat ₹25 Welcome Savings',
    '₹25 உடனடி தள்ளுபடி',
    'Flat ₹25 discount on orders above ₹200 with code VEG25.',
    'FIXED',
    25,
    200,
    25,
    'VEG25',
    null,
    yesterday,
    nextYear,
    now,
    now
  );
  insertOffer.run(
    'Sambar Combo Extra ₹15 Off',
    'சாம்பார் காம்போ ₹15 சிறப்பு தள்ளுபடி',
    'Extra ₹15 off whenever your cart includes the South Indian Sambar Pack.',
    'COMBO_SPECIAL',
    15,
    0,
    15,
    'SAMBAR15',
    sambarComboId,
    yesterday,
    nextYear,
    now,
    now
  );
}

export function packSizeToGrams(packSize) {
  if (packSize === '250g') return 250;
  if (packSize === '500g') return 500;
  if (packSize === '1kg') return 1000;
  throw new Error(`Invalid pack size: ${packSize}`);
}

export function getVegetablePackPrice(veg, packSize) {
  if (packSize === '250g') return Number(veg.price_250g);
  if (packSize === '500g') return Number(veg.price_500g);
  if (packSize === '1kg') return Number(veg.price_1kg);
  throw new Error(`Invalid pack size: ${packSize}`);
}

/**
 * Recalculate combo prices dynamically from current ingredient prices and pricing_rule.
 * Preserves FIXED-priced combos untouched.
 */
export function recalculateComboPrices(db, comboId = null) {
  const combos = comboId
    ? db.prepare('SELECT * FROM combos WHERE id = ?').all(comboId)
    : db.prepare('SELECT * FROM combos').all();

  const itemsStmt = db.prepare(`
    SELECT ci.*, v.price_250g, v.price_500g, v.price_1kg
    FROM combo_items ci
    JOIN vegetables v ON v.id = ci.vegetable_id
    WHERE ci.combo_id = ?
  `);
  const updateStmt = db.prepare('UPDATE combos SET price = ?, updated_at = ? WHERE id = ?');
  const now = new Date().toISOString();

  for (const combo of combos) {
    if (combo.pricing_rule === 'FIXED') continue;
    const items = itemsStmt.all(combo.id);
    let ingredientSum = 0;
    for (const item of items) {
      ingredientSum += getVegetablePackPrice(item, item.pack_size) * item.quantity;
    }
    let computed = ingredientSum;
    if (combo.pricing_rule === 'SUM_DISCOUNT') {
      computed = ingredientSum * (1 - Number(combo.rule_value) / 100);
    } else if (combo.pricing_rule === 'SUM_MARKUP') {
      computed = ingredientSum * (1 + Number(combo.rule_value) / 100);
    }
    computed = Math.max(0, Math.round(computed * 100) / 100);
    updateStmt.run(computed, now, combo.id);
  }
}
