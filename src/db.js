// Database layer — uses Node's built-in SQLite (no native build needed).
const path = require('path');
const fs = require('fs');
process.removeAllListeners('warning'); // hide the "SQLite is experimental" notice
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'thenika.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// Every content table shares the review workflow columns:
//   is_live        1 = visible to customers
//   review_status  draft | pending | scheduled | approved | rejected
//   pending_json   the proposed version waiting for the owner (null when nothing pending)
const REVIEW_COLS = `
  is_live INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL DEFAULT 'draft',
  pending_json TEXT,
  review_note TEXT,
  publish_at TEXT,
  submitted_by INTEGER,
  submitted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))`;

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','staff')),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY, name TEXT, slug TEXT, description TEXT, image TEXT,
  show_hero INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, ${REVIEW_COLS});

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, name TEXT, slug TEXT, category TEXT, collection_id INTEGER,
  price INTEGER, mrp INTEGER, description TEXT, fabric TEXT, care TEXT,
  colours TEXT, sizes TEXT, images TEXT, badge TEXT, featured INTEGER DEFAULT 0, sort INTEGER DEFAULT 0,
  ${REVIEW_COLS});

CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY, title TEXT, details TEXT, code TEXT, kind TEXT, value INTEGER,
  min_order INTEGER DEFAULT 0, starts_at TEXT, ends_at TEXT,
  show_in_bar INTEGER DEFAULT 0, show_banner INTEGER DEFAULT 0, ${REVIEW_COLS});

CREATE TABLE IF NOT EXISTS testimonials (
  id INTEGER PRIMARY KEY, name TEXT, city TEXT, quote TEXT, product_ref TEXT,
  consent INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, ${REVIEW_COLS});

CREATE TABLE IF NOT EXISTS carts (id TEXT PRIMARY KEY, items TEXT NOT NULL DEFAULT '[]', coupon TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, number TEXT UNIQUE, token TEXT,
  name TEXT, email TEXT, phone TEXT, address1 TEXT, address2 TEXT, city TEXT, state TEXT, pincode TEXT,
  items TEXT, subtotal INTEGER, discount INTEGER, shipping INTEGER, cod_fee INTEGER DEFAULT 0, total INTEGER,
  coupon TEXT, pay_method TEXT, pay_status TEXT, rzp_order_id TEXT, rzp_payment_id TEXT,
  status TEXT DEFAULT 'awaiting_payment', note TEXT, stock_applied INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT, detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
`);

// Columns added for unstitched salwar sets (safe to run on existing databases)
for (const [col, type] of [['fabric_type', 'TEXT'], ['top_fabric', 'TEXT'], ['bottom_fabric', 'TEXT'], ['dupatta', 'TEXT'], ['work', 'TEXT']]) {
  const has = db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === col);
  if (!has) db.exec(`ALTER TABLE products ADD COLUMN ${col} ${type}`);
}

// Back-office: money in/out that isn't an online order (WhatsApp/shop sales, expenses), and customer inquiries.
db.exec(`
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('income','expense')), day TEXT NOT NULL,
  category TEXT, amount INTEGER NOT NULL, mode TEXT, note TEXT, user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, email TEXT, product_id INTEGER, product_name TEXT,
  message TEXT, status TEXT NOT NULL DEFAULT 'new', note TEXT, handled_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS stock_log (
  id INTEGER PRIMARY KEY, product_id INTEGER, change INTEGER, after INTEGER, reason TEXT, user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
`);
for (const [col, type] of [['phone', 'TEXT'], ['job', 'TEXT'], ['last_seen', 'TEXT']]) {
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
}
if (!db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'cost')) db.exec('ALTER TABLE products ADD COLUMN cost INTEGER');

const q = {
  all: (sql, ...a) => db.prepare(sql).all(...a),
  get: (sql, ...a) => db.prepare(sql).get(...a),
  run: (sql, ...a) => db.prepare(sql).run(...a),
  tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};

const DEFAULT_SETTINGS = {
  store_name: 'The Nika',
  whatsapp: '9843975259',
  theme: 'auto',
  wa_bot: '1',
  wa_order_updates: '1',
  wa_welcome: 'Handpicked unique salwar materials — top, bottom & dupatta, delivered across India.',
  wa_hours: 'usually within a few hours, 10 am – 8 pm',
  tagline: 'Handpicked unique salwar materials',
  contact_email: '',
  contact_phone: '',
  instagram: '',
  shipping_fee: '99',
  free_ship_above: '1999',
  cod_enabled: '1',
  cod_fee: '49',
  return_days: '7',
  page_shipping: 'Orders are packed within 1–2 working days and delivered across India by our courier partner. You will receive tracking details by email and WhatsApp once your order ships.\n\n[Owner: replace with your exact delivery areas, timelines and charges.]',
  page_returns: 'Not the right fit? You can request a size exchange or return within the return window shown at checkout. Items must be unworn, unwashed and with tags attached.\n\n[Owner: replace with your exact return and refund policy.]',
  page_privacy: '[Owner: add your privacy policy. Payment gateways require this page before approving your account.]',
  page_terms: '[Owner: add your terms & conditions. Payment gateways require this page before approving your account.]',
  page_about: 'The Nika is a new home for women’s dresses — thoughtfully designed, beautifully made and priced fairly.\n\n[Owner: tell your brand story here.]',
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  q.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v);
}

function settings() {
  const o = {};
  for (const r of q.all('SELECT key, value FROM settings')) o[r.key] = r.value;
  return o;
}
function setSetting(k, v) {
  q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v ?? ''));
}
function log(userId, action, detail) {
  q.run('INSERT INTO activity (user_id, action, detail) VALUES (?, ?, ?)', userId || null, action, detail || '');
}

module.exports = { db, q, settings, setSetting, log, DATA_DIR };
