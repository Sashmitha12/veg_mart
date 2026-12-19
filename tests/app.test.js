import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { generateTotpCode } from '../server/security.js';

function createTempApp(initialOwnerPassword = 'TestOwner#2026!') {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vegmart-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const bootstrapFilePath = path.join(tmpDir, 'bootstrap.txt');

  const { app, db, bootstrapInfo } = createApp({
    dbPath,
    uploadsDir,
    bootstrapFilePath,
    initialOwnerPassword,
    serveDist: false
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    db,
    bootstrapInfo,
    cleanup: () => {
      server.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  async fetch(urlPath, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.cookies.size > 0) {
      headers.Cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ');
    }
    const res = await fetch(`${this.baseUrl}${urlPath}`, { ...options, headers });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const k = pair.slice(0, idx).trim();
        const v = decodeURIComponent(pair.slice(idx + 1).trim());
        if (v === '') this.cookies.delete(k);
        else this.cookies.set(k, v);
      }
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
}

test('End-to-end: owner security, dynamic product CRUD, price history, combo repricing, stock concurrency, and customer storefront sync', async () => {
  const ctx = createTempApp('StrongOwnerPass!99');
  try {
    const anon = new CookieClient(ctx.baseUrl);
    const owner = new CookieClient(ctx.baseUrl);
    const customerA = new CookieClient(ctx.baseUrl);
    const customerB = new CookieClient(ctx.baseUrl);

    // 1. Security checks: unauthenticated admin endpoints & public registration blocked
    const unauth = await anon.fetch('/api/admin/overview');
    assert.equal(unauth.status, 401);

    const reg = await anon.fetch('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: 'hacker' }) });
    assert.equal(reg.status, 403);

    const badLogin = await owner.fetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'shopowner', password: 'wrong-password' })
    });
    assert.equal(badLogin.status, 401);

    // Valid owner login
    const goodLogin = await owner.fetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'shopowner', password: 'StrongOwnerPass!99' })
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.data.authenticated, true);

    // 2. Category Management: create new empty category -> not shown on storefront until it has available products
    const catRes = await owner.fetch('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({ name: 'Organic Specials', tamilName: 'இயற்கை காய்கள்' })
    });
    assert.equal(catRes.status, 201);
    const newCatId = catRes.data.category.id;

    let sf = await customerA.fetch('/api/public/storefront');
    assert.equal(sf.data.categories.some((c) => c.id === newCatId), false);

    // 3. Image Upload validation (reject non-image, accept valid PNG)
    const fakeForm = new FormData();
    fakeForm.append('image', new Blob([Buffer.from('not-an-image')], { type: 'image/png' }), 'fake.png');
    const badImg = await owner.fetch('/api/admin/images/upload', { method: 'POST', body: fakeForm });
    assert.equal(badImg.status, 400);

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
    ]);
    const okForm = new FormData();
    okForm.append('image', new Blob([validPng], { type: 'image/png' }), 'ridge.png');
    const okImg = await owner.fetch('/api/admin/images/upload', { method: 'POST', body: okForm });
    assert.equal(okImg.status, 201);
    assert.ok(okImg.data.image.url.startsWith('/media/'));

    // 4. Add New Vegetable -> appears immediately in customer storefront under new category
    const addVegRes = await owner.fetch('/api/admin/vegetables', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Ridge Gourd',
        tamilName: 'பீர்க்கங்காய்',
        categoryId: newCatId,
        description: 'Tender organic ridge gourd',
        imageUrl: okImg.data.image.url,
        imageStorageKey: okImg.data.image.storageKey,
        price250g: 14.5,
        price500g: 28.0,
        price1kg: 54.0,
        stockGrams: 1500,
        cuttingStyle: 'Whole, Peeled & Diced',
        isAvailable: true,
        storageInstructions: 'Keep cool and dry'
      })
    });
    assert.equal(addVegRes.status, 201);
    const ridgeId = addVegRes.data.vegetable.id;

    sf = await customerA.fetch('/api/public/storefront');
    assert.equal(sf.data.categories.some((c) => c.id === newCatId), true);
    const liveVeg = sf.data.vegetables.find((v) => v.id === ridgeId);
    assert.ok(liveVeg);
    assert.equal(liveVeg.price_500g, 28);

    // 5. Customer A adds Ridge Gourd (500g) & places Order #1, plus tests historical price preservation
    await customerA.fetch('/api/public/cart/items', {
      method: 'POST',
      body: JSON.stringify({ itemType: 'vegetable', vegetableId: ridgeId, packSize: '500g', quantity: 1 })
    });
    const order1Res = await customerA.fetch('/api/public/checkout', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Karthik',
        customerPhone: '9876543210',
        deliveryAddress: '12 Anna Nagar, Chennai'
      })
    });
    assert.equal(order1Res.status, 201);
    const order1Id = order1Res.data.order.id;
    assert.equal(order1Res.data.order.total_amount, 28);

    // Privacy check: Customer B must NOT be able to view Customer A's order
    const privacyCheck = await customerB.fetch(`/api/public/orders/${order1Id}`);
    assert.equal(privacyCheck.status, 404);

    // 6. Owner changes price of Ridge Gourd + creates a dynamic combo -> customer cart recalculates, Order #1 stays ₹28!
    const comboRes = await owner.fetch('/api/admin/combos', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Ridge Gourd Combo',
        tamilName: 'பீர்க்கங்காய் காம்போ',
        pricingRule: 'SUM_DISCOUNT',
        ruleValue: 10,
        items: [{ vegetableId: ridgeId, packSize: '500g', quantity: 1 }]
      })
    });
    assert.equal(comboRes.status, 201);
    assert.equal(comboRes.data.combo.price, 25.2); // 28 - 10%

    // Customer B adds 500g Ridge Gourd to cart BEFORE price change
    await customerB.fetch('/api/public/cart/items', {
      method: 'POST',
      body: JSON.stringify({ itemType: 'vegetable', vegetableId: ridgeId, packSize: '500g', quantity: 1 })
    });

    const priceRes = await owner.fetch(`/api/admin/prices/${ridgeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ price250g: 18.25, price500g: 35.5, price1kg: 68.75, reason: 'Supply surge' })
    });
    assert.equal(priceRes.status, 200);

    // Verify customer B's cart recalculated automatically to ₹35.50
    const cartB = await customerB.fetch('/api/public/cart');
    assert.equal(cartB.data.totalAmount, 35.5);

    // Verify dynamic combo recalculated to 35.50 * 0.9 = 31.95
    const combosAfter = await owner.fetch('/api/admin/combos');
    const updatedCombo = combosAfter.data.combos.find((c) => c.id === comboRes.data.combo.id);
    assert.equal(updatedCombo.price, 31.95);

    // Verify Order #1 historical price remained ₹28!
    const order1Check = await customerA.fetch(`/api/public/orders/${order1Id}`);
    assert.equal(order1Check.status, 200);
    assert.equal(order1Check.data.order.total_amount, 28);

    // Verify Price History recorded
    const phRes = await owner.fetch('/api/admin/prices/history');
    assert.ok(phRes.data.history.some((h) => h.vegetable_id === ridgeId && h.new_price === 35.5));

    // 7. Stock Control & Overselling Transaction Test:
    // Currently Ridge Gourd has 1500g - 500g (Order 1) = 1000g. Set exact stock to 500g.
    const stockRes = await owner.fetch(`/api/admin/inventory/${ridgeId}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'CORRECTION', amountGrams: 500, note: 'Count verified' })
    });
    assert.equal(stockRes.status, 200);
    assert.equal(stockRes.data.vegetable.stock_grams, 500);

    // Customer A adds 500g to cart too, then A & B check out concurrently — only ONE can succeed!
    await customerA.fetch('/api/public/cart/items', {
      method: 'POST',
      body: JSON.stringify({ itemType: 'vegetable', vegetableId: ridgeId, packSize: '500g', quantity: 1 })
    });
    const [coA, coB] = await Promise.all([
      customerA.fetch('/api/public/checkout', {
        method: 'POST',
        body: JSON.stringify({ customerName: 'A', customerPhone: '111', deliveryAddress: 'Addr A' })
      }),
      customerB.fetch('/api/public/checkout', {
        method: 'POST',
        body: JSON.stringify({ customerName: 'B', customerPhone: '222', deliveryAddress: 'Addr B' })
      })
    ]);
    const statuses = [coA.status, coB.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    // 8. Restock, then Disable product -> vanishes from customer storefront
    await owner.fetch(`/api/admin/inventory/${ridgeId}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'RESTOCK', amountGrams: 3000, note: 'Morning truck' })
    });
    await owner.fetch(`/api/admin/vegetables/${ridgeId}/availability`, {
      method: 'PATCH',
      body: JSON.stringify({ isAvailable: false })
    });
    sf = await customerA.fetch('/api/public/storefront');
    assert.equal(sf.data.vegetables.some((v) => v.id === ridgeId), false);

    // 9. Verify Audit Logs recorded key owner actions
    const auditRes = await owner.fetch('/api/admin/audit-logs');
    const actions = auditRes.data.logs.map((l) => l.action);
    assert.ok(actions.includes('CREATE_VEGETABLE'));
    assert.ok(actions.includes('UPDATE_PRICES'));
    assert.ok(actions.includes('INVENTORY_CORRECTION'));
    assert.ok(actions.includes('DISABLE_VEGETABLE'));

    // 10. Test 2FA Enable + Login with TOTP + Password Recovery
    const secStatus = await owner.fetch('/api/auth/security-status');
    const validTotp = generateTotpCode(secStatus.data.totpSecret);
    const enable2fa = await owner.fetch('/api/auth/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code: validTotp })
    });
    assert.equal(enable2fa.status, 200);

    await owner.fetch('/api/auth/logout', { method: 'POST' });
    const login2fa = await owner.fetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'shopowner', password: 'StrongOwnerPass!99' })
    });
    assert.equal(login2fa.data.requiresTwoFactor, true);
    // Blocked from admin endpoint until 2FA verified!
    const blockedAdmin = await owner.fetch('/api/admin/overview');
    assert.equal(blockedAdmin.status, 403);

    const verify2fa = await owner.fetch('/api/auth/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ code: generateTotpCode(secStatus.data.totpSecret) })
    });
    assert.equal(verify2fa.status, 200);
    assert.equal(verify2fa.data.authenticated, true);

    // Password recovery with one-time recovery code
    const recRes = await owner.fetch('/api/auth/recover-password', {
      method: 'POST',
      body: JSON.stringify({
        identifier: 'shopowner',
        recoveryCode: ctx.bootstrapInfo.recoveryCodes[0],
        newPassword: 'RecoveredPass#2026'
      })
    });
    assert.equal(recRes.status, 200);
    assert.equal(recRes.data.success, true);
  } finally {
    ctx.cleanup();
  }
});
