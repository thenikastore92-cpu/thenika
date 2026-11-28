// Nika Circle (members, referrals, special-date reminders), personal codes (rewards, gift coupons)
// and the Happiness Wall (clothes donations to orphanages & old-age homes).
const crypto = require('crypto');
const { q, settings, setSetting, log } = require('./db');

q.run(`CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY, name TEXT, phone TEXT UNIQUE, email TEXT, gender TEXT,
  birthday TEXT, anniversary TEXT, spouse_name TEXT, spouse_phone TEXT, spouse_birthday TEXT, kids TEXT,
  ref_code TEXT UNIQUE, referred_by INTEGER, consent INTEGER DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
q.run(`CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT, pct INTEGER DEFAULT 0, amount INTEGER DEFAULT 0,
  balance INTEGER DEFAULT 0, min_order INTEGER DEFAULT 0, member_id INTEGER, phone TEXT, single_use INTEGER DEFAULT 1, used INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, expires TEXT, meta TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
q.run(`CREATE TABLE IF NOT EXISTS reminders_sent (member_id INTEGER, kind TEXT, year INTEGER, code TEXT, sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member_id, kind, year))`);
q.run(`CREATE TABLE IF NOT EXISTS homes (id INTEGER PRIMARY KEY, name TEXT, kind TEXT, city TEXT, address TEXT, contact TEXT, phone TEXT,
  needs TEXT, about TEXT, is_live INTEGER DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
q.run(`CREATE TABLE IF NOT EXISTS donations (id INTEGER PRIMARY KEY, name TEXT, phone TEXT, email TEXT, city TEXT, home_id INTEGER, items TEXT,
  pieces INTEGER, message TEXT, show_on_wall INTEGER DEFAULT 1, status TEXT DEFAULT 'pledged', courier TEXT, tracking TEXT, reward_code TEXT,
  note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);
for (const c of ['codes_applied INTEGER DEFAULT 0', 'gift_code TEXT']) {
  const name = c.split(' ')[0];
  if (!q.all('PRAGMA table_info(orders)').some((x) => x.name === name)) q.run(`ALTER TABLE orders ADD COLUMN ${c}`);
}

const DEFAULTS = { ref_friend_pct: '10', ref_reward: '200', occasion_pct: '10', happiness_pct: '15', reminder_days: '7', code_days: '30' };
for (const [k, v] of Object.entries(DEFAULTS)) q.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v);

const last10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const ymd = (d = new Date()) => new Date(d.getTime() + 330 * 60e3).toISOString().slice(0, 10);
const addDays = (n) => ymd(new Date(Date.now() + n * 86400e3));
const rnd = (n) => crypto.randomBytes(n).toString('hex').toUpperCase().slice(0, n);

// ---------- Codes ----------
function makeCode(prefix, fields) {
  let code;
  do code = `${prefix}-${rnd(5)}`; while (q.get('SELECT code FROM codes WHERE code = ?', code));
  q.run(`INSERT INTO codes (code, kind, label, pct, amount, balance, min_order, member_id, phone, single_use, expires, meta)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, code, fields.kind, fields.label || '', fields.pct || 0, fields.amount || 0, fields.balance || 0,
  fields.min_order || 0, fields.member_id || null, fields.phone ? last10(fields.phone) : null, fields.single_use ?? 1, fields.expires || null, fields.meta || null);
  return code;
}
function rewardCode(label, pct, phone, memberId, prefix = 'NIKA') {
  return makeCode(prefix, { kind: 'reward', label, pct, phone, member_id: memberId, expires: addDays(Number(settings().code_days) || 30) });
}
// Turn a personal code into the same shape as an offer, so the cart can price it. Returns null if not usable.
function lookup(code) {
  const c = q.get('SELECT * FROM codes WHERE code = ? AND active = 1', String(code || '').toUpperCase());
  if (!c) {
    const m = q.get('SELECT * FROM members WHERE ref_code = ?', String(code || '').toUpperCase());
    if (!m) return null;
    return { code: m.ref_code, title: `Referred by ${m.name.split(' ')[0]} — ${settings().ref_friend_pct}% off your first order`, kind: 'percent', value: Number(settings().ref_friend_pct) || 10, min_order: 0, source: 'referral', member: m };
  }
  if (c.expires && c.expires < ymd()) return null;
  if (c.single_use && c.used) return null;
  if (c.kind === 'gift') return c.balance > 0 ? { code: c.code, title: `Gift coupon — ${inr(c.balance)} balance`, kind: 'flat', value: c.balance, min_order: 0, source: 'gift' } : null;
  return { code: c.code, title: c.label || 'Your personal coupon', kind: c.pct ? 'percent' : 'flat', value: c.pct || c.amount, min_order: c.min_order, source: 'code', phone: c.phone };
}
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// Check a code against the buyer's phone at checkout. Returns an error message or null.
function checkForBuyer(code, phone) {
  const o = lookup(code);
  if (!o) return null;
  if (o.source === 'referral') {
    if (last10(o.member.phone) === last10(phone)) return 'You can’t use your own referral code — share it with friends instead!';
    if (q.get(`SELECT id FROM orders WHERE substr(phone,-10) = ? AND pay_status IN ('paid','cod') LIMIT 1`, last10(phone))) return 'Referral codes are for a first order only.';
  }
  if (o.source === 'code' && o.phone && o.phone !== last10(phone)) return 'This personal coupon belongs to a different phone number.';
  return null;
}

// Called once when an order is confirmed (paid online or placed as COD).
function onOrderConfirmed(order) {
  if (!order || order.codes_applied) return;
  q.run('UPDATE orders SET codes_applied = 1 WHERE id = ?', order.id);
  const st = settings();
  // Gift coupon purchase → activate the code
  if (order.gift_code) q.run('UPDATE codes SET active = 1 WHERE code = ?', order.gift_code);
  if (!order.coupon) return;
  const c = q.get('SELECT * FROM codes WHERE code = ?', order.coupon);
  if (c) {
    if (c.kind === 'gift') q.run('UPDATE codes SET balance = MAX(0, balance - ?), used = used + 1 WHERE code = ?', order.discount || 0, c.code);
    else q.run('UPDATE codes SET used = used + 1 WHERE code = ?', c.code);
    return;
  }
  const m = q.get('SELECT * FROM members WHERE ref_code = ?', order.coupon);
  if (m && Number(st.ref_reward) > 0) {
    const code = makeCode('THANKS', { kind: 'reward', label: `Thank you for referring ${order.name.split(' ')[0]}!`, amount: Number(st.ref_reward), phone: m.phone, member_id: m.id, expires: addDays(60) });
    q.run(`INSERT INTO inquiries (kind, name, phone, message, status) VALUES ('referral', ?, ?, ?, 'new')`, m.name, m.phone,
      `${order.name} placed order ${order.number} using ${m.name}'s referral code. Reward coupon ${code} (${inr(st.ref_reward)} off) created — send it to ${m.name}.`);
    log(null, 'referral reward', `${m.name}: ${code}`);
  }
}

// ---------- Members ----------
function joinMember(f) {
  const phone = last10(f.phone);
  const existing = q.get('SELECT * FROM members WHERE phone = ?', phone);
  const kids = JSON.stringify((f.kids || []).filter((k) => k.birthday).slice(0, 4));
  const vals = [f.name, f.email || null, f.gender || null, f.birthday || null, f.anniversary || null, f.spouse_name || null,
    f.spouse_phone ? last10(f.spouse_phone) : null, f.spouse_birthday || null, kids];
  if (existing) {
    q.run(`UPDATE members SET name=?, email=?, gender=?, birthday=?, anniversary=?, spouse_name=?, spouse_phone=?, spouse_birthday=?, kids=?, consent=1 WHERE id=?`, ...vals, existing.id);
    return q.get('SELECT * FROM members WHERE id = ?', existing.id);
  }
  let ref;
  const base = String(f.name || 'NIKA').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'NIKA';
  do ref = `${base}${Math.floor(10 + Math.random() * 90)}`; while (q.get('SELECT id FROM members WHERE ref_code = ?', ref) || q.get('SELECT code FROM codes WHERE code = ?', ref));
  const by = f.referred_by ? q.get('SELECT id FROM members WHERE ref_code = ?', String(f.referred_by).toUpperCase()) : null;
  q.run(`INSERT INTO members (name, email, gender, birthday, anniversary, spouse_name, spouse_phone, spouse_birthday, kids, phone, ref_code, referred_by, consent)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`, ...vals, phone, ref, by ? by.id : null);
  return q.get('SELECT * FROM members WHERE phone = ?', phone);
}

// ---------- Special-date reminders ----------
// Dates are stored as YYYY-MM-DD or MM-DD; only month and day matter.
function nextDate(md) {
  if (!md) return null;
  const m = String(md).match(/(\d{2})-(\d{2})$/);
  if (!m) return null;
  const today = ymd();
  let y = Number(today.slice(0, 4));
  let d = `${y}-${m[1]}-${m[2]}`;
  if (d < today) d = `${y + 1}-${m[1]}-${m[2]}`;
  return d;
}
const nice = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });
// Everything due within the reminder window, one row per message to send.
function dueReminders() {
  const st = settings();
  const until = addDays(Number(st.reminder_days) || 7);
  const out = [];
  for (const m of q.all('SELECT * FROM members WHERE consent = 1')) {
    const first = (m.name || '').split(' ')[0];
    const sp = (m.spouse_name || '').split(' ')[0];
    const kids = (() => { try { return JSON.parse(m.kids || '[]'); } catch { return []; } })();
    const ev = [];
    const bd = nextDate(m.birthday);
    if (bd) {
      if (m.spouse_phone) ev.push({ kind: 'bday-spouse', date: bd, to: m.spouse_phone, toName: sp, reason: `${first}'s birthday`,
        text: (code) => `Hi ${sp || 'there'}! 🎂 ${first}'s birthday is on ${nice(bd)}. Surprise her with a beautiful salwar set from The Nika — use code ${code} for ${st.occasion_pct}% off. Gift-wrapped & delivered: https://thenikastore.in/shop` });
      ev.push({ kind: 'bday-self', date: bd, to: m.phone, toName: first, reason: `${first}'s own birthday`,
        text: (code) => `Happy birthday in advance, ${first}! 🎉 Here's a gift from The Nika: ${st.occasion_pct}% off with code ${code}. https://thenikastore.in/shop` });
    }
    const an = nextDate(m.anniversary);
    if (an) {
      ev.push({ kind: 'anniv', date: an, to: m.spouse_phone || m.phone, toName: m.spouse_phone ? sp : first, reason: 'wedding anniversary',
        text: (code) => `Hi ${m.spouse_phone ? sp || 'there' : first}! 💐 Your anniversary is on ${nice(an)}. Make it special with something from The Nika — code ${code} gives ${st.occasion_pct}% off. https://thenikastore.in/shop` });
    }
    const sb = nextDate(m.spouse_birthday);
    if (sb) ev.push({ kind: 'spouse-bday', date: sb, to: m.phone, toName: first, reason: `${sp || 'spouse'}'s birthday`,
      text: (code) => `Hi ${first}! 🎁 ${sp || 'Your spouse'}'s birthday is on ${nice(sb)}. Pick a gift from The Nika with ${st.occasion_pct}% off — code ${code}. https://thenikastore.in/shop` });
    kids.forEach((k, i) => {
      const kb = nextDate(k.birthday);
      if (kb) ev.push({ kind: `kid${i}-bday`, date: kb, to: m.phone, toName: first, reason: `${k.name || 'daughter'}'s birthday`,
        text: (code) => `Hi ${first}! 🎀 ${k.name || 'Your daughter'}'s birthday is on ${nice(kb)}. Celebrate with a new outfit from The Nika — ${st.occasion_pct}% off with code ${code}. https://thenikastore.in/shop` });
    });
    for (const e of ev) {
      if (e.date > until) continue;
      const year = Number(e.date.slice(0, 4));
      const sent = q.get('SELECT * FROM reminders_sent WHERE member_id = ? AND kind = ? AND year = ?', m.id, e.kind, year);
      out.push({ member: m, ...e, year, sent });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- Gift coupons ----------
function createGift({ amount, from, fromPhone, to, toPhone, message }) {
  const code = makeCode('GIFT', { kind: 'gift', label: `Gift from ${from}`, balance: amount, amount, single_use: 0, phone: null,
    expires: addDays(365), meta: JSON.stringify({ from, fromPhone: last10(fromPhone), to, toPhone: last10(toPhone), message }) });
  q.run('UPDATE codes SET active = 0 WHERE code = ?', code); // switched on once paid
  return code;
}

module.exports = { lookup, checkForBuyer, onOrderConfirmed, joinMember, dueReminders, rewardCode, makeCode, createGift, last10, ymd, addDays, nice, inr };
