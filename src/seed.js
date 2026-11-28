// First-run setup: creates the owner login, and (optionally) sample content to try the store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { q, DATA_DIR } = require('./db');

function ensureOwner() {
  if (q.get('SELECT id FROM users LIMIT 1')) return;
  if (process.env.SETUP_TOKEN && !process.env.OWNER_PASSWORD) {
    console.log(`\nNo owner yet. Create the owner login at: ${process.env.SITE_URL || ''}/admin/setup?token=${process.env.SETUP_TOKEN}\n`);
    return;
  }
  const email = process.env.OWNER_EMAIL || 'owner@thenika.local';
  const password = process.env.OWNER_PASSWORD || crypto.randomBytes(6).toString('base64url');
  q.run('INSERT INTO users (name, email, pass_hash, role) VALUES (?, ?, ?, ?)', 'Owner', email, bcrypt.hashSync(password, 11), 'owner');
  const note = `First login for The Nika admin\n  URL:      /admin\n  Email:    ${email}\n  Password: ${password}\nChange this password after logging in (Admin → Team).\n`;
  if (!process.env.OWNER_PASSWORD) fs.writeFileSync(path.join(DATA_DIR, 'FIRST_LOGIN.txt'), note);
  console.log('\n' + note);
}

function seedDemo() {
  ensureOwner();
  if (q.get('SELECT id FROM products LIMIT 1')) { console.log('Products already exist — demo content not added.'); return; }
  const live = (table, cols) => {
    const keys = Object.keys(cols);
    const r = q.run(`INSERT INTO ${table} (${keys.join(',')}, is_live, review_status) VALUES (${keys.map(() => '?').join(',')}, 1, 'approved')`,
      ...keys.map((k) => (typeof cols[k] === 'object' && cols[k] !== null ? JSON.stringify(cols[k]) : cols[k])));
    return Number(r.lastInsertRowid);
  };
  const col = live('collections', { name: 'The Festive Edit', slug: 'the-festive-edit', description: 'Handpicked embroidered and zari salwar sets for the festive season.', show_hero: 0 });
  // [name, category, fabric_type, fabric summary, top, bottom, dupatta, work, price, mrp, badge, colours]
  const P = [
    ['Rust Kantha Bird Suit Set', 'embroidered', 'chanderi', 'Chanderi cotton', 'Chanderi cotton · 2.5 m', 'Cotton · 2.5 m', 'Chanderi with zari border · 2.25 m', 'Kantha bird & vine embroidery', 1650, 1950, 'New', [['Rust', '#C8632F'], ['Sand', '#E9C9A8']]],
    ['Ivory Floral Embroidered Set', 'embroidered', 'silk', 'Cotton silk', 'Cotton silk · 2.5 m', 'Cotton · 2.5 m', 'Organza · 2.25 m', 'Floral thread embroidery', 1850, 0, 'Bestseller', [['Ivory', '#F1E3D3'], ['Camel', '#D8B693']]],
    ['Camel Floral Vine Set', 'printed', 'muslin', 'Muslin', 'Muslin · 2.5 m', 'Cotton · 2.5 m', 'Muslin · 2.25 m', 'Floral vine print', 1250, 0, '', [['Camel', '#D9B48F'], ['Cream', '#F3E3CC']]],
    ['Ivory Paisley Block Print', 'budget', 'cotton', 'Pure cotton', 'Cotton · 2.5 m', 'Cotton · 2.5 m', 'Cotton mul · 2.25 m', 'Hand-block paisley print', 950, 1150, 'Budget pick', [['Ivory', '#EAD2BE'], ['Brown', '#C98E66']]],
    ['Chocolate Sequin Set', 'festive', 'organza', 'Organza dupatta', 'Silk blend · 2.5 m', 'Satin · 2.5 m', 'Organza with sequins · 2.25 m', 'Sequin & thread work', 2250, 0, 'New', [['Chocolate', '#8A4B2A'], ['Blush', '#EAD2BE']]],
    ['Cream Orange Kota Set', 'zari', 'kota', 'Kota doria', 'Kota doria · 2.5 m', 'Cotton · 2.5 m', 'Kota with zari border · 2.25 m', 'Zari border', 1450, 0, '', [['Cream', '#F3E3CC'], ['Orange', '#E65512']]],
    ['Peach Zari Border Set', 'zari', 'silk', 'Tissue silk', 'Tissue silk · 2.5 m', 'Cotton · 2.5 m', 'Tissue with zari · 2.25 m', 'Zari border', 1950, 2300, '', [['Peach', '#E9A27A'], ['Gold', '#F6E1CF']]],
    ['Caramel Thread Work Set', 'everyday', 'linen', 'Linen cotton', 'Linen cotton · 2.5 m', 'Cotton · 2.5 m', 'Linen · 2.25 m', 'Thread work yoke', 1350, 0, 'New', [['Caramel', '#B9845E'], ['Beige', '#EFD9C4']]],
  ];
  P.forEach(([name, cat, ftype, fabric, top, bottom, dup, work, price, mrp, badge, colours], i) => live('products', {
    name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), category: cat, fabric_type: ftype, collection_id: cat === 'festive' || cat === 'zari' ? col : null,
    price, mrp: mrp || null, badge, fabric, top_fabric: top, bottom_fabric: bottom, dupatta: dup, work,
    description: `Sample product for testing — replace with your own photos, description and price. ${name}: a handpicked unstitched suit set with top, bottom and dupatta.`,
    care: 'Gentle hand wash or dry clean', colours: colours.map(([n, h]) => ({ name: n, hex: h })), sizes: { 'Free Size': i === 3 ? 0 : 2 + (i % 4) }, images: [],
    featured: 1, sort: i,
  }));
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  live('offers', { title: '10% off your first order', details: 'Use code NIKA10 at checkout or mention it on WhatsApp. Sample offer — edit or remove before launch.', code: 'NIKA10', kind: 'percent', value: 10, min_order: 1500, starts_at: '', ends_at: in30, show_in_bar: 1, show_banner: 1 });
  console.log('Demo content added: 1 collection, 8 sample salwar sets, 1 offer (code NIKA10).');
}

module.exports = { ensureOwner, seedDemo };
if (require.main === module) seedDemo();
