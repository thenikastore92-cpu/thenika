// Orders: creation from a cart, payment confirmation and stock updates.
const crypto = require('crypto');
const { q } = require('./db');

const STATUSES = [
  ['awaiting_payment', 'Awaiting payment'], ['placed', 'New order'], ['confirmed', 'Confirmed'], ['packed', 'Packed'],
  ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['returned', 'Returned'],
];
const statusLabel = (s) => (STATUSES.find((x) => x[0] === s) || [s, s])[1];

function orderNumber() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `NIKA-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function create(priced, c, payMethod, coupon) {
  const items = priced.lines.map((l) => ({ pid: l.pid, name: l.product.name, slug: l.product.slug, size: l.size, colour: l.colour,
    qty: l.qty, unit: l.unit, total: l.total, image: (l.product.images || [])[0] || null }));
  const number = orderNumber(), token = crypto.randomBytes(12).toString('hex');
  const cod = payMethod === 'cod';
  const r = q.run(`INSERT INTO orders (number, token, name, email, phone, address1, address2, city, state, pincode, items,
      subtotal, discount, shipping, cod_fee, total, coupon, pay_method, pay_status, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    number, token, c.name, c.email, c.phone, c.address1, c.address2, c.city, c.state, c.pincode, JSON.stringify(items),
    priced.subtotal, priced.discount, priced.shipping, priced.codFee, priced.total, priced.offer ? priced.offer.code : null,
    payMethod, cod ? 'cod' : 'pending', cod ? 'placed' : 'awaiting_payment');
  const order = get(Number(r.lastInsertRowid));
  if (cod) { applyStock(order); require('./club').onOrderConfirmed(order); notify(order); }
  return order;
}

function get(id) {
  const o = q.get('SELECT * FROM orders WHERE id = ?', id);
  if (o) o.items = JSON.parse(o.items || '[]');
  return o;
}
function byNumber(number) {
  const o = q.get('SELECT * FROM orders WHERE number = ?', number);
  if (o) o.items = JSON.parse(o.items || '[]');
  return o;
}

// Reduce stock once per order. Notes a warning on the order if any size ran out meanwhile.
function applyStock(order) {
  q.tx(() => {
    const fresh = q.get('SELECT stock_applied FROM orders WHERE id = ?', order.id);
    if (fresh.stock_applied) return;
    const short = [];
    for (const it of order.items) {
      const p = q.get('SELECT sizes FROM products WHERE id = ?', it.pid);
      if (!p) continue;
      const sizes = JSON.parse(p.sizes || '{}');
      if ((sizes[it.size] || 0) < it.qty) short.push(`${it.name} (${it.size})`);
      sizes[it.size] = Math.max(0, (sizes[it.size] || 0) - it.qty);
      q.run('UPDATE products SET sizes = ? WHERE id = ?', JSON.stringify(sizes), it.pid);
    }
    q.run(`UPDATE orders SET stock_applied = 1, note = CASE WHEN ? != '' THEN 'Stock ran short for: ' || ? ELSE note END WHERE id = ?`,
      short.join(', '), short.join(', '), order.id);
  });
}

function markPaid(order, paymentId) {
  if (order.pay_status === 'paid') return;
  q.run(`UPDATE orders SET pay_status = 'paid', rzp_payment_id = ?, status = CASE WHEN status = 'awaiting_payment' THEN 'placed' ELSE status END,
         updated_at = datetime('now') WHERE id = ?`, paymentId || null, order.id);
  applyStock(order);
  require('./club').onOrderConfirmed(get(order.id));
  notify(get(order.id));
}
// WhatsApp the customer when an order is placed or its status changes (only when the WhatsApp API is connected).
function notify(order) {
  try {
    const { settings } = require('./db');
    if (settings().wa_order_updates === '0') return;
    require('./wabot').orderUpdate(order).catch(() => {});
  } catch (e) { console.error('wa notify', e.message); }
}
function markFailed(order) {
  if (order.pay_status === 'paid') return;
  q.run(`UPDATE orders SET pay_status = 'failed', updated_at = datetime('now') WHERE id = ?`, order.id);
}

module.exports = { STATUSES, statusLabel, create, get, byNumber, markPaid, markFailed, notify };
