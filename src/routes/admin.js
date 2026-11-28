// Admin: staff manage content and orders; the owner reviews, publishes and controls the store.
const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { q, settings, setSetting, log } = require('../db');
const C = require('../content');
const orders = require('../orders');
const shop = require('../shop');
const pay = require('../payments');
const { upload, UPLOAD_DIR } = require('../uploads');
const { THEMES, ORDER, seasonFor, resolveTheme } = require('../themes');
const office = require('./office');
const router = express.Router();

const go = (req, res, url, msg) => { if (msg) req.session.flash = msg; res.redirect(url); };
const need = (role) => (req, res, next) => {
  if (!req.user) return res.redirect('/admin/login?next=' + encodeURIComponent(req.originalUrl));
  if (role === 'owner' && req.user.role !== 'owner') return res.status(403).render('admin/msg', { title: 'Owner only', text: 'Only the owner can open this page.' });
  next();
};
const isType = (t) => Object.prototype.hasOwnProperty.call(C.TYPES, t);

router.use((req, res, next) => {
  res.locals.TYPES = C.TYPES;
  res.locals.pendingCount = req.user && req.user.role === 'owner' ? C.pendingQueue().filter((x) => x.row.review_status === 'pending').length : 0;
  res.locals.newOrders = req.user ? q.get(`SELECT COUNT(*) n FROM orders WHERE status = 'placed'`).n : 0;
  res.locals.statusLabel = orders.statusLabel;
  next();
});

// ---------- One-time owner setup (only while no account exists) ----------
const setupOk = (req) => process.env.SETUP_TOKEN && String(req.query.token || req.body.token || '') === process.env.SETUP_TOKEN && !q.get('SELECT id FROM users LIMIT 1');
router.get('/setup', (req, res) => {
  if (!setupOk(req)) return res.status(404).send('This setup link has already been used or is not valid. <a href="/admin/login">Sign in</a>');
  res.render('admin/setup', { title: 'Create owner login', token: req.query.token, error: null });
});
router.post('/setup', (req, res) => {
  if (!setupOk(req)) return res.status(404).send('This setup link has already been used or is not valid. <a href="/admin/login">Sign in</a>');
  const name = String(req.body.name || '').trim() || 'Owner', email = String(req.body.email || '').trim(), pw = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email) || pw.length < 8 || pw !== req.body.password2) return res.render('admin/setup', { title: 'Create owner login', token: req.body.token, error: 'Enter a valid email and the same password twice (at least 8 characters).' });
  q.run('INSERT INTO users (name, email, pass_hash, role) VALUES (?, ?, ?, ?)', name, email, bcrypt.hashSync(pw, 11), 'owner');
  const u = q.get('SELECT id FROM users WHERE email = ?', email);
  req.session.uid = u.id; log(u.id, 'created owner account', email);
  res.redirect('/admin');
});

// ---------- Login ----------
const attempts = new Map();
router.get('/login', (req, res) => { if (req.user) return res.redirect('/admin'); res.render('admin/login', { title: 'Sign in', error: null, next: req.query.next || '' }); });
router.post('/login', (req, res) => {
  const ip = req.ip, a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).render('admin/login', { title: 'Sign in', error: 'Too many attempts. Please wait 10 minutes.', next: '' });
  const u = q.get('SELECT * FROM users WHERE email = ? AND active = 1', String(req.body.email || '').trim());
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.pass_hash)) {
    a.n += 1; if (a.n >= 6) { a.until = Date.now() + 10 * 60e3; a.n = 0; } attempts.set(ip, a);
    return res.status(401).render('admin/login', { title: 'Sign in', error: 'Email or password is incorrect.', next: req.body.next || '' });
  }
  attempts.delete(ip);
  req.session.uid = u.id;
  log(u.id, 'signed in', '');
  const nx = String(req.body.next || '');
  res.redirect(nx.startsWith('/admin') ? nx : '/admin');
});
router.post('/logout', (req, res) => { req.session.uid = null; req.session.previewTheme = null; res.redirect('/admin/login'); });

router.use(need());
router.use(office);

// ---------- Dashboard ----------
router.get('/', (req, res) => {
  const today = q.get(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE date(created_at) = date('now') AND (pay_status IN ('paid','cod'))`);
  const month = q.get(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE created_at >= date('now','start of month') AND (pay_status IN ('paid','cod')) AND status NOT IN ('cancelled','returned')`);
  const low = q.all('SELECT id, name, sizes FROM products WHERE is_live = 1').map(C.parseRow)
    .filter((p) => Object.values(p.sizes || {}).some((n) => n <= 2)).slice(0, 8);
  const mo = office.monthSummary(office.ymd().slice(0, 7));
  const tset = settings().theme;
  res.render('admin/dashboard', {
    title: 'Dashboard', today, month, low, mo, stockTotal: office.stockValue(), THEMES, ORDER,
    themeSetting: tset === 'auto' ? 'auto' : resolveTheme(tset), themeLive: resolveTheme(tset), autoSeason: seasonFor(),
    inquiries: q.all(`SELECT * FROM inquiries WHERE kind != 'wa_click' AND status IN ('new','follow') ORDER BY id DESC LIMIT 6`),
    waClicks: q.get(`SELECT COUNT(*) n FROM inquiries WHERE kind = 'wa_click' AND created_at >= datetime('now','-7 days')`).n,
    liveOffers: shop.activeOffers(),
    recent: q.all(`SELECT * FROM orders WHERE pay_status IN ('paid','cod') ORDER BY id DESC LIMIT 8`),
    mine: Object.keys(C.TYPES).flatMap((t) => q.all(`SELECT id, review_status, review_note, pending_json FROM ${C.TYPES[t].table} WHERE submitted_by = ? AND review_status IN ('draft','pending','rejected','scheduled') ORDER BY updated_at DESC LIMIT 10`, req.user.id)
      .map((r) => ({ type: t, id: r.id, status: r.review_status, note: r.review_note, title: r.pending_json ? JSON.parse(r.pending_json)[C.TYPES[t].title] : '' }))),
    activity: q.all('SELECT a.*, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 12'),
    payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off',
  });
});

// ---------- Review queue (owner) ----------
router.get('/review', need('owner'), (req, res) => res.render('admin/review', { title: 'Review queue', queue: C.pendingQueue() }));
router.get('/review/:type/:id', need('owner'), (req, res, next) => {
  if (!isType(req.params.type)) return next();
  const row = C.getItem(req.params.type, req.params.id);
  if (!row || !row.pending) return go(req, res, '/admin/review', 'That item has already been handled.');
  const t = C.TYPES[req.params.type];
  const diff = t.fields.map((f) => ({ f, live: row.is_live ? row[f.name] : undefined, next: row.pending[f.name] }))
    .filter((d) => JSON.stringify(d.live ?? null) !== JSON.stringify(d.next ?? null));
  const by = q.get('SELECT name FROM users WHERE id = ?', row.submitted_by);
  res.render('admin/review-item', { title: 'Review', type: req.params.type, t, row, diff, by: by && by.name,
    collections: q.all('SELECT id, name FROM collections') });
});
router.post('/review/:type/:id', need('owner'), (req, res, next) => {
  const { type, id } = req.params;
  if (!isType(type)) return next();
  if (req.body.action === 'approve') { C.approve(type, id, req.user, null); return go(req, res, '/admin/review', 'Published — it is now live on the store.'); }
  if (req.body.action === 'schedule') {
    if (!req.body.publish_at) return go(req, res, `/admin/review/${type}/${id}`, 'Choose a date and time to schedule.');
    C.approve(type, id, req.user, req.body.publish_at); return go(req, res, '/admin/review', 'Scheduled — it will go live automatically.');
  }
  if (req.body.action === 'reject') { C.reject(type, id, req.user, req.body.note); return go(req, res, '/admin/review', 'Sent back to staff with your note.'); }
  next();
});
router.get('/review/:type/:id/preview', (req, res, next) => {
  const { type, id } = req.params;
  if (!isType(type)) return next();
  if (type === 'products') return res.redirect(`/preview/products/${id}`);
  const row = C.getItem(type, id);
  if (!row) return next();
  const item = { ...row, ...C.editable(type, row) };
  res.render('admin/preview', { title: 'Preview', type, item, products: type === 'collections' ? shop.liveProducts({ collectionId: row.id, limit: 4 }) : [] });
});

// ---------- Orders ----------
router.get('/orders', (req, res) => {
  const f = String(req.query.status || '');
  const s = String(req.query.q || '').trim();
  const where = [`pay_status IN ('paid','cod')`], args = [];
  if (f === 'unpaid') { where[0] = `pay_status IN ('pending','failed')`; }
  else if (f) { where.push('status = ?'); args.push(f); }
  if (s) { where.push('(number LIKE ? OR name LIKE ? OR phone LIKE ? OR email LIKE ?)'); args.push(...Array(4).fill(`%${s}%`)); }
  res.render('admin/orders', { title: 'Orders', list: q.all(`SELECT * FROM orders WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 300`, ...args), f, s, STATUSES: orders.STATUSES });
});
router.get('/orders.csv', need('owner'), (req, res) => {
  const rows = q.all(`SELECT number, created_at, name, email, phone, city, state, pincode, total, pay_method, pay_status, status FROM orders ORDER BY id DESC`);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  res.type('text/csv').attachment('orders.csv').send([Object.keys(rows[0] || { number: '' }).join(','), ...rows.map((r) => Object.values(r).map(esc).join(','))].join('\n'));
});
router.get('/orders/:id', (req, res, next) => {
  const o = orders.get(req.params.id);
  if (!o) return next();
  res.render('admin/order', { title: o.number, o, STATUSES: orders.STATUSES });
});
router.post('/orders/:id', (req, res, next) => {
  const o = orders.get(req.params.id);
  if (!o) return next();
  const ok = orders.STATUSES.map((s) => s[0]);
  const status = ok.includes(req.body.status) ? req.body.status : o.status;
  q.run(`UPDATE orders SET status = ?, note = ?, updated_at = datetime('now') WHERE id = ?`, status, String(req.body.note || '').slice(0, 2000), o.id);
  if (status !== o.status) { log(req.user.id, 'updated order', `${o.number}: ${orders.statusLabel(status)}`); orders.notify(orders.get(o.id)); }
  go(req, res, `/admin/orders/${o.id}`, 'Order updated.');
});

// ---------- Theme (owner) ----------
router.get('/theme', need('owner'), (req, res) => {
  const t = settings().theme;
  res.render('admin/theme', { title: 'Seasonal theme', THEMES, ORDER, current: t === 'auto' ? 'auto' : resolveTheme(t), live: resolveTheme(t), autoSeason: seasonFor() });
});

// ---------- Settings (owner) ----------
const SETTING_KEYS = ['store_name', 'whatsapp', 'tagline', 'contact_email', 'contact_phone', 'instagram', 'shipping_fee', 'free_ship_above', 'cod_enabled', 'cod_fee', 'return_days',
  'page_about', 'page_shipping', 'page_returns', 'page_privacy', 'page_terms'];
router.get('/settings', need('owner'), (req, res) => res.render('admin/settings', { title: 'Settings', s: settings(), payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off' }));
router.post('/settings', need('owner'), (req, res) => {
  for (const k of SETTING_KEYS) {
    let v = k === 'cod_enabled' ? (req.body[k] ? '1' : '0') : String(req.body[k] ?? '').trim().slice(0, 20000);
    if (['shipping_fee', 'free_ship_above', 'cod_fee', 'return_days'].includes(k)) v = String(Math.max(0, Math.round(Number(v) || 0)));
    if (k === 'store_name' && !v) v = 'The Nika';
    setSetting(k, v);
  }
  log(req.user.id, 'updated settings', '');
  go(req, res, '/admin/settings', 'Settings saved.');
});

// ---------- Team (owner) & own password ----------
router.get('/team', need('owner'), (req, res) => res.render('admin/team', { title: 'Team', users: q.all('SELECT id, name, email, role, active, created_at, phone, job, last_seen FROM users ORDER BY id'),
  acts: Object.fromEntries(q.all(`SELECT user_id, COUNT(*) n FROM activity WHERE created_at >= datetime('now','-30 days') GROUP BY user_id`).map((r) => [r.user_id, r.n])) }));
router.post('/team', need('owner'), (req, res) => {
  const name = String(req.body.name || '').trim(), email = String(req.body.email || '').trim(), pw = String(req.body.password || '');
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || pw.length < 8) return go(req, res, '/admin/team', 'Enter a name, a valid email and a password of at least 8 characters.');
  if (q.get('SELECT id FROM users WHERE email = ?', email)) return go(req, res, '/admin/team', 'Someone with that email already exists.');
  q.run('INSERT INTO users (name, email, pass_hash, role, phone, job) VALUES (?, ?, ?, ?, ?, ?)', name, email, bcrypt.hashSync(pw, 11), req.body.role === 'owner' ? 'owner' : 'staff',
    String(req.body.phone || '').trim().slice(0, 20), String(req.body.job || '').trim().slice(0, 60));
  log(req.user.id, 'added team member', email);
  go(req, res, '/admin/team', `${name} can now sign in. Share the password with them privately.`);
});
router.post('/team/:id', need('owner'), (req, res) => {
  const u = q.get('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u) return go(req, res, '/admin/team');
  if (req.body.action === 'toggle' && u.id !== req.user.id) q.run('UPDATE users SET active = 1 - active WHERE id = ?', u.id);
  if (req.body.action === 'details') q.run('UPDATE users SET phone = ?, job = ? WHERE id = ?', String(req.body.phone || '').trim().slice(0, 20), String(req.body.job || '').trim().slice(0, 60), u.id);
  if (req.body.action === 'reset') {
    if (String(req.body.password || '').length < 8) return go(req, res, '/admin/team', 'New password must be at least 8 characters.');
    q.run('UPDATE users SET pass_hash = ? WHERE id = ?', bcrypt.hashSync(req.body.password, 11), u.id);
  }
  log(req.user.id, `team: ${req.body.action}`, u.email);
  go(req, res, '/admin/team', 'Updated.');
});
router.get('/account', (req, res) => res.render('admin/account', { title: 'My account' }));
router.post('/account', (req, res) => {
  const u = q.get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), u.pass_hash)) return go(req, res, '/admin/account', 'Your current password is incorrect.');
  if (String(req.body.password || '').length < 8) return go(req, res, '/admin/account', 'New password must be at least 8 characters.');
  q.run('UPDATE users SET pass_hash = ? WHERE id = ?', bcrypt.hashSync(req.body.password, 11), u.id);
  go(req, res, '/admin/account', 'Password changed.');
});
router.get('/subscribers.csv', need('owner'), (req, res) => {
  res.type('text/csv').attachment('subscribers.csv').send(['email,joined', ...q.all('SELECT email, created_at FROM subscribers ORDER BY created_at DESC').map((r) => `${r.email},${r.created_at}`)].join('\n'));
});

// ---------- Content: products, collections, offers, testimonials ----------
router.get('/:type', (req, res, next) => {
  const { type } = req.params;
  if (!isType(type)) return next();
  const t = C.TYPES[type];
  const rows = q.all(`SELECT x.*, u.name AS by_name FROM ${t.table} x LEFT JOIN users u ON u.id = x.submitted_by ORDER BY x.updated_at DESC`).map(C.parseRow);
  res.render('admin/list', { title: t.label, type, t, rows });
});
router.get('/:type/new', (req, res, next) => {
  if (!isType(req.params.type)) return next();
  res.render('admin/edit', formLocals(req.params.type, null, { sizes: { 'Free Size': 0 }, kind: 'percent', category: 'embroidered', fabric_type: 'cotton' }, []));
});
router.get('/:type/:id', (req, res, next) => {
  const { type, id } = req.params;
  if (!isType(type) || !/^\d+$/.test(id)) return next();
  const row = C.getItem(type, id);
  if (!row) return next();
  res.render('admin/edit', formLocals(type, row, C.editable(type, row), []));
});
function formLocals(type, row, values, errors) {
  return { title: (row ? 'Edit ' : 'New ') + C.TYPES[type].one, type, t: C.TYPES[type], row, values, errors, SIZES: C.SIZES,
    collections: q.all('SELECT id, name, pending_json FROM collections ORDER BY name').map((c) => ({ id: c.id, name: c.name || (c.pending_json ? JSON.parse(c.pending_json).name : 'Untitled') })) };
}

router.post('/:type/save', (req, res, next) => {
  if (!isType(req.params.type)) return next();
  upload.array('photos', 12)(req, res, (err) => {
    if (err) return next(err);
    const { type } = req.params;
    const cleanup = () => (req.files || []).forEach((f) => fs.unlink(f.path, () => {}));
    if (!req.app.locals.csrfOk(req)) { cleanup(); return res.status(403).send('This form expired. Please go back, refresh and try again.'); }
    const id = req.body.id ? Number(req.body.id) : null;
    const row = id ? C.getItem(type, id) : null;
    if (id && !row) { cleanup(); return next(); }
    // Photos: keep the ones still ticked (only ones that belonged to this item), then add new uploads
    const before = row ? [].concat(C.editable(type, row).images || C.editable(type, row).image || []) : [];
    const kept = [].concat(req.body.keep || []).filter((p) => before.includes(p));
    const added = (req.files || []).map((f) => '/uploads/' + path.basename(f.path));
    const single = C.TYPES[type].fields.some((f) => f.type === 'image');
    const imgs = single ? (added.length ? added.slice(0, 1) : kept.slice(0, 1)) : [...kept, ...added];
    const { values, errors } = C.readForm(type, req.body, imgs);
    let mode = ['draft', 'submit', 'publish'].includes(req.body.mode) ? req.body.mode : 'draft';
    if (mode === 'publish' && req.user.role !== 'owner') mode = 'submit';
    if (errors.length && mode !== 'draft') {
      return res.status(400).render('admin/edit', formLocals(type, row, values, errors));
    }
    const newId = C.save(type, id, values, req.user, mode);
    const msg = { draft: 'Draft saved. Submit it for review when it’s ready.', submit: 'Submitted — the owner will review it before it goes live.', publish: 'Published — it is now live on the store.' }[mode];
    go(req, res, mode === 'draft' ? `/admin/${type}/${newId}` : `/admin/${type}`, msg);
  });
});
router.post('/:type/:id/visibility', need('owner'), (req, res, next) => {
  if (!isType(req.params.type)) return next();
  C.setLive(req.params.type, req.params.id, req.body.live === '1', req.user);
  go(req, res, `/admin/${req.params.type}`, req.body.live === '1' ? 'Visible on the store again.' : 'Hidden from the store.');
});
router.post('/:type/:id/delete', (req, res, next) => {
  const { type, id } = req.params;
  if (!isType(type)) return next();
  const row = C.getItem(type, id);
  if (!row) return next();
  if (req.user.role !== 'owner' && row.is_live) return go(req, res, `/admin/${type}`, 'Only the owner can delete something that is live.');
  C.remove(type, id, req.user);
  go(req, res, `/admin/${type}`, 'Deleted.');
});

module.exports = router;
module.exports.UPLOAD_DIR = UPLOAD_DIR;
