// Customer-facing store: home, shop, product, cart, checkout, payment, order confirmation, pages.
const express = require('express');
const { q, settings } = require('../db');
const shop = require('../shop');
const orders = require('../orders');
const pay = require('../payments');
const { getItem, editable, TYPES } = require('../content');
const router = express.Router();

const ensureCart = (req) => {
  if (!req.session.cart) req.session.cart = shop.newId();
  return shop.getCart(req.session.cart);
};

router.get('/', (req, res) => {
  const hero = shop.heroCollection();
  const offers = shop.activeOffers();
  res.render('shop/home', {
    title: null, hero,
    featured: shop.liveProducts({ featured: true, limit: 8 }),
    latest: shop.liveProducts({ sort: 'new', limit: 4 }),
    collections: shop.liveCollections(),
    banner: offers.find((o) => o.show_banner),
    catCards: res.locals.CATEGORIES.slice(0, 4).map(([key, name]) => {
      const list = shop.liveProducts({ cat: key, limit: 50 });
      return { key, name, count: list.length, p: list[0] };
    }),
    testimonials: shop.liveTestimonials(),
    subscribed: req.query.subscribed,
  });
});

router.get('/shop', (req, res) => {
  const cat = res.locals.CATEGORIES.find((c) => c[0] === req.query.cat) ? req.query.cat : '';
  const fabric = res.locals.FABRICS.find((c) => c[0] === req.query.fabric) ? req.query.fabric : '';
  const search = String(req.query.q || '').slice(0, 60);
  const title = search ? `Search: ${search}` : cat ? res.locals.CATEGORIES.find((c) => c[0] === cat)[1]
    : fabric ? res.locals.FABRICS.find((c) => c[0] === fabric)[1] + ' salwar materials' : req.query.sort === 'new' ? 'New arrivals' : 'All salwar materials';
  res.render('shop/list', {
    title, products: shop.liveProducts({ cat, fabric, sort: req.query.sort, search }), cat, fabric, sort: req.query.sort || '', search, collection: null,
  });
});

router.get('/collections/:slug', (req, res, next) => {
  const c = q.get('SELECT * FROM collections WHERE slug = ? AND is_live = 1', req.params.slug);
  if (!c) return next();
  res.render('shop/list', { title: c.name, collection: c, products: shop.liveProducts({ collectionId: c.id, sort: req.query.sort }), cat: '', fabric: '', sort: req.query.sort || '', search: '' });
});

function renderProduct(res, p, preview) {
  res.render('shop/product', {
    title: p.name, p, preview,
    collection: p.collection_id ? q.get('SELECT name, slug FROM collections WHERE id = ?', p.collection_id) : null,
    related: preview ? [] : shop.liveProducts({ cat: p.category, excludeId: p.id, limit: 4 }),
  });
}
router.get('/product/:slug', (req, res, next) => {
  const p = shop.productBySlug(req.params.slug);
  if (!p) return next();
  renderProduct(res, p, false);
});

// Staff/owner preview of a product that is not live yet (or a pending change)
router.get('/preview/products/:id', (req, res, next) => {
  if (!req.user) return res.redirect('/admin/login');
  const row = getItem('products', req.params.id);
  if (!row) return next();
  const p = { ...row, ...editable('products', row), id: row.id, slug: row.slug || 'preview' };
  renderProduct(res, p, true);
});

// ---- Cart ----
router.get('/cart', (req, res) => {
  const cart = ensureCart(req);
  res.render('shop/cart', { title: 'Your bag', priced: shop.priceCart(cart), cart });
});
router.post('/cart/add', (req, res) => {
  const cart = ensureCart(req);
  const p = q.get('SELECT id, slug, sizes, colours FROM products WHERE id = ? AND is_live = 1', Number(req.body.pid));
  if (!p) return res.redirect('/shop');
  const sizes = JSON.parse(p.sizes || '{}');
  const size = String(req.body.size || '');
  if (!(sizes[size] > 0)) { req.session.flash = 'Please choose an available size.'; return res.redirect(`/product/${p.slug}`); }
  const colours = JSON.parse(p.colours || '[]');
  const colour = colours.find((c) => c.name === req.body.colour) ? req.body.colour : (colours[0] ? colours[0].name : '');
  const qty = Math.max(1, Math.min(10, Number(req.body.qty) || 1));
  const line = cart.items.find((i) => i.pid === p.id && i.size === size && i.colour === colour);
  if (line) line.qty = Math.min(10, line.qty + qty); else cart.items.push({ pid: p.id, size, colour, qty });
  shop.saveCart(cart);
  req.session.flash = 'Added to your bag.';
  res.redirect(req.body.buy ? '/checkout' : `/product/${p.slug}?added=1`);
});
router.post('/cart/update', (req, res) => {
  const cart = ensureCart(req);
  const i = Number(req.body.index);
  if (cart.items[i]) {
    const qty = Number(req.body.qty);
    if (req.body.remove || qty <= 0) cart.items.splice(i, 1); else cart.items[i].qty = Math.min(10, qty);
  }
  shop.saveCart(cart);
  res.redirect('/cart');
});
router.post('/cart/coupon', (req, res) => {
  const cart = ensureCart(req);
  cart.coupon = req.body.remove ? null : String(req.body.code || '').trim().toUpperCase().slice(0, 20) || null;
  shop.saveCart(cart);
  res.redirect(req.body.back === 'checkout' ? '/checkout' : '/cart');
});

// ---- Checkout ----
router.get('/checkout', (req, res) => {
  const cart = ensureCart(req);
  if (!cart.items.length) return res.redirect('/cart');
  const method = req.query.method === 'cod' ? 'cod' : 'online';
  res.render('shop/checkout', { title: 'Checkout', priced: shop.priceCart(cart, method), method, form: req.session.checkoutForm || {}, errors: [], payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off' });
});

const FIELDS = ['name', 'email', 'phone', 'address1', 'address2', 'city', 'state', 'pincode'];
router.post('/checkout', async (req, res, next) => {
  try {
    const cart = ensureCart(req);
    if (!cart.items.length) return res.redirect('/cart');
    const st = settings();
    const method = req.body.method === 'cod' && st.cod_enabled === '1' ? 'cod' : 'online';
    const c = {};
    for (const f of FIELDS) c[f] = String(req.body[f] || '').trim().slice(0, 160);
    const errors = [];
    if (!c.name) errors.push('Please enter your full name.');
    if (!/^\S+@\S+\.\S+$/.test(c.email)) errors.push('Please enter a valid email address.');
    if (!/^[6-9]\d{9}$/.test(c.phone.replace(/\D/g, '').slice(-10))) errors.push('Please enter a valid 10-digit mobile number.');
    if (!c.address1 || !c.city || !c.state) errors.push('Please complete your delivery address.');
    if (!/^\d{6}$/.test(c.pincode)) errors.push('Please enter a valid 6-digit PIN code.');
    const priced = shop.priceCart(cart, method);
    if (!priced.allOk) errors.push('Some items in your bag are no longer available in that quantity. Please update your bag.');
    const codeErr = cart.coupon && require('../club').checkForBuyer(cart.coupon, c.phone);
    if (codeErr) errors.push(codeErr);
    if (method === 'online' && !pay.enabled() && !pay.demo()) errors.push('Online payment is not available right now. Please choose cash on delivery.');
    c.phone = c.phone.replace(/\D/g, '').slice(-10);
    req.session.checkoutForm = c;
    if (errors.length) return res.status(400).render('shop/checkout', { title: 'Checkout', priced, method, form: c, errors, payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off' });

    const order = orders.create(priced, c, method, cart.coupon);
    if (method === 'cod') {
      cart.items = []; cart.coupon = null; shop.saveCart(cart);
      return res.redirect(`/order/${order.number}?t=${order.token}`);
    }
    if (pay.enabled()) {
      const rzp = await pay.createOrder(order.total, order.number);
      q.run('UPDATE orders SET rzp_order_id = ? WHERE id = ?', rzp.id, order.id);
      order.rzp_order_id = rzp.id;
    }
    req.session.payOrder = order.id;
    res.redirect('/pay');
  } catch (e) { next(e); }
});

router.get('/pay', (req, res) => {
  const order = req.session.payOrder && orders.get(req.session.payOrder);
  if (!order) return res.redirect('/cart');
  if (order.pay_status === 'paid') return res.redirect(`/order/${order.number}?t=${order.token}`);
  res.render('shop/pay', { title: 'Payment', order, live: pay.enabled(), keyId: pay.KEY_ID, failed: req.query.failed });
});

function finish(req, res, order) {
  const cart = ensureCart(req);
  cart.items = []; cart.coupon = null; shop.saveCart(cart);
  delete req.session.payOrder;
  res.redirect(`/order/${order.number}?t=${order.token}`);
}
router.post('/pay/verify', (req, res) => {
  const order = req.session.payOrder && orders.get(req.session.payOrder);
  if (!order) return res.redirect('/cart');
  const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body;
  if (pay.enabled() && oid === order.rzp_order_id && pay.verifyPayment(oid, pid, sig)) {
    orders.markPaid(order, pid);
    return finish(req, res, order);
  }
  res.redirect('/pay?failed=1');
});
router.post('/pay/demo', (req, res) => {
  const order = req.session.payOrder && orders.get(req.session.payOrder);
  if (!order || !pay.demo()) return res.redirect('/cart');
  if (req.body.result === 'success') { orders.markPaid(order, 'DEMO-' + Date.now()); return finish(req, res, order); }
  orders.markFailed(order);
  res.redirect('/pay?failed=1');
});

router.get('/order/:number', (req, res, next) => {
  const o = orders.byNumber(req.params.number);
  if (!o || o.token !== req.query.t) return next();
  let gift = null;
  if (o.gift_code) {
    const c = q.get('SELECT * FROM codes WHERE code = ?', o.gift_code);
    if (c) { const m = JSON.parse(c.meta || '{}'); gift = { code: c.code, active: c.active, balance: c.balance, ...m,
      send: shop.whatsappLink(m.toPhone || '', `🎁 ${m.to}, ${m.from} has sent you a The Nika gift coupon worth ${shop.inr(c.amount)}!${m.message ? ' "' + m.message + '"' : ''}\nCode: ${c.code}\nShop: ${res.locals.siteUrl}/shop — apply the code in your bag.`)
        || 'https://wa.me/?text=' + encodeURIComponent(`🎁 ${m.to}, here's a The Nika gift coupon worth ${shop.inr(c.amount)} from ${m.from}! Code: ${c.code} — ${res.locals.siteUrl}/shop`) }; }
  }
  res.render('shop/order', { title: `Order ${o.number}`, o, gift, statusLabel: orders.statusLabel });
});

// ---- Other ----
router.post('/subscribe', (req, res) => {
  const email = String(req.body.email || '').trim().slice(0, 120);
  if (/^\S+@\S+\.\S+$/.test(email)) q.run('INSERT OR IGNORE INTO subscribers (email) VALUES (?)', email);
  res.redirect('/?subscribed=1#newsletter');
});

// ---- Customer inquiries: saved for the admin inbox, then handed to WhatsApp ----
const INQ = ['general', 'product', 'order', 'bulk', 'stitching', 'return'];
router.post('/inquiry', (req, res) => {
  const b = req.body, clean = (v, n) => String(v || '').trim().slice(0, n);
  const name = clean(b.name, 80), phone = clean(b.phone, 20).replace(/[^\d+ ]/g, ''), message = clean(b.message, 2000);
  if (b.website) return res.redirect('/'); // spam trap
  if (!name || phone.replace(/\D/g, '').length < 10 || !message) {
    req.session.flash = 'Please enter your name, a 10-digit phone number and your message.';
    return res.redirect('/pages/contact' + (b.product ? '?product=' + encodeURIComponent(b.product) : ''));
  }
  const p = b.product ? shop.productBySlug(String(b.product)) : null;
  const kind = INQ.includes(b.kind) ? b.kind : (p ? 'product' : 'general');
  const r = q.run('INSERT INTO inquiries (kind, name, phone, email, product_id, product_name, message) VALUES (?,?,?,?,?,?,?)',
    kind, name, phone, clean(b.email, 120), p ? p.id : null, p ? p.name : null, message);
  const ref = 'Q' + r.lastInsertRowid;
  const st = res.locals.st;
  const text = `Hi ${st.store_name}! (Ref ${ref})\nName: ${name}\nPhone: ${phone}${p ? `\nProduct: ${p.name}` : ''}\n\n${message}`;
  res.render('shop/inquiry-sent', { title: 'Message received', ref, name, waLink: shop.whatsappLink(st.whatsapp, text) });
});
// Tracked WhatsApp hand-off from product cards and buttons
router.get('/go/wa', (req, res) => {
  const st = res.locals.st;
  const link = shop.whatsappLink(st.whatsapp, String(req.query.t || `Hi ${st.store_name}!`).slice(0, 600));
  if (!link) return res.redirect('/pages/contact');
  const pid = Number(req.query.p) || null;
  const seen = req.session.waSeen || [];
  const key = String(pid || 0);
  if (!seen.includes(key)) {
    const p = pid ? q.get('SELECT name FROM products WHERE id = ? AND is_live = 1', pid) : null;
    q.run(`INSERT INTO inquiries (kind, product_id, product_name, status, message) VALUES ('wa_click', ?, ?, 'closed', '')`, p ? pid : null, p ? p.name : 'General chat');
    req.session.waSeen = [...seen, key].slice(-30);
  }
  res.redirect(link);
});

const PAGES = { about: 'About us', shipping: 'Shipping & delivery', returns: 'Returns & exchanges', privacy: 'Privacy policy', terms: 'Terms & conditions', contact: 'Contact us' };
router.get('/pages/:slug', (req, res, next) => {
  const title = PAGES[req.params.slug];
  if (!title) return next();
  const product = req.params.slug === 'contact' && req.query.product ? shop.productBySlug(String(req.query.product)) : null;
  res.render('shop/page', { title, product, kind: String(req.query.kind || ''), body: req.params.slug === 'contact' ? null : res.locals.st[`page_${req.params.slug}`] || '' });
});

// Logged-in staff can preview another theme on the live site
router.get('/theme-preview/:t', (req, res) => {
  if (req.user) req.session.previewTheme = req.params.t === 'off' ? null : req.params.t;
  res.redirect(req.query.back && String(req.query.back).startsWith('/') && !String(req.query.back).startsWith('//') ? req.query.back : '/');
});

module.exports = router;
// Exposed for admin previews of collections/offers
module.exports.TYPES = TYPES;
