// Razorpay webhook: a safety net that marks orders paid even if the customer closes the browser.
const express = require('express');
const pay = require('../payments');
const orders = require('../orders');
const { q } = require('../db');
const router = express.Router();

router.post('/razorpay', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  if (!pay.verifyWebhook(req.body, req.headers['x-razorpay-signature'])) return res.status(400).end();
  try {
    const evt = JSON.parse(req.body.toString('utf8'));
    const p = evt?.payload?.payment?.entity;
    if (p && p.order_id) {
      const row = q.get('SELECT id FROM orders WHERE rzp_order_id = ?', p.order_id);
      if (row) {
        const o = orders.get(row.id);
        if (evt.event === 'payment.captured' || evt.event === 'order.paid') orders.markPaid(o, p.id);
        if (evt.event === 'payment.failed') orders.markFailed(o);
      }
    }
  } catch (e) { console.error('webhook', e); }
  res.json({ ok: true });
});
// WhatsApp Cloud API webhook (Meta). Verification handshake + incoming customer messages.
const wabot = require('../wabot');
router.get('/whatsapp', (req, res) => {
  if (wabot.verifyToken() && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === wabot.verifyToken()) return res.send(String(req.query['hub.challenge'] || ''));
  res.status(403).end();
});
router.post('/whatsapp', express.raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  if (!wabot.verifySignature(req.body, req.headers['x-hub-signature-256'])) return res.status(401).end();
  res.sendStatus(200); // answer Meta straight away, then process
  let evt; try { evt = JSON.parse(req.body.toString('utf8')); } catch { return; }
  const site = process.env.SITE_URL || `https://${req.get('host')}`;
  for (const entry of evt.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile && c.profile.name]));
    for (const m of v.messages || []) {
      let text = '', kind = m.type;
      if (m.type === 'text') text = m.text.body;
      else if (m.type === 'interactive') { const r = m.interactive.button_reply || m.interactive.list_reply || {}; text = r.id || r.title || ''; kind = 'button'; }
      else if (m.type === 'button') { text = m.button.text; kind = 'button'; }
      else text = m[m.type] && m[m.type].caption ? m[m.type].caption : `[${m.type}]`;
      wabot.incoming({ phone: m.from, name: names[m.from], text, kind, waId: m.id }, site).catch((e) => console.error('wabot', e.message));
    }
  }
});
module.exports = router;
