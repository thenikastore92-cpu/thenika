// Back office: finance, stock, inquiries, staff overview and the season switch.
const express = require('express');
const { q, settings, setSetting, log } = require('../db');
const C = require('../content');
const shop = require('../shop');
const { THEMES, ORDER, seasonFor, resolveTheme } = require('../themes');
const wabot = require('../wabot');
const router = express.Router();

const go = (req, res, url, msg) => { if (msg) req.session.flash = msg; res.redirect(url); };
const owner = (req, res, next) => (req.user.role === 'owner' ? next() : res.status(403).render('admin/msg', { title: 'Owner only', text: 'Only the owner can open this page.' }));
const int = (v) => Math.max(0, Math.round(Number(String(v ?? '').replace(/[,₹\s]/g, '')) || 0));
const ymd = (d = new Date()) => new Date(d.getTime() + 330 * 60e3).toISOString().slice(0, 10); // India date
const ym = (s) => (/^\d{4}-\d{2}$/.test(String(s || '')) ? s : ymd().slice(0, 7));

const INCOME_CATS = ['WhatsApp / phone sale', 'Shop / exhibition sale', 'Instagram sale', 'Other income'];
const EXPENSE_CATS = ['Stock purchase', 'Courier & packing', 'Ads & marketing', 'Staff salary', 'Rent & utilities', 'Website & apps', 'Payment gateway fees', 'Other expense'];
const MODES = ['UPI', 'Cash', 'Bank transfer', 'Card', 'Other'];
const INQ_KINDS = { general: 'General question', product: 'Product question', order: 'Order help', bulk: 'Bulk / wholesale', stitching: 'Stitching request', return: 'Return / exchange' };
const INQ_STATUS = [['new', 'New'], ['replied', 'Replied'], ['follow', 'Follow up'], ['closed', 'Closed']];
const SALE = `pay_status IN ('paid','cod') AND status NOT IN ('cancelled','returned','awaiting_payment')`;

router.use((req, res, next) => {
  res.locals.newInquiries = q.get(`SELECT COUNT(*) n FROM inquiries WHERE status = 'new' AND kind != 'wa_click'`).n;
  res.locals.INQ_KINDS = INQ_KINDS;
  res.locals.waWaiting = q.get('SELECT COUNT(*) n FROM wa_chats WHERE needs_reply = 1').n;
  next();
});

// ---------- Season / theme quick switch (owner) ----------
router.post('/season', owner, (req, res) => {
  const t = req.body.theme;
  if (t !== 'auto' && !THEMES[t]) return go(req, res, '/admin');
  setSetting('theme', t);
  req.session.previewTheme = null;
  const name = t === 'auto' ? `Automatic (now ${THEMES[seasonFor()].name})` : THEMES[t].name;
  log(req.user.id, 'changed store season', name);
  const back = String(req.body.back || '/admin');
  go(req, res, back.startsWith('/admin') ? back : '/admin', `Store theme: ${name} is now live.`);
});

// ---------- Finance (owner) ----------
function monthSummary(month) {
  const online = q.get(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s, COALESCE(SUM(shipping + cod_fee),0) ship FROM orders WHERE ${SALE} AND substr(datetime(created_at,'+330 minutes'),1,7) = ?`, month);
  const rows = q.all('SELECT kind, category, SUM(amount) s FROM ledger WHERE substr(day,1,7) = ? GROUP BY kind, category', month);
  const other = rows.filter((r) => r.kind === 'income').reduce((a, r) => a + r.s, 0);
  const spent = rows.filter((r) => r.kind === 'expense').reduce((a, r) => a + r.s, 0);
  return { month, online, other, spent, income: online.s + other, net: online.s + other - spent,
    byCat: rows.filter((r) => r.kind === 'expense').sort((a, b) => b.s - a.s), incomeCats: rows.filter((r) => r.kind === 'income') };
}
function lastMonths(n, end) {
  const out = []; let [y, m] = end.split('-').map(Number);
  for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); m -= 1; if (!m) { m = 12; y -= 1; } }
  return out;
}
router.get('/finance', owner, (req, res) => {
  const month = ym(req.query.m);
  const cur = monthSummary(month);
  const trend = lastMonths(6, month).reverse().map(monthSummary);
  res.render('admin/finance', {
    title: 'Finance', month, cur, trend, INCOME_CATS, EXPENSE_CATS, MODES, today: ymd(),
    entries: q.all(`SELECT l.*, u.name AS by_name FROM ledger l LEFT JOIN users u ON u.id = l.user_id WHERE substr(day,1,7) = ? ORDER BY day DESC, id DESC`, month),
    orders: q.all(`SELECT id, number, name, total, pay_method, created_at FROM orders WHERE ${SALE} AND substr(datetime(created_at,'+330 minutes'),1,7) = ? ORDER BY id DESC`, month),
    stockValue: stockValue(),
  });
});
router.post('/finance', owner, (req, res) => {
  const kind = req.body.kind === 'expense' ? 'expense' : 'income';
  const cats = kind === 'income' ? INCOME_CATS : EXPENSE_CATS;
  const amount = int(req.body.amount);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.body.day || '') ? req.body.day : ymd();
  if (!amount) return go(req, res, '/admin/finance?m=' + day.slice(0, 7), 'Enter an amount.');
  q.run('INSERT INTO ledger (kind, day, category, amount, mode, note, user_id) VALUES (?,?,?,?,?,?,?)', kind, day,
    cats.includes(req.body.category) ? req.body.category : cats[cats.length - 1], amount, MODES.includes(req.body.mode) ? req.body.mode : 'Other',
    String(req.body.note || '').trim().slice(0, 300), req.user.id);
  log(req.user.id, `added ${kind}`, `${shop.inr(amount)} ${req.body.category || ''}`);
  go(req, res, '/admin/finance?m=' + day.slice(0, 7), `${kind === 'income' ? 'Income' : 'Expense'} of ${shop.inr(amount)} saved.`);
});
router.post('/finance/:id/delete', owner, (req, res) => {
  const e = q.get('SELECT * FROM ledger WHERE id = ?', req.params.id);
  if (e) { q.run('DELETE FROM ledger WHERE id = ?', e.id); log(req.user.id, `deleted ${e.kind}`, `${shop.inr(e.amount)} ${e.category}`); }
  go(req, res, '/admin/finance?m=' + (e ? e.day.slice(0, 7) : ''), 'Entry removed.');
});
router.get('/finance.csv', owner, (req, res) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['date', 'type', 'category', 'amount', 'mode', 'reference', 'note'].join(',')];
  q.all(`SELECT * FROM orders WHERE ${SALE} ORDER BY id`).forEach((o) => lines.push([o.created_at.slice(0, 10), 'income', 'Website order', o.total, o.pay_method, o.number, o.name].map(esc).join(',')));
  q.all('SELECT * FROM ledger ORDER BY day, id').forEach((l) => lines.push([l.day, l.kind, l.category, l.amount, l.mode, '', l.note].map(esc).join(',')));
  res.type('text/csv').attachment('the-nika-accounts.csv').send(lines.join('\n'));
});

// ---------- Stock ----------
function stockRows() {
  const sold = {};
  for (const o of q.all(`SELECT items FROM orders WHERE ${SALE} AND created_at >= datetime('now','-30 days')`)) {
    for (const it of JSON.parse(o.items || '[]')) sold[it.pid] = (sold[it.pid] || 0) + it.qty;
  }
  return q.all('SELECT * FROM products ORDER BY name').map(C.parseRow).map((p) => {
    const live = p.is_live ? p : (p.pending || p);
    const sizes = p.sizes && Object.keys(p.sizes).length ? p.sizes : (p.pending && p.pending.sizes) || {};
    const qty = Object.values(sizes).reduce((a, n) => a + n, 0);
    return { id: p.id, name: live.name || p.name || 'Untitled', price: live.price || 0, cost: p.cost, sizes, qty, sold30: sold[p.id] || 0, is_live: p.is_live, slug: live.slug };
  });
}
function stockValue() {
  return stockRows().reduce((a, r) => ({ pieces: a.pieces + r.qty, retail: a.retail + r.qty * r.price, cost: a.cost + r.qty * (r.cost || 0) }), { pieces: 0, retail: 0, cost: 0 });
}
router.get('/stock', (req, res) => {
  const f = req.query.f || '';
  let rows = stockRows();
  if (f === 'low') rows = rows.filter((r) => r.qty <= 2);
  res.render('admin/stock', { title: 'Stock', rows, f, total: stockValue(),
    history: q.all('SELECT s.*, p.name AS pname, u.name AS by_name FROM stock_log s LEFT JOIN products p ON p.id = s.product_id LEFT JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 25') });
});
router.post('/stock/:id', (req, res) => {
  const p = q.get('SELECT * FROM products WHERE id = ?', req.params.id);
  if (!p) return go(req, res, '/admin/stock');
  const sizes = JSON.parse(p.sizes || '{}');
  const key = Object.keys(sizes)[0] || 'Free Size';
  const before = Object.values(sizes).reduce((a, n) => a + n, 0);
  let after;
  if (req.body.action === 'add') after = before + int(req.body.qty);
  else if (req.body.action === 'remove') after = Math.max(0, before - int(req.body.qty));
  else after = int(req.body.qty);
  const next = Object.keys(sizes).length > 1 ? sizes : { [key]: after };
  if (Object.keys(sizes).length > 1) return go(req, res, '/admin/stock', 'This product has several sizes — edit its stock on the product page.');
  q.run('UPDATE products SET sizes = ? WHERE id = ?', JSON.stringify(next), p.id);
  if (p.pending_json) { const pj = JSON.parse(p.pending_json); pj.sizes = next; q.run('UPDATE products SET pending_json = ? WHERE id = ?', JSON.stringify(pj), p.id); }
  if (req.user.role === 'owner' && req.body.cost !== undefined && req.body.cost !== '') q.run('UPDATE products SET cost = ? WHERE id = ?', int(req.body.cost), p.id);
  if (after !== before) {
    q.run('INSERT INTO stock_log (product_id, change, after, reason, user_id) VALUES (?,?,?,?,?)', p.id, after - before, after, String(req.body.reason || '').trim().slice(0, 120) || (after > before ? 'New stock' : 'Adjusted'), req.user.id);
    log(req.user.id, 'updated stock', `${p.name || 'product'}: ${before} → ${after}`);
  }
  go(req, res, '/admin/stock' + (req.body.f ? '?f=' + encodeURIComponent(req.body.f) : ''), `Stock saved — ${after} in stock.`);
});

// ---------- Inquiries ----------
router.get('/inquiries', (req, res) => {
  const f = INQ_STATUS.some((s) => s[0] === req.query.status) ? req.query.status : '';
  const list = q.all(`SELECT i.*, u.name AS by_name FROM inquiries i LEFT JOIN users u ON u.id = i.handled_by WHERE kind != 'wa_click' ${f ? 'AND status = ?' : ''} ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'follow' THEN 1 ELSE 2 END, id DESC LIMIT 300`, ...(f ? [f] : []));
  const clicks = q.all(`SELECT product_name, COUNT(*) n FROM inquiries WHERE kind = 'wa_click' AND created_at >= datetime('now','-30 days') GROUP BY product_name ORDER BY n DESC LIMIT 10`);
  const clickTotal = q.get(`SELECT COUNT(*) n FROM inquiries WHERE kind = 'wa_click' AND created_at >= datetime('now','-30 days')`).n;
  res.render('admin/inquiries', { title: 'Inquiries', list, f, INQ_STATUS, clicks, clickTotal,
    reply: (i) => shop.whatsappLink(i.phone, `Hi ${i.name || ''}, this is ${settings().store_name}. Thank you for your message${i.product_name ? ' about ' + i.product_name : ''}! `) });
});
router.post('/inquiries/:id', (req, res) => {
  const i = q.get('SELECT * FROM inquiries WHERE id = ?', req.params.id);
  if (!i) return go(req, res, '/admin/inquiries');
  const status = INQ_STATUS.some((s) => s[0] === req.body.status) ? req.body.status : i.status;
  q.run(`UPDATE inquiries SET status = ?, note = ?, handled_by = ?, updated_at = datetime('now') WHERE id = ?`, status, String(req.body.note ?? i.note ?? '').slice(0, 1000), req.user.id, i.id);
  log(req.user.id, 'updated inquiry', `#${i.id} ${i.name || ''}: ${status}`);
  go(req, res, '/admin/inquiries' + (req.body.f ? '?status=' + encodeURIComponent(req.body.f) : ''), 'Inquiry updated.');
});

// ---------- WhatsApp inbox & bot ----------
router.get('/whatsapp', (req, res) => {
  const chats = q.all(`SELECT c.*, (SELECT body FROM wa_messages m WHERE m.phone = c.phone ORDER BY id DESC LIMIT 1) AS last_body,
    (SELECT created_at FROM wa_messages m WHERE m.phone = c.phone ORDER BY id DESC LIMIT 1) AS last_at FROM wa_chats c ORDER BY c.needs_reply DESC, last_at DESC LIMIT 200`);
  const cur = req.query.c ? q.get('SELECT * FROM wa_chats WHERE phone = ?', wabot.norm(req.query.c)) : null;
  const thread = cur ? q.all('SELECT m.*, u.name AS by_name FROM wa_messages m LEFT JOIN users u ON u.id = m.by_user WHERE m.phone = ? ORDER BY m.id', cur.phone) : [];
  const open = cur && cur.last_in && Date.now() - new Date(cur.last_in).getTime() < 24 * 3600e3;
  res.render('admin/whatsapp', { title: 'WhatsApp', chats, cur, thread, open, live: wabot.live(), hasTemplate: wabot.hasTemplate(), s: settings(), MENU: wabot.MENU });
});
router.post('/whatsapp/send', async (req, res) => {
  const phone = wabot.norm(req.body.phone), text = String(req.body.text || '').trim().slice(0, 4000);
  if (!phone || !text) return go(req, res, '/admin/whatsapp?c=' + phone);
  const status = await wabot.send(phone, { text }, req.user.id);
  q.run('UPDATE wa_chats SET needs_reply = 0 WHERE phone = ?', phone);
  log(req.user.id, 'replied on WhatsApp', '+' + phone);
  go(req, res, '/admin/whatsapp?c=' + phone, status.startsWith('failed') ? 'WhatsApp did not accept the message: ' + status.slice(8) : status === 'practice' ? 'Saved (practice mode — not sent to WhatsApp yet).' : 'Sent.');
});
router.post('/whatsapp/chat', (req, res) => {
  const phone = wabot.norm(req.body.phone);
  const a = req.body.action;
  if (a === 'pause') q.run('UPDATE wa_chats SET bot_paused = 1 WHERE phone = ?', phone);
  if (a === 'resume') q.run(`UPDATE wa_chats SET bot_paused = 0, state = '' WHERE phone = ?`, phone);
  if (a === 'done') q.run('UPDATE wa_chats SET needs_reply = 0 WHERE phone = ?', phone);
  go(req, res, '/admin/whatsapp?c=' + phone, { pause: 'Bot paused for this chat — you are replying yourself.', resume: 'Bot is answering this chat again.', done: 'Marked as answered.' }[a]);
});
router.post('/whatsapp/try', async (req, res) => {
  const phone = wabot.norm(req.body.phone || '919999900000');
  const site = process.env.SITE_URL || `${req.protocol}://${req.get('host')}`;
  await wabot.incoming({ phone, name: String(req.body.name || 'Test customer').slice(0, 60), text: String([].concat(req.body.text || []).find((t) => String(t).trim()) || 'Hi').slice(0, 1000), kind: 'text' }, site);
  res.redirect('/admin/whatsapp?c=' + phone + '#end');
});
router.post('/whatsapp/settings', owner, (req, res) => {
  setSetting('wa_bot', req.body.wa_bot ? '1' : '0');
  setSetting('wa_order_updates', req.body.wa_order_updates ? '1' : '0');
  setSetting('wa_welcome', String(req.body.wa_welcome || '').trim().slice(0, 500));
  setSetting('wa_hours', String(req.body.wa_hours || '').trim().slice(0, 80));
  log(req.user.id, 'updated WhatsApp bot settings', '');
  go(req, res, '/admin/whatsapp', 'WhatsApp bot settings saved.');
});

module.exports = router;
module.exports.stockValue = stockValue;
module.exports.monthSummary = monthSummary;
module.exports.ymd = ymd;
