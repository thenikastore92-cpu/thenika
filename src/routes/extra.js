// Public pages: Happiness Wall, Nika Circle (join + referrals), gift coupons.
const express = require('express');
const { q, settings } = require('../db');
const shop = require('../shop');
const orders = require('../orders');
const pay = require('../payments');
const club = require('../club');
const router = express.Router();

const clean = (v, n) => String(v || '').trim().slice(0, n);
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
const okPhone = (p) => /^[6-9]\d{9}$/.test(club.last10(p));

// ---------- Happiness Wall ----------
function wallData() {
  return {
    homes: q.all('SELECT * FROM homes WHERE is_live = 1 ORDER BY name'),
    wall: q.all(`SELECT d.*, h.name AS home, h.city AS home_city FROM donations d LEFT JOIN homes h ON h.id = d.home_id
      WHERE d.show_on_wall = 1 AND d.status IN ('shipped','received','thanked') ORDER BY d.id DESC LIMIT 30`),
    stats: q.get(`SELECT COUNT(*) donors, COALESCE(SUM(pieces),0) pieces, COUNT(DISTINCT home_id) homes FROM donations WHERE status IN ('shipped','received','thanked')`),
  };
}
router.get('/happiness', (req, res) => res.render('shop/happiness', { title: 'Happiness Wall', ...wallData(), form: {}, errors: [] }));
router.post('/happiness', (req, res) => {
  const b = req.body;
  if (b.website) return res.redirect('/happiness');
  const f = { name: clean(b.name, 80), phone: club.last10(b.phone), email: clean(b.email, 120), city: clean(b.city, 60), home_id: Number(b.home_id) || null,
    items: clean(b.items, 600), pieces: Math.max(1, Math.min(999, Number(b.pieces) || 1)), message: clean(b.message, 300), show_on_wall: b.show_on_wall ? 1 : 0 };
  const home = f.home_id && q.get('SELECT * FROM homes WHERE id = ? AND is_live = 1', f.home_id);
  const errors = [];
  if (!f.name) errors.push('Please enter your name.');
  if (!okPhone(f.phone)) errors.push('Please enter a valid 10-digit mobile number.');
  if (!home) errors.push('Please choose a home to send your clothes to.');
  if (!f.items) errors.push('Please tell us what you are sending.');
  if (errors.length) return res.status(400).render('shop/happiness', { title: 'Happiness Wall', ...wallData(), form: f, errors });
  const r = q.run('INSERT INTO donations (name, phone, email, city, home_id, items, pieces, message, show_on_wall) VALUES (?,?,?,?,?,?,?,?,?)',
    f.name, f.phone, f.email, f.city, f.home_id, f.items, f.pieces, f.message, f.show_on_wall);
  const ref = 'D' + r.lastInsertRowid;
  q.run(`INSERT INTO inquiries (kind, name, phone, message) VALUES ('donation', ?, ?, ?)`, f.name, f.phone, `[Happiness Wall ${ref}] ${f.pieces} pieces for ${home.name}: ${f.items}`);
  const st = settings();
  res.render('shop/happiness-thanks', { title: 'Thank you', ref, f, home,
    waLink: shop.whatsappLink(st.whatsapp, `Hi ${st.store_name}! Happiness Wall ${ref} — I've couriered ${f.pieces} pieces to ${home.name}. Courier & tracking no: `) });
});

// ---------- Nika Circle ----------
router.get('/circle', (req, res) => res.render('shop/circle', { title: 'Nika Circle', form: { referred_by: clean(req.query.ref, 20) }, errors: [], member: null }));
router.post('/circle', (req, res) => {
  const b = req.body;
  if (b.website) return res.redirect('/circle');
  const kids = [0, 1, 2].map((i) => ({ name: clean(b[`kid${i}_name`], 40), birthday: date(b[`kid${i}_birthday`]) })).filter((k) => k.birthday);
  const f = { name: clean(b.name, 80), phone: club.last10(b.phone), email: clean(b.email, 120), gender: ['f', 'm'].includes(b.gender) ? b.gender : null,
    birthday: date(b.birthday), anniversary: date(b.anniversary), spouse_name: clean(b.spouse_name, 80), spouse_phone: club.last10(b.spouse_phone),
    spouse_birthday: date(b.spouse_birthday), kids, referred_by: clean(b.referred_by, 20) };
  const errors = [];
  if (!f.name) errors.push('Please enter your name.');
  if (!okPhone(f.phone)) errors.push('Please enter a valid 10-digit mobile number.');
  if (f.spouse_phone && !okPhone(f.spouse_phone)) errors.push('Please check your spouse’s mobile number.');
  if (!b.consent) errors.push('Please tick the box so we may send you reminders and offers on WhatsApp.');
  if (errors.length) return res.status(400).render('shop/circle', { title: 'Nika Circle', form: f, errors, member: null });
  const member = club.joinMember(f);
  const st = settings();
  const share = `Hi! I shop handpicked salwar materials at The Nika ✨ Use my code ${member.ref_code} for ${st.ref_friend_pct}% off your first order: ${res.locals.siteUrl}/r/${member.ref_code}`;
  res.render('shop/circle', { title: 'Welcome to Nika Circle', form: {}, errors: [], member, shareLink: 'https://wa.me/?text=' + encodeURIComponent(share) });
});
// Referral landing link: applies the friend's code to the bag
router.get('/r/:code', (req, res) => {
  const code = clean(req.params.code, 20).toUpperCase();
  const m = q.get('SELECT name FROM members WHERE ref_code = ?', code);
  if (m) {
    if (!req.session.cart) req.session.cart = shop.newId();
    const cart = shop.getCart(req.session.cart);
    cart.coupon = code; shop.saveCart(cart);
    req.session.flash = `${m.name.split(' ')[0]} has gifted you ${settings().ref_friend_pct}% off your first order — it’s already applied to your bag ✨`;
  }
  res.redirect('/shop');
});

// ---------- Gift coupons ----------
const AMOUNTS = [500, 1000, 2000, 5000];
router.get('/gift', (req, res) => res.render('shop/gift', { title: 'Gift coupons', AMOUNTS, form: { amount: 1000 }, errors: [], payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off' }));
router.post('/gift', async (req, res, next) => {
  try {
    const b = req.body;
    const amount = Math.round(Number(b.amount === 'other' ? b.custom : b.amount) || 0);
    const f = { amount, from: clean(b.from, 60), email: clean(b.email, 120), phone: club.last10(b.phone), to: clean(b.to, 60), to_phone: club.last10(b.to_phone), message: clean(b.message, 300) };
    const errors = [];
    if (amount < 200 || amount > 50000) errors.push('Choose an amount between ₹200 and ₹50,000.');
    if (!f.from || !/^\S+@\S+\.\S+$/.test(f.email) || !okPhone(f.phone)) errors.push('Please enter your name, email and 10-digit mobile number.');
    if (!f.to) errors.push('Who is the gift for? Please enter their name.');
    if (f.to_phone && !okPhone(f.to_phone)) errors.push('Please check the recipient’s mobile number.');
    if (!pay.enabled() && !pay.demo()) errors.push('Online payment is not available right now. Please try again later.');
    if (errors.length) return res.status(400).render('shop/gift', { title: 'Gift coupons', AMOUNTS, form: f, errors, payMode: pay.enabled() ? 'live' : pay.demo() ? 'demo' : 'off' });
    const code = club.createGift({ amount, from: f.from, fromPhone: f.phone, to: f.to, toPhone: f.to_phone, message: f.message });
    const priced = { lines: [{ pid: 0, product: { name: `Gift coupon for ${f.to}`, slug: '', images: [] }, size: 'Gift', colour: '', qty: 1, unit: amount, total: amount }],
      subtotal: amount, discount: 0, shipping: 0, codFee: 0, total: amount, offer: null };
    const order = orders.create(priced, { name: f.from, email: f.email, phone: f.phone, address1: 'Digital gift coupon', address2: '', city: '-', state: '-', pincode: '000000' }, 'online', null);
    q.run(`UPDATE orders SET gift_code = ?, note = ? WHERE id = ?`, code, `Gift coupon ${code} for ${f.to}${f.to_phone ? ' (' + f.to_phone + ')' : ''}`, order.id);
    if (pay.enabled()) {
      const rzp = await pay.createOrder(order.total, order.number);
      q.run('UPDATE orders SET rzp_order_id = ? WHERE id = ?', rzp.id, order.id);
    }
    req.session.payOrder = order.id;
    res.redirect('/pay');
  } catch (e) { next(e); }
});

module.exports = router;
