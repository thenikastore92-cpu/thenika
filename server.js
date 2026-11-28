// The Nika — online store server.
require('./src/env'); // loads .env if present
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieSession = require('cookie-session');
const { q, settings } = require('./src/db');
const shop = require('./src/shop');
const content = require('./src/content');
const { CATEGORIES, FABRICS } = content;
const IC = require('./src/icons');
const { THEMES, resolveTheme } = require('./src/themes');

const app = express();
const PROD = process.env.NODE_ENV === 'production';
if (PROD) app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", 'https://checkout.razorpay.com'],
      'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
      'connect-src': ["'self'", 'https://lumberjack.razorpay.com', 'https://api.razorpay.com'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:', 'https:'],
      'upgrade-insecure-requests': PROD ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// Razorpay webhooks need the raw body for signature checks — mount before the body parsers.
app.use('/webhooks', require('./src/routes/webhooks'));

app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: PROD ? '7d' : 0 }));
app.use('/uploads', express.static(require('./src/uploads').UPLOAD_DIR, { maxAge: PROD ? '30d' : 0 }));

let secret = process.env.SESSION_SECRET;
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('! SESSION_SECRET is not set — using a temporary one (everyone will be logged out on restart).');
}
app.use(cookieSession({ name: 'nika', keys: [secret], maxAge: 30 * 24 * 3600 * 1000, sameSite: 'lax', httpOnly: true, secure: PROD }));

// CSRF protection for every form (multipart forms are checked inside their routes after upload parsing).
function csrfOk(req) { return req.session.csrf && req.body && req.body._csrf === req.session.csrf; }
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(18).toString('hex');
  const multipart = String(req.headers['content-type'] || '').startsWith('multipart/');
  if (req.method === 'POST' && multipart && !/^\/admin\/[a-z]+\/save$/.test(req.path)) return res.status(400).send('Bad request');
  if (req.method === 'POST' && !multipart && !csrfOk(req)) {
    return res.status(403).send('This form expired. Please go back, refresh the page and try again.');
  }
  next();
});
app.locals.csrfOk = csrfOk;

// Shared template data
app.use((req, res, next) => {
  const st = settings();
  const user = req.session.uid ? q.get('SELECT id, name, email, role FROM users WHERE id = ? AND active = 1', req.session.uid) : null;
  req.user = user;
  if (user && (!req.session.seen || Date.now() - req.session.seen > 5 * 60e3)) { req.session.seen = Date.now(); q.run(`UPDATE users SET last_seen = datetime('now') WHERE id = ?`, user.id); }
  let theme = resolveTheme(st.theme);
  if (user && req.session.previewTheme && THEMES[req.session.previewTheme]) theme = req.session.previewTheme;
  const cart = shop.getCart(req.session.cart);
  const offers = shop.activeOffers();
  // WhatsApp links on the store go through /go/wa so the owner can see which products people ask about.
  const wa = (text, pid) => (st.whatsapp ? '/go/wa?' + new URLSearchParams({ t: String(text).slice(0, 600), ...(pid ? { p: String(pid) } : {}) }) : null);
  wa.to = (number, text) => shop.whatsappLink(number, text);
  wa.owner = (text) => shop.whatsappLink(st.whatsapp, text);
  Object.assign(res.locals, {
    st, user, theme, themeInfo: THEMES[theme], THEMES, csrf: req.session.csrf, path: req.path, inr: shop.inr,
    img: shop.productImage, CATEGORIES, FABRICS, IC,
    wa, siteUrl: (req.protocol + '://' + req.get('host')), cartCount: cart.items.reduce((a, i) => a + i.qty, 0),
    barOffer: offers.find((o) => o.show_in_bar), previewTheme: user && req.session.previewTheme, flash: req.session.flash,
  });
  delete req.session.flash;
  next();
});

app.use('/admin', require('./src/routes/admin'));
app.use('/', require('./src/routes/extra'));
app.use('/', require('./src/routes/shop'));

app.use((req, res) => res.status(404).render('shop/message', { title: 'Page not found', heading: 'We couldn’t find that page', text: 'It may have moved, or the dress may be sold out.', link: ['/shop', 'Browse all dresses'] }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).send('That photo is too large (max 8 MB). Please go back and choose a smaller one.');
  res.status(500).render('shop/message', { title: 'Something went wrong', heading: 'Something went wrong', text: 'Please try again in a moment.', link: ['/', 'Back to home'] });
});

// Publish scheduled content every minute
setInterval(content.runScheduled, 60 * 1000).unref();
content.runScheduled();

if (require.main === module) {
  require('./src/seed').ensureOwner();
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`The Nika is running on http://localhost:${port}  (admin: /admin)`));
}
module.exports = app;
