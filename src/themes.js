// Four seasonal store themes. Colours live in public/css/site.css ([data-theme="..."]).
// The owner picks one, or "auto" which follows the Indian seasons by month.
const FONTS = 'Playfair+Display:ital,wght@0,400;0,500;0,600;1,400&family=Poppins:wght@300;400;500;600&family=Great+Vibes';
const THEMES = {
  sp: { fonts: FONTS, name: 'Spring Blossom', season: 'Spring', months: 'Feb – Mar', mood: 'Fresh rose-pink with leafy green — new beginnings, Holi & Ugadi', swatches: ['#FBF5F4', '#F6DCE0', '#D14D72', '#E4EEDC', '#2F3B2A'] },
  su: { fonts: FONTS, name: 'Summer Sunshine', season: 'Summer', months: 'Apr – Jun', mood: 'Warm, cosy orange — light cottons & breezy colours', swatches: ['#F7F2EE', '#EEDFD8', '#E65512', '#F6EBE7', '#1A1715'] },
  mo: { fonts: FONTS, name: 'Monsoon Rain', season: 'Monsoon', months: 'Jul – Sep', mood: 'Cool teal & rain-washed green — calm and fresh', swatches: ['#F1F5F4', '#D7E7E3', '#1E7C74', '#E6F0EE', '#15302D'] },
  wi: { fonts: FONTS, name: 'Winter Festive', season: 'Winter', months: 'Oct – Jan', mood: 'Rich maroon & gold — Diwali, weddings & festive silks', swatches: ['#FBF6EF', '#F0E0D0', '#8E1B2C', '#B8892E', '#2B1416'] },
};
const ORDER = ['sp', 'su', 'mo', 'wi'];
// Old theme codes from the first version map onto the nearest season.
const LEGACY = { o: 'su', e: 'sp', d: 'sp', s: 'mo', m: 'wi' };

// Indian seasons by month (0 = January)
function seasonFor(date = new Date()) {
  const m = date.getMonth();
  if (m === 1 || m === 2) return 'sp';
  if (m >= 3 && m <= 5) return 'su';
  if (m >= 6 && m <= 8) return 'mo';
  return 'wi';
}
// Resolve the stored setting ("auto" or a theme code) to the theme customers see now.
function resolveTheme(setting) {
  const s = LEGACY[setting] || setting;
  if (THEMES[s]) return s;
  return seasonFor();
}
module.exports = { THEMES, ORDER, seasonFor, resolveTheme, LEGACY };
