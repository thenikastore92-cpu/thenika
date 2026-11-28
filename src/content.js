// Content types and the staff → owner review workflow.
const { q, log } = require('./db');

const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size'];
const CATEGORIES = [
  ['embroidered', 'Embroidered'], ['printed', 'Printed'], ['zari', 'Zari & border'], ['festive', 'Festive'],
  ['everyday', 'Everyday'], ['budget', 'Budget picks'],
];
const FABRICS = [
  ['cotton', 'Cotton'], ['chanderi', 'Chanderi'], ['organza', 'Organza'], ['kota', 'Kota doria'], ['silk', 'Silk / cotton silk'],
  ['linen', 'Linen'], ['muslin', 'Muslin'], ['georgette', 'Georgette'], ['other', 'Other'],
];

const TYPES = {
  products: {
    table: 'products', label: 'Products', one: 'product', title: 'name',
    fields: [
      { name: 'name', label: 'Product name', type: 'text', required: true },
      { name: 'category', label: 'Style / category', type: 'select', options: CATEGORIES },
      { name: 'fabric_type', label: 'Main fabric (for "Shop by fabric")', type: 'select', options: FABRICS },
      { name: 'collection_id', label: 'Collection', type: 'collection' },
      { name: 'price', label: 'Selling price (₹)', type: 'number', required: true, min: 1 },
      { name: 'mrp', label: 'MRP (₹) — leave empty if no discount', type: 'number' },
      { name: 'badge', label: 'Badge on card', type: 'select', options: [['', 'None'], ['New', 'New'], ['Bestseller', 'Bestseller'], ['Offer', 'Offer'], ['Limited', 'Limited']] },
      { name: 'description', label: 'Description', type: 'textarea' },
      { name: 'fabric', label: 'Fabric summary shown on cards (e.g. Chanderi cotton)', type: 'text' },
      { name: 'top_fabric', label: 'Top fabric & length (e.g. Chanderi cotton · 2.5 m)', type: 'text' },
      { name: 'bottom_fabric', label: 'Bottom fabric & length (e.g. Cotton · 2.5 m)', type: 'text' },
      { name: 'dupatta', label: 'Dupatta (e.g. Chanderi with zari border · 2.25 m)', type: 'text' },
      { name: 'work', label: 'Work (e.g. Kantha bird embroidery)', type: 'text' },
      { name: 'care', label: 'Care instructions', type: 'text' },
      { name: 'colours', label: 'Colour — one per line: Name, #hex (e.g. Sage, #B9C7AE). The first colour tints the drawing used when there is no photo.', type: 'colours' },
      { name: 'sizes', label: 'Stock — for unstitched sets use “Free Size” only (pieces in stock)', type: 'sizes' },
      { name: 'images', label: 'Photos (first photo is the cover)', type: 'images' },
      { name: 'featured', label: 'Show in "New arrivals" on the homepage', type: 'checkbox' },
      { name: 'sort', label: 'Sort order (lower shows first)', type: 'number' },
    ],
  },
  collections: {
    table: 'collections', label: 'Collections', one: 'collection', title: 'name',
    fields: [
      { name: 'name', label: 'Collection name', type: 'text', required: true },
      { name: 'description', label: 'Story / description', type: 'textarea' },
      { name: 'image', label: 'Banner photo', type: 'image' },
      { name: 'show_hero', label: 'Feature as the homepage hero', type: 'checkbox' },
      { name: 'sort', label: 'Sort order', type: 'number' },
    ],
  },
  offers: {
    table: 'offers', label: 'Offers & coupons', one: 'offer', title: 'title',
    fields: [
      { name: 'title', label: 'Offer headline', type: 'text', required: true },
      { name: 'details', label: 'Details / terms', type: 'textarea' },
      { name: 'code', label: 'Coupon code (letters & numbers, optional)', type: 'text' },
      { name: 'kind', label: 'Discount type', type: 'select', options: [['percent', 'Percentage off'], ['flat', 'Flat ₹ off']] },
      { name: 'value', label: 'Discount value (% or ₹)', type: 'number' },
      { name: 'min_order', label: 'Minimum order (₹)', type: 'number' },
      { name: 'starts_at', label: 'Starts', type: 'date' },
      { name: 'ends_at', label: 'Ends', type: 'date' },
      { name: 'show_in_bar', label: 'Show in the top announcement bar', type: 'checkbox' },
      { name: 'show_banner', label: 'Show as the homepage offer banner', type: 'checkbox' },
    ],
  },
  testimonials: {
    table: 'testimonials', label: 'Testimonials', one: 'testimonial', title: 'name',
    fields: [
      { name: 'name', label: 'Customer name', type: 'text', required: true },
      { name: 'city', label: 'City', type: 'text' },
      { name: 'quote', label: 'Testimonial (customer’s own words)', type: 'textarea', required: true },
      { name: 'product_ref', label: 'Dress bought / order number', type: 'text' },
      { name: 'consent', label: 'Customer has given permission to publish', type: 'checkbox', required: true },
      { name: 'sort', label: 'Sort order', type: 'number' },
    ],
  },
};
const JSON_FIELDS = new Set(['colours', 'sizes', 'images']);

function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim()
    .replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'item';
}
function uniqueSlug(table, base, id) {
  let slug = slugify(base), n = 1;
  while (q.get(`SELECT id FROM ${table} WHERE slug = ? AND id != ?`, slug, id || 0)) slug = `${slugify(base)}-${++n}`;
  return slug;
}

function parseRow(row) {
  if (!row) return row;
  const r = { ...row };
  for (const f of JSON_FIELDS) if (f in r) { try { r[f] = r[f] ? JSON.parse(r[f]) : (f === 'sizes' ? {} : []); } catch { r[f] = f === 'sizes' ? {} : []; } }
  r.pending = r.pending_json ? JSON.parse(r.pending_json) : null;
  return r;
}
function getItem(type, id) {
  return parseRow(q.get(`SELECT * FROM ${TYPES[type].table} WHERE id = ?`, id));
}
// What the editor form should show: the proposed version if there is one, else the live one.
function editable(type, row) {
  if (!row) return {};
  if (row.pending) return { ...row.pending };
  const o = {};
  for (const f of TYPES[type].fields) o[f.name] = row[f.name];
  return o;
}

// Convert submitted form fields to clean values. Returns { values, errors }.
function readForm(type, body, imageList) {
  const values = {}, errors = [];
  for (const f of TYPES[type].fields) {
    const raw = body[f.name];
    switch (f.type) {
      case 'number': {
        const n = raw === '' || raw == null ? null : Math.round(Number(raw));
        if (raw && !Number.isFinite(n)) errors.push(`${f.label} must be a number`);
        values[f.name] = Number.isFinite(n) ? n : null;
        break;
      }
      case 'checkbox': values[f.name] = raw ? 1 : 0; break;
      case 'select': {
        const ok = f.options.map((o) => o[0]);
        values[f.name] = ok.includes(raw) ? raw : ok[0];
        break;
      }
      case 'collection': values[f.name] = raw ? Number(raw) || null : null; break;
      case 'colours': {
        values[f.name] = String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
          const [name, hex] = l.split(',').map((x) => x.trim());
          return { name: name.slice(0, 40), hex: /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#D98FA6' };
        }).slice(0, 12);
        break;
      }
      case 'sizes': {
        const o = {};
        for (const s of SIZES) {
          const v = body[`size_${s.replace(' ', '_')}`];
          const n = Math.max(0, Math.round(Number(v) || 0));
          if (v !== undefined && v !== '') o[s] = n;
        }
        values[f.name] = o;
        break;
      }
      case 'images': values[f.name] = imageList || []; break;
      case 'image': values[f.name] = (imageList && imageList[0]) || null; break;
      default: values[f.name] = String(raw ?? '').trim().slice(0, f.type === 'textarea' ? 5000 : 200);
    }
    if (f.required && (values[f.name] === '' || values[f.name] == null || values[f.name] === 0) && f.type !== 'number') {
      errors.push(f.type === 'checkbox' ? `Please confirm: ${f.label}` : `${f.label} is required`);
    }
    if (f.required && f.type === 'number' && !(values[f.name] > 0)) errors.push(`${f.label} is required`);
  }
  if (type === 'offers') {
    values.code = String(values.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    if (values.kind === 'percent' && values.value > 90) errors.push('Percentage discount cannot be more than 90%');
    if (values.code && !(values.value > 0)) errors.push('Enter a discount value for the coupon code');
  }
  if (type === 'products' && values.mrp && values.mrp < values.price) errors.push('MRP should be equal to or more than the selling price');
  return { values, errors };
}

function applyLive(type, id, values) {
  const t = TYPES[type];
  const cols = t.fields.map((f) => f.name);
  const sets = cols.map((c) => `${c} = ?`).join(', ');
  const args = cols.map((c) => (JSON_FIELDS.has(c) ? JSON.stringify(values[c] ?? (c === 'sizes' ? {} : [])) : values[c] ?? null));
  q.run(`UPDATE ${t.table} SET ${sets}, slug = ?, is_live = 1, pending_json = NULL, review_status = 'approved',
         review_note = NULL, publish_at = NULL, updated_at = datetime('now') WHERE id = ?`,
    ...args, uniqueSlug(t.table, values[t.title], id), id);
}

// Save by staff or owner. mode: 'draft' | 'submit' | 'publish' (owner only)
function save(type, id, values, user, mode) {
  const t = TYPES[type];
  return q.tx(() => {
    if (!id) {
      const r = q.run(`INSERT INTO ${t.table} (review_status) VALUES ('draft')`);
      id = Number(r.lastInsertRowid);
    }
    if (mode === 'publish' && user.role === 'owner') {
      applyLive(type, id, values);
      log(user.id, `published ${t.one}`, values[t.title]);
    } else {
      const status = mode === 'submit' ? 'pending' : 'draft';
      q.run(`UPDATE ${t.table} SET pending_json = ?, review_status = ?, review_note = NULL, submitted_by = ?,
             submitted_at = CASE WHEN ? = 'pending' THEN datetime('now') ELSE submitted_at END, updated_at = datetime('now') WHERE id = ?`,
        JSON.stringify(values), status, user.id, status, id);
      log(user.id, status === 'pending' ? `submitted ${t.one} for review` : `saved ${t.one} draft`, values[t.title]);
    }
    return id;
  });
}

function approve(type, id, user, publishAt) {
  const row = getItem(type, id);
  if (!row || !row.pending) return false;
  if (publishAt && new Date(publishAt) > new Date()) {
    q.run(`UPDATE ${TYPES[type].table} SET review_status = 'scheduled', publish_at = ? WHERE id = ?`, new Date(publishAt).toISOString(), id);
    log(user.id, `scheduled ${TYPES[type].one}`, `${row.pending[TYPES[type].title]} for ${publishAt}`);
  } else {
    applyLive(type, id, row.pending);
    log(user.id, `approved ${TYPES[type].one}`, row.pending[TYPES[type].title]);
  }
  return true;
}
function reject(type, id, user, note) {
  q.run(`UPDATE ${TYPES[type].table} SET review_status = 'rejected', review_note = ?, publish_at = NULL WHERE id = ?`, String(note || '').slice(0, 1000), id);
  log(user.id, `sent back ${TYPES[type].one}`, note);
}
function setLive(type, id, live, user) {
  q.run(`UPDATE ${TYPES[type].table} SET is_live = ? WHERE id = ?`, live ? 1 : 0, id);
  log(user.id, live ? `made ${TYPES[type].one} visible` : `hid ${TYPES[type].one}`, String(id));
}
function remove(type, id, user) {
  q.run(`DELETE FROM ${TYPES[type].table} WHERE id = ?`, id);
  log(user.id, `deleted ${TYPES[type].one}`, String(id));
}

function runScheduled() {
  for (const type of Object.keys(TYPES)) {
    const due = q.all(`SELECT id, pending_json FROM ${TYPES[type].table} WHERE review_status = 'scheduled' AND publish_at <= ?`, new Date().toISOString());
    for (const r of due) if (r.pending_json) applyLive(type, r.id, JSON.parse(r.pending_json));
  }
}

function pendingQueue() {
  const out = [];
  for (const [type, t] of Object.entries(TYPES)) {
    for (const r of q.all(`SELECT x.*, u.name AS by_name FROM ${t.table} x LEFT JOIN users u ON u.id = x.submitted_by
                          WHERE review_status IN ('pending','scheduled') ORDER BY submitted_at`)) {
      const row = parseRow(r);
      out.push({ type, typeLabel: t.one, id: row.id, title: row.pending ? row.pending[t.title] : row[t.title], row });
    }
  }
  return out.sort((a, b) => String(a.row.submitted_at).localeCompare(String(b.row.submitted_at)));
}

module.exports = { TYPES, SIZES, CATEGORIES, FABRICS, getItem, editable, readForm, save, approve, reject, setLive, remove, runScheduled, pendingQueue, parseRow, slugify };
