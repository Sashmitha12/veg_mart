import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { validateImageBuffer } from './storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.resolve(PROJECT_ROOT, 'server/data/fresh_veg_mart.sqlite');
const REAL_DIR = path.resolve(PROJECT_ROOT, 'server/uploads/real');

fs.mkdirSync(REAL_DIR, { recursive: true });

const WIKI_TITLES = {
  'Country Tomato': 'Tomato',
  'Big Onion': 'Red_onion',
  'Araikeerai': 'Amaranthus_viridis',
  'Mint Leaves': 'Spearmint',
  'Ooty Carrot': 'Carrot',
  'Potato': 'Potato',
  'Beetroot': 'Beetroot',
  'Garlic': 'Garlic',
  'Brinjal (Purple)': 'Eggplant',
  'French Beans': 'Green_bean',
  'Snake Gourd': 'Trichosanthes_cucumerina',
  'Green Capsicum': 'Bell_pepper',
  'Cucumber': 'Cucumber',
  'Fresh Salad & Greens Detox Pack': 'Salad'
};

function toSlug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const HEADERS = {
  'User-Agent': 'FreshVegMartLocal/1.0 (https://localhost; contact@freshvegmart.local)'
};

async function fetchWikiPageImages(titles) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titles.join('|'))}&prop=pageimages&pithumbsize=600&redirects=1&format=json`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`Wikipedia API failed: ${res.status}`);
  const data = await res.json();
  const redirectMap = {};
  for (const r of data?.query?.redirects || []) {
    redirectMap[r.from] = r.to;
  }
  const byTitle = {};
  for (const p of Object.values(data?.query?.pages || {})) {
    if (p.thumbnail?.source) {
      byTitle[p.title.replace(/ /g, '_')] = p.thumbnail.source;
    }
  }
  const out = {};
  for (const t of titles) {
    const resolved = (redirectMap[t] || t).replace(/ /g, '_');
    if (byTitle[resolved]) out[t] = byTitle[resolved];
  }
  return out;
}

async function downloadWithRetry(imgUrl) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(imgUrl, { headers: HEADERS });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 2500 * attempt));
      continue;
    }
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf;
  }
  return null;
}

async function main() {
  const db = openDatabase(DB_PATH);
  const titleMap = await fetchWikiPageImages(Object.values(WIKI_TITLES));
  const now = new Date().toISOString();
  const updateVeg = db.prepare('UPDATE vegetables SET image_url = ?, image_storage_key = ?, updated_at = ? WHERE name = ?');
  const updateCombo = db.prepare('UPDATE combos SET image_url = ?, image_storage_key = ?, updated_at = ? WHERE name = ?');

  for (const [itemName, wikiTitle] of Object.entries(WIKI_TITLES)) {
    const imgUrl = titleMap[wikiTitle];
    if (!imgUrl) {
      console.log(`[MISS URL] ${itemName} (${wikiTitle})`);
      continue;
    }
    const buf = await downloadWithRetry(imgUrl);
    if (!buf) {
      console.log(`[MISS DL] ${itemName}`);
      continue;
    }
    try {
      const valid = validateImageBuffer(buf, null);
      const isCombo = itemName.includes('Pack');
      const slug = `${isCombo ? 'combo-' : ''}${toSlug(itemName)}${valid.extension}`;
      fs.writeFileSync(path.join(REAL_DIR, slug), buf);
      const url = `/media/real/${slug}`;
      if (isCombo) {
        updateCombo.run(url, `real/${slug}`, now, itemName);
      } else {
        updateVeg.run(url, `real/${slug}`, now, itemName);
      }
      console.log(`[OK] ${itemName} -> ${url}`);
    } catch (err) {
      console.log(`[ERR] ${itemName}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 900));
  }

  // Verify count of any remaining SVG placeholders
  const remainingVeg = db.prepare("SELECT name FROM vegetables WHERE image_url LIKE 'data:image/svg%'").all();
  const remainingCombo = db.prepare("SELECT name FROM combos WHERE image_url LIKE 'data:image/svg%'").all();
  console.log('Remaining SVG vegs:', remainingVeg.map((r) => r.name));
  console.log('Remaining SVG combos:', remainingCombo.map((r) => r.name));
  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
