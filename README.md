# The Nika — online store

A complete online store for The Nika (unstitched salwar materials) with:

- **Storefront** — homepage, shop by category & collection, search, product pages with photos, fabric details (top, bottom, dupatta), work type and WhatsApp ordering, bag, coupon codes, checkout, order confirmation, policy pages, newsletter sign-up. Works on phones.
- **Payments** — Razorpay (UPI, cards, net banking, wallets) and cash on delivery. A practice payment screen is used until Razorpay keys are added.
- **Staff workspace** — add/edit products (with photo upload and stock per size), collections, offers & coupons, testimonials; manage orders and delivery status.
- **Owner approval** — nothing staff create or change goes live until the owner approves it. The owner sees exactly what changed, previews it on the real store, then publishes now, schedules it, or sends it back with a note.
- **Five store themes** — Cozy Orange (default), Peony & Gold, Blush Rose, Sage Garden, Maroon Heritage. The owner previews any theme on the live store privately, then applies it with one click.
- **Owner controls** — team logins, shipping charges, free-shipping threshold, COD on/off and fee, return window, contact details, policy pages, order and newsletter CSV downloads.

Built with Node.js 22 (Express, EJS templates, built-in SQLite). No external database needed.

---

## 1. Try it on your computer (10 minutes)

1. Install **Node.js 22 or newer** from https://nodejs.org
2. Open a terminal in this folder and run:
   ```
   npm install
   npm run seed        # adds 8 sample salwar sets + a sample offer (code NIKA10)
   npm start
   ```
3. Open **http://localhost:3000** for the store and **http://localhost:3000/admin** for admin.
   The first owner login is printed in the terminal and saved in `data/FIRST_LOGIN.txt`.

Delete the sample products and the sample offer (Admin → Products / Offers) before launch.

## 2. Put it online

The store needs a server that keeps files (the `data/` folder holds the database and uploaded photos).
Recommended: a small Linux VPS in India (e.g. DigitalOcean Bangalore, AWS Mumbai Lightsail, Hostinger VPS) — 1 GB RAM is enough to start.

On the server (Ubuntu):
```
# install Node 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
# copy this folder to /opt/thenika, then:
cd /opt/thenika && npm install --omit=dev
cp .env.example .env && nano .env        # fill SESSION_SECRET, OWNER_EMAIL, OWNER_PASSWORD
sudo npm install -g pm2 && pm2 start server.js --name thenika && pm2 save && pm2 startup
```
Then point your domain (e.g. thenika.in) to the server and put **Caddy** in front for free HTTPS:
```
sudo apt install -y caddy
echo "thenika.in, www.thenika.in {
  reverse_proxy localhost:3000
}" | sudo tee /etc/caddy/Caddyfile && sudo systemctl restart caddy
```
Keep `NODE_ENV=production` in `.env` when running behind HTTPS.

**Backups:** copy the `data/` folder every day (database + photos). For example a daily cron job:
`tar czf /backups/thenika-$(date +\%F).tgz -C /opt/thenika data`

## 3. Turn on real payments (Razorpay)

1. Sign up at https://razorpay.com and complete KYC (business PAN, bank account, GST if registered). Razorpay checks that your website shows **contact details, privacy policy, terms, shipping and refund policies** — fill these in Admin → Settings & pages first.
2. In the Razorpay Dashboard → API Keys, generate keys. Start with **Test mode** keys to try payments, then switch to **Live** keys.
3. Add them to `.env`: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`. Restart: `pm2 restart thenika`.
4. Add a webhook (Dashboard → Webhooks): URL `https://yourdomain/webhooks/razorpay`, events `payment.captured` and `payment.failed`, set a secret and put it in `RAZORPAY_WEBHOOK_SECRET`. This marks orders paid even if a customer closes the page early.
5. Set `DEMO_PAYMENTS=0` once live.

## 4. Turn on the WhatsApp sales bot

Until this is done the bot runs in **practice mode** — try it in Admin → WhatsApp → *Try the bot*.

1. **Phone number for the bot.** Use a number that can receive an SMS/call for verification. If the number is already on the WhatsApp or WhatsApp Business app, Meta may offer to keep the app working alongside ("coexistence"); otherwise WhatsApp must be removed from that number first.
2. **Meta Business account.** Go to business.facebook.com and create a business portfolio for The Nika (it needs a Facebook login to manage it).
3. **Create an app** at developers.facebook.com → *Create app* → type *Business* → add the **WhatsApp** product. Add your number under *WhatsApp → API Setup* and verify it.
4. **Permanent token.** In Business settings → *System users*, create a system user with *Admin* role, give it the app and the WhatsApp account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.
5. **Fill in the server's `.env`** (`sudo nano /opt/thenika/.env`):
   - `WA_TOKEN` = the system-user token
   - `WA_PHONE_ID` = *Phone number ID* from API Setup
   - `WA_APP_SECRET` = App settings → Basic → *App secret*
   - `WA_VERIFY_TOKEN` is already filled in by the installer.
   Then `sudo systemctl restart thenika`.
6. **Webhook.** In the app: *WhatsApp → Configuration → Webhook* → URL `https://thenikastore.in/webhooks/whatsapp`, verify token = the `WA_VERIFY_TOKEN` value → *Verify and save*, then subscribe to **messages**.
7. **Order updates (optional).** In WhatsApp Manager create a *Utility* template, e.g. name `order_update`, body: `Hi {{1}}, your The Nika order {{2}} is now: {{3}}. Thank you for shopping with us!` Once approved, set `WA_ORDER_TEMPLATE=order_update` and restart.
8. Add a payment method in Meta Business settings → *Billing*. Meta charges per message; customer-started chats include a free monthly allowance.

## 5. Daily use

| Who | Where | What |
|---|---|---|
| Staff | Admin → Products → **+ New product** | Add name, price, sizes & stock, colours, photos → **Submit for owner review** |
| Staff | Admin → Offers & coupons | Create a code (e.g. FESTIVE15), % or ₹ off, dates, show in top bar/banner → submit |
| Owner | Admin → **Review queue** | See what changed, **Preview on the store**, then **Approve**, **Schedule**, or **Request changes** |
| Owner | Admin → **Store theme** | Preview any of the 5 themes privately → **Apply to live store** |
| Staff/Owner | Admin → Orders | Confirm → Packed → Shipped (add courier & tracking in the note) → Delivered |
| Owner | Admin → Team | Add staff logins, disable people who leave |

Photo tips: portrait 3:4 (e.g. 1200×1600 px), under 1 MB each (compress with squoosh.app) for a fast store.

## 6. For developers

```
server.js                 app setup, security headers, sessions, CSRF
src/db.js                 SQLite schema + settings
src/content.js            content types (fields) + review workflow (draft → pending → approved/scheduled/rejected)
src/shop.js               catalogue, offers, cart & pricing
src/orders.js             orders, stock updates
src/payments.js           Razorpay orders, signature + webhook verification
src/routes/shop.js        storefront routes
src/routes/admin.js       admin routes
src/themes.js + public/css/site.css   the five themes
views/shop, views/admin   EJS templates
```
Security: bcrypt passwords, signed httpOnly session cookies, CSRF tokens on every form, login rate limiting, Helmet CSP, server-side price/stock/coupon checks, Razorpay HMAC verification, photo type/size limits.

Not included yet (good next steps): automatic order emails/WhatsApp messages, shipping-label integration (Shiprocket), customer accounts & wishlist, product reviews, GST invoices, analytics.
