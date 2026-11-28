// Catalogue, offers, cart and pricing.
const crypto = require('crypto');
const { q, settings } = require('./db');
const { parseRow } = require('./content');

const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const today = () => new Date().toISOString().slice(0, 10);

function liveProducts({ cat, fabric, collectionId, sort, search, featured, limit, excludeId } = {}) {
  const where = ['is_live = 1'], args = [];
  if (fabric) { where.push('fabric_type = ?'); args.push(fabric); }
  if (cat) { where.push('category = ?'); args.push(cat); }
  if (collectionId) { where.push('collection_id = ?'); args.push(collectionId); }
  if (featured) where.push('featured = 1');
  if (excludeId) { where.push('id != ?'); args.push(excludeId); }
  if (search) { where.push('(name LIKE ? OR description LIKE ? OR fabric LIKE ? OR work LIKE ?)'); const s = `%${search}%`; args.push(s, s, s, s); }
  const order = { low: 'price ASC', high: 'price DESC', new: 'id DESC' }[sort] || 'sort ASC, id DESC';
  return q.all(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`, ...args, limit || 200).map(parseRow);
}
const productBySlug = (slug) => parseRow(q.get('SELECT * FROM products WHERE slug = ? AND is_live = 1', slug));
const liveCollections = () => q.all('SELECT * FROM collections WHERE is_live = 1 ORDER BY sort, id DESC');
const heroCollection = () => q.get('SELECT * FROM collections WHERE is_live = 1 AND show_hero = 1 ORDER BY sort, id DESC LIMIT 1');
const liveTestimonials = () => q.all('SELECT * FROM testimonials WHERE is_live = 1 AND consent = 1 ORDER BY sort, id DESC LIMIT 6');

function activeOffers() {
  const d = today();
  return q.all(`SELECT * FROM offers WHERE is_live = 1 AND (starts_at IS NULL OR starts_at = '' OR starts_at <= ?)
                AND (ends_at IS NULL OR ends_at = '' OR ends_at >= ?) ORDER BY id DESC`, d, d);
}

function inStock(p, size) {
  const s = p.sizes || {};
  if (!size) return Object.values(s).some((n) => n > 0);
  return (s[size] || 0) > 0;
}

// ---- Cart ----
function newId() { return crypto.randomBytes(16).toString('hex'); }
function getCart(id) {
  const r = id && q.get('SELECT * FROM carts WHERE id = ?', id);
  return { id, items: r ? JSON.parse(r.items) : [], coupon: r ? r.coupon : null };
}
function saveCart(cart) {
  q.run(`INSERT INTO carts (id, items, coupon, updated_at) VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET items = excluded.items, coupon = excluded.coupon, updated_at = excluded.updated_at`,
    cart.id, JSON.stringify(cart.items), cart.coupon || null);
}

function findCoupon(code) {
  if (!code) return null;
  return activeOffers().find((o) => o.code && o.code === String(code).toUpperCase()) || require('./club').lookup(code);
}
function discountFor(offer, subtotal) {
  if (!offer || subtotal < (offer.min_order || 0)) return 0;
  const d = offer.kind === 'percent' ? Math.floor((subtotal * (offer.value || 0)) / 100) : (offer.value || 0);
  return Math.min(d, subtotal);
}

// Full price breakdown for a cart; payMethod 'cod' adds the COD fee.
function priceCart(cart, payMethod) {
  const st = settings();
  const lines = [];
  for (const it of cart.items) {
    const p = parseRow(q.get('SELECT * FROM products WHERE id = ? AND is_live = 1', it.pid));
    if (!p) continue;
    const avail = (p.sizes || {})[it.size] || 0;
    const qty = Math.max(1, Math.min(it.qty, 10));
    lines.push({ ...it, qty, product: p, unit: p.price, total: p.price * qty, available: avail, ok: avail >= qty });
  }
  const subtotal = lines.reduce((a, l) => a + l.total, 0);
  const offer = findCoupon(cart.coupon);
  let couponMsg = null;
  if (cart.coupon && !offer) couponMsg = 'This code is not valid or has expired.';
  else if (offer && subtotal < (offer.min_order || 0)) couponMsg = `Add ${inr(offer.min_order - subtotal)} more to use ${offer.code}.`;
  const discount = discountFor(offer, subtotal);
  const after = subtotal - discount;
  const shipping = subtotal === 0 || after >= Number(st.free_ship_above || 0) ? 0 : Number(st.shipping_fee || 0);
  const codFee = payMethod === 'cod' ? Number(st.cod_fee || 0) : 0;
  return { lines, subtotal, discount, shipping, codFee, total: after + shipping + codFee, offer: discount > 0 ? offer : null, couponMsg,
    count: lines.reduce((a, l) => a + l.qty, 0), allOk: lines.length > 0 && lines.every((l) => l.ok) };
}

// ---- Fallback illustration: a stitched kurta on a dress form with a sheer dupatta (used until real photos are added)
function shade(hex, f) {
  const c = String(hex || '#E9D8C4').replace('#', '').match(/../g).map((x) => parseInt(x, 16));
  const r = c.map((v) => Math.max(0, Math.min(255, Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f)))));
  return '#' + r.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}
let svgId = 0;
function flower(x, y, r, col) {
  let s = '';
  for (let a = 0; a < 5; a++) s += `<ellipse cx="${(x + r * Math.cos(a * 1.2566)).toFixed(1)}" cy="${(y + r * Math.sin(a * 1.2566)).toFixed(1)}" rx="${(r * 0.75).toFixed(1)}" ry="${(r * 0.75).toFixed(1)}" fill="${col}"/>`;
  return s + `<circle cx="${x}" cy="${y}" r="${(r * 0.55).toFixed(1)}" fill="#E9C46A"/>`;
}
function kurtaSVG(base, dup, motif, h = '90%', props = false) {
  const i = ++svgId % 100000, lo = shade(base, -0.16), hi = shade(base, 0.22);
  const body = 'M150 58 Q132 60 112 68 L100 75 Q86 110 77 152 L99 161 Q105 130 113 112 Q119 160 117 196 Q104 262 84 332 Q150 352 216 332 Q196 262 183 196 Q181 160 187 112 Q195 130 201 161 L223 152 Q214 110 200 75 L188 68 Q168 60 150 58 Z';
  let neck = '', butti = '', hem = '';
  for (let t = 0; t < 9; t++) neck += flower(150 + 15 * Math.cos(t / 8 * Math.PI), 62 + 22 * Math.sin(t / 8 * Math.PI), 2.6, motif);
  for (const [x, y] of [[130, 150], [170, 150], [150, 175], [124, 205], [176, 205], [150, 232], [116, 262], [184, 262], [150, 288], [132, 300], [168, 300]]) butti += flower(x, y, 2.2, motif);
  for (let k = 0; k < 10; k++) hem += flower(92 + k * 13.5, 322 + 4.5 * Math.sin(k / 9 * Math.PI), 2.4, motif);
  let pampas = '';
  if (props) {
    pampas = [[-14, 10, -18], [0, -8, 0], [14, 12, 16], [4, 30, 6], [-6, 34, -8]].map(([dx, dy, r]) => `<ellipse cx="${258 + dx}" cy="${230 + dy}" rx="9" ry="34" fill="#E9D8BF" transform="rotate(${r} ${258 + dx} ${230 + dy})" filter="url(#bl${i})"/>`).join('')
      + '<path d="M244 330 Q240 372 250 392 L278 392 Q288 372 284 330 Z" fill="#D9C2A7"/><ellipse cx="264" cy="330" rx="20" ry="5" fill="#C9AE8F"/>';
  }
  return `<svg viewBox="0 0 300 420" style="height:${h};max-width:96%" aria-hidden="true"><defs>
<linearGradient id="kg${i}" x1="0" x2="1"><stop offset="0" stop-color="${lo}"/><stop offset=".32" stop-color="${base}"/><stop offset=".55" stop-color="${hi}"/><stop offset=".75" stop-color="${base}"/><stop offset="1" stop-color="${lo}"/></linearGradient>
<linearGradient id="dg${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(dup, 0.25)}" stop-opacity=".92"/><stop offset=".5" stop-color="${dup}" stop-opacity=".78"/><stop offset="1" stop-color="${shade(dup, -0.12)}" stop-opacity=".9"/></linearGradient>
<filter id="sh${i}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter><filter id="bl${i}"><feGaussianBlur stdDeviation="1.6"/></filter></defs>
<ellipse cx="150" cy="400" rx="96" ry="12" fill="#7A5A44" opacity=".22" filter="url(#sh${i})"/>
<rect x="146" y="330" width="8" height="64" rx="3" fill="#B89A7C"/><ellipse cx="150" cy="396" rx="34" ry="6" fill="#B89A7C"/>
<path d="M150 30 Q162 30 164 46 L164 58 L136 58 L136 46 Q138 30 150 30 Z" fill="#E8D9C8"/>
<path d="${body}" fill="url(#kg${i})"/>
<path d="M130 210 Q126 270 112 325 M170 210 Q174 270 188 325 M150 214 L150 338" stroke="${lo}" stroke-width="1" fill="none" opacity=".35"/>
<path d="M136 62 Q150 90 164 62" fill="${shade(base, -0.08)}"/>${neck}${butti}
<path d="M86 322 Q150 340 214 322 L216 332 Q150 352 84 332 Z" fill="${shade(motif, 0.55)}" opacity=".9"/><path d="M86 322 Q150 340 214 322" stroke="#D4AF37" stroke-width="1.6" fill="none"/>${hem}
<path d="M106 68 C 92 140, 136 204, 206 244 C 228 256 238 300 232 372 L 214 374 C 218 306 208 268 192 258 C 126 222 92 150 98 72 Z" fill="url(#dg${i})"/>
<path d="M106 68 C 92 140, 136 204, 206 244 C 228 256 238 300 232 372" stroke="#D4AF37" stroke-width="1.4" fill="none" opacity=".8"/>${pampas}</svg>`;
}
const PALETTE = [['#C8632F', '#E9C9A8', '#F3E3CC'], ['#F1E3D3', '#D8B693', '#E65512'], ['#D9B48F', '#F3E3CC', '#7A3B1D'], ['#EAD2BE', '#C98E66', '#8A4B2A'], ['#8A4B2A', '#EAD2BE', '#F0B595'], ['#E9A27A', '#F6E1CF', '#FFFFFF']];
function productImage(p, i = 0, h, props) {
  const imgs = (p && p.images) || [];
  if (imgs[i]) return { src: imgs[i] };
  const pal = PALETTE[(p.id || 0) % PALETTE.length];
  const base = (p.colours && p.colours[0] && p.colours[0].hex) || pal[0];
  return { svg: kurtaSVG(base, (p.colours && p.colours[1] && p.colours[1].hex) || pal[1], pal[2] === base ? '#E65512' : pal[2], h, props) };
}
function whatsappLink(number, text) {
  const n = String(number || '').replace(/\D/g, '');
  if (!n) return null;
  return `https://wa.me/${n.length === 10 ? '91' + n : n}?text=${encodeURIComponent(text)}`;
}

module.exports = { inr, liveProducts, productBySlug, liveCollections, heroCollection, liveTestimonials, activeOffers, inStock,
  newId, getCart, saveCart, findCoupon, priceCart, productImage, kurtaSVG, whatsappLink };
