// WhatsApp sales bot (WhatsApp Business Cloud API by Meta).
// Without API keys it runs in PRACTICE mode: nothing is sent to WhatsApp, and the owner can try
// the bot from Admin → WhatsApp → Try the bot. Every chat is saved for the admin inbox.
const crypto = require('crypto');
const { q, settings } = require('./db');
const shop = require('./shop');
const orders = require('./orders');

// Keys can be set in the server's .env or pasted by the owner in Admin → WhatsApp → Connection (saved in the database).
const cfg = (k) => settings()['wa_cfg_' + k] || process.env['WA_' + k.toUpperCase()] || '';
if (!settings().wa_cfg_verify_token && !process.env.WA_VERIFY_TOKEN) q.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('wa_cfg_verify_token', ?)", crypto.randomBytes(10).toString('hex'));
const live = () => Boolean(cfg('token') && cfg('phone_id'));

q.run(`CREATE TABLE IF NOT EXISTS wa_messages (id INTEGER PRIMARY KEY, phone TEXT NOT NULL, name TEXT, dir TEXT NOT NULL,
  body TEXT, kind TEXT, by_user INTEGER, wa_id TEXT, status TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
q.run(`CREATE TABLE IF NOT EXISTS wa_chats (phone TEXT PRIMARY KEY, name TEXT, state TEXT, ctx TEXT, bot_paused INTEGER DEFAULT 0,
  needs_reply INTEGER DEFAULT 0, last_in TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);

const norm = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
const last10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);

// ---------- Sending ----------
async function api(body) {
  const r = await fetch(`https://graph.facebook.com/v21.0/${cfg('phone_id')}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${cfg('token')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message || `WhatsApp API error ${r.status}`);
  return data?.messages?.[0]?.id || null;
}
// A reply is { text } or { text, buttons: [[id, title]...] (max 3) } or { text, list: { button, rows: [[id, title, desc]] } }
function toPayload(to, m) {
  if (m.buttons) return { to, type: 'interactive', interactive: { type: 'button', body: { text: m.text },
    action: { buttons: m.buttons.slice(0, 3).map(([id, title]) => ({ type: 'reply', reply: { id, title: title.slice(0, 20) } })) } } };
  if (m.list) return { to, type: 'interactive', interactive: { type: 'list', body: { text: m.text },
    action: { button: m.list.button.slice(0, 20), sections: [{ title: 'Menu', rows: m.list.rows.slice(0, 10).map(([id, title, description]) => ({ id, title: title.slice(0, 24), description: (description || '').slice(0, 72) })) }] } } };
  return { to, type: 'text', text: { body: m.text.slice(0, 4000), preview_url: true } };
}
async function send(phone, m, byUser) {
  const to = norm(phone);
  let waId = null, status = live() ? 'sent' : 'practice';
  if (live()) { try { waId = await api(toPayload(to, m)); } catch (e) { status = 'failed: ' + e.message.slice(0, 120); } }
  q.run('INSERT INTO wa_messages (phone, dir, body, kind, by_user, wa_id, status) VALUES (?,?,?,?,?,?,?)', to, 'out', m.text,
    m.buttons ? 'buttons:' + JSON.stringify(m.buttons) : m.list ? 'list:' + JSON.stringify(m.list.rows) : byUser ? 'staff' : 'bot', byUser || null, waId, status);
  return status;
}
async function sendTemplate(phone, params, fallbackText) {
  const to = norm(phone);
  if (!live() || !cfg('order_template')) return null;
  let status = 'sent', waId = null;
  try {
    waId = await api({ to, type: 'template', template: { name: cfg('order_template'), language: { code: cfg('template_lang') || 'en' },
      components: [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t).slice(0, 200) })) }] } });
  } catch (e) { status = 'failed: ' + e.message.slice(0, 120); }
  q.run('INSERT INTO wa_messages (phone, dir, body, kind, wa_id, status) VALUES (?,?,?,?,?,?)', to, 'out', fallbackText, 'template', waId, status);
  return status;
}

// ---------- The bot ----------
const MENU = [
  ['new', 'New arrivals', 'See our latest salwar materials'],
  ['offers', 'Offers', 'Running discounts & coupon codes'],
  ['track', 'Track my order', 'Status of an order you placed'],
  ['help', 'Delivery & returns', 'Shipping, COD and exchanges'],
  ['human', 'Talk to us', 'Chat with The Nika team'],
];
function menu(st, greet) {
  return { text: `${greet ? `Hi${greet === true ? '' : ' ' + greet}! ✨ Welcome to ${st.store_name}.\n` : ''}${st.wa_welcome || 'Handpicked unique salwar materials — top, bottom & dupatta.'}\n\nWhat would you like to do?`,
    list: { button: 'Choose an option', rows: MENU } };
}
function chat(phone) { return q.get('SELECT * FROM wa_chats WHERE phone = ?', phone) || { phone, state: '', ctx: null, bot_paused: 0 }; }
function setChat(phone, f) {
  const c = chat(phone);
  const n = { ...c, ...f };
  q.run(`INSERT INTO wa_chats (phone, name, state, ctx, bot_paused, needs_reply, last_in, updated_at) VALUES (?,?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(phone) DO UPDATE SET name=excluded.name, state=excluded.state, ctx=excluded.ctx, bot_paused=excluded.bot_paused,
    needs_reply=excluded.needs_reply, last_in=excluded.last_in, updated_at=excluded.updated_at`,
    phone, n.name || null, n.state || '', n.ctx || null, n.bot_paused ? 1 : 0, n.needs_reply ? 1 : 0, n.last_in || null);
}
function handover(phone, name, kind, message, productName) {
  q.run('INSERT INTO inquiries (kind, name, phone, product_name, message) VALUES (?,?,?,?,?)', kind, name || 'WhatsApp customer', '+' + phone, productName || null, `[WhatsApp] ${message}`);
  setChat(phone, { needs_reply: 1, state: '' });
}

function reply(phone, name, input, st, siteUrl) {
  const text = String(input || '').trim();
  const low = text.toLowerCase();
  const c = chat(phone);
  const out = [];
  // Order number anywhere in the message
  const num = text.toUpperCase().match(/NIKA-\d{6}-[0-9A-F]{6}/);
  if (num || c.state === 'track') {
    if (!num) { setChat(phone, { state: '' }); return [{ text: 'I couldn’t find an order number in that. It looks like NIKA-261128-A1B2C3 (it’s in your order email). Send it again or reply MENU.' }]; }
    const o = orders.byNumber(num[0]);
    setChat(phone, { state: '' });
    if (!o || last10(o.phone) !== last10(phone)) return [{ text: `I couldn’t find order ${num[0]} for this WhatsApp number. Please check the number, or tap below to talk to us.`, buttons: [['human', 'Talk to us'], ['menu', 'Main menu']] }];
    return [{ text: `Order ${o.number}\nStatus: *${orders.statusLabel(o.status)}*\nTotal: ${shop.inr(o.total)} (${o.pay_method === 'cod' ? 'Cash on delivery' : o.pay_status === 'paid' ? 'Paid' : 'Payment pending'})\nItems: ${o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}\n\nDetails: ${siteUrl}/order/${o.number}?t=${o.token}`, buttons: [['human', 'Ask about it'], ['menu', 'Main menu']] }];
  }
  if (c.state === 'pick' && /^\d{1,2}$/.test(text)) {
    const ids = JSON.parse(c.ctx || '[]');
    const pid = ids[Number(text) - 1];
    const p = pid ? q.get('SELECT * FROM products WHERE id = ? AND is_live = 1', pid) : null;
    if (p) {
      handover(phone, name, 'order', `Wants to order: ${p.name} (${shop.inr(p.price)})`, p.name);
      return [{ text: `Lovely choice — *${p.name}* (${shop.inr(p.price)}) 💛\nOur team will message you here shortly to confirm colour, delivery and payment (UPI or Cash on delivery).\n\nPrefer to order yourself? ${siteUrl}/product/${p.slug}` }];
    }
  }
  if (c.state === 'human' && !/^(menu|hi|hello|hey|start)$/.test(low)) {
    handover(phone, name, 'general', text);
    return [{ text: `Thank you! 🙏 We’ve passed your message to the ${st.store_name} team — someone will reply here soon${st.wa_hours ? ' (' + st.wa_hours + ')' : ''}.` }];
  }
  const choice = (MENU.find((m) => m[0] === low) || [])[0]
    || (/^(hi|hii+|hello|hey|start|menu|hai|namaste|vanakkam)\b/.test(low) || !c.last_in ? 'menu' : null)
    || (/(new|latest|arrival|collection|catalog|catalogue|show|design)/.test(low) ? 'new' : null)
    || (/(offer|discount|coupon|sale|code)/.test(low) ? 'offers' : null)
    || (/(track|status|where is my|order no|order number)/.test(low) ? 'track' : null)
    || (/(deliver|shipping|courier|return|exchange|cod|cash on)/.test(low) ? 'help' : null)
    || (/(price|cost|rate|how much|available|stock)/.test(low) ? 'new' : null);
  switch (choice) {
    case 'menu': setChat(phone, { state: '' }); out.push(menu(st, c.last_in ? null : (name ? name.split(' ')[0] : true))); break;
    case 'new': {
      const list = shop.liveProducts({ sort: 'new', limit: 5 });
      if (!list.length) { out.push({ text: 'New designs are being added — please check back soon!', buttons: [['human', 'Talk to us'], ['menu', 'Main menu']] }); break; }
      setChat(phone, { state: 'pick', ctx: JSON.stringify(list.map((p) => p.id)) });
      out.push({ text: `✨ *New arrivals*\n\n${list.map((p, i) => `*${i + 1}.* ${p.name} — ${shop.inr(p.price)}${p.mrp > p.price ? ` ~${shop.inr(p.mrp)}~` : ''}\n${siteUrl}/product/${p.slug}`).join('\n\n')}\n\nReply with the *number* to order, or browse everything: ${siteUrl}/shop` });
      break;
    }
    case 'offers': {
      const offers = shop.activeOffers();
      out.push({ text: offers.length ? `🎁 *Offers running now*\n\n${offers.map((o) => `• ${o.title}${o.code ? ` — use code *${o.code}*` : ''}${o.min_order ? ` (orders above ${shop.inr(o.min_order)})` : ''}`).join('\n')}\n\nShop: ${siteUrl}/shop` : `No offers running right now — but free shipping on orders above ${shop.inr(Number(st.free_ship_above) || 0)}!`, buttons: [['new', 'New arrivals'], ['menu', 'Main menu']] });
      break;
    }
    case 'track': setChat(phone, { state: 'track' }); out.push({ text: 'Please send your order number — it looks like *NIKA-261128-A1B2C3* and is in your order confirmation.' }); break;
    case 'help': out.push({ text: `🚚 *Delivery*: across India, packed in 1–2 working days. Shipping ${shop.inr(Number(st.shipping_fee) || 0)}, free above ${shop.inr(Number(st.free_ship_above) || 0)}.\n💵 *Cash on delivery*: ${st.cod_enabled === '1' ? 'available' + (Number(st.cod_fee) ? ` (+${shop.inr(Number(st.cod_fee))})` : '') : 'not available'}.\n🔁 *Returns/exchange*: within ${st.return_days || 7} days, unused with tags.\n\nFull details: ${siteUrl}/pages/shipping`, buttons: [['human', 'Talk to us'], ['menu', 'Main menu']] }); break;
    case 'human': setChat(phone, { state: 'human' }); out.push({ text: 'Sure! Please type your question (you can also send photos of a design you like) and our team will reply here.' }); break;
    default:
      handover(phone, name, 'general', text);
      out.push({ text: `Thanks for your message! Our team will reply here soon. Meanwhile, you can:`, buttons: [['new', 'New arrivals'], ['offers', 'Offers'], ['menu', 'Main menu']] });
  }
  return out;
}

// Handle one incoming customer message (from Meta's webhook or the practice simulator).
async function incoming({ phone, name, text, kind = 'text', waId = null }, siteUrl) {
  const p = norm(phone);
  const st = settings();
  q.run('INSERT INTO wa_messages (phone, name, dir, body, kind, wa_id) VALUES (?,?,?,?,?,?)', p, name || null, 'in', text, kind, waId);
  const c = chat(p);
  if (st.wa_bot === '0' || c.bot_paused) { setChat(p, { name: name || c.name, needs_reply: 1, last_in: new Date().toISOString() }); return []; }
  const replies = kind === 'text' || kind === 'button' ? reply(p, name, text, st, siteUrl)
    : (handover(p, name, 'general', `Sent a ${kind}`), [{ text: 'Thank you! Our team will look at this and reply here soon. 🙏' }]);
  setChat(p, { name: name || c.name, last_in: new Date().toISOString() });
  for (const m of replies) await send(p, m);
  return replies;
}

// Order updates to the customer (needs an approved utility template when the customer hasn't messaged in 24h).
async function orderUpdate(o) {
  if (!o || !o.phone) return null;
  const text = `Hi ${o.name.split(' ')[0]}, your ${settings().store_name} order ${o.number} is now: ${orders.statusLabel(o.status)}.`;
  const c = chat(norm(o.phone));
  const recent = c.last_in && Date.now() - new Date(c.last_in).getTime() < 23.5 * 3600e3;
  if (recent) return send(o.phone, { text });
  return sendTemplate(o.phone, [o.name.split(' ')[0], o.number, orders.statusLabel(o.status)], text);
}

function verifySignature(raw, header) {
  const secret = cfg('app_secret');
  if (!secret) return false; // never accept webhook calls until the Meta app secret is configured
  const exp = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(exp), b = Buffer.from(String(header || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { live, send, incoming, orderUpdate, verifySignature, verifyToken: () => cfg('verify_token'), cfg, norm, MENU, hasTemplate: () => Boolean(cfg('order_template')) };
