export const SUPABASE_URL = 'https://roxcgmhqtyenmhdubzig.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJveGNnbWhxdHllbm1oZHViemlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY5NjA3MTgsImV4cCI6MjEwMjUzNjcxOH0.ZBs7GtWZX02ZVTig88DDq-CCSWuGGSGqzvJxdwcsY1g';

export const DEFAULT_WORKSHOP_ID = '00000000-0000-0000-0000-000000000001';
export const PROOF_BUCKET = 'skill-proofs';
export const DEFAULT_POINTS = 10;
export const DEFAULT_THRESHOLD = 50;
export const BASE_EDITOR_LEVELS = 5;

export const UI_LOCALE_CODES = ['da', 'en', 'is'];

export const LANGUAGE_CATALOG = {
  da: { code: 'da', flag: '🇩🇰', name: 'Dansk', dateLocale: 'da-DK' },
  en: { code: 'en', flag: '🇬🇧', name: 'English', dateLocale: 'en-GB' },
  is: { code: 'is', flag: '🇮🇸', name: 'Íslenska', dateLocale: 'is-IS' },
  sv: { code: 'sv', flag: '🇸🇪', name: 'Svenska', dateLocale: 'sv-SE' },
  no: { code: 'no', flag: '🇳🇴', name: 'Norsk', dateLocale: 'nb-NO' },
  de: { code: 'de', flag: '🇩🇪', name: 'Deutsch', dateLocale: 'de-DE' },
  fi: { code: 'fi', flag: '🇫🇮', name: 'Suomi', dateLocale: 'fi-FI' },
  fo: { code: 'fo', flag: '🇫🇴', name: 'Føroyskt', dateLocale: 'fo-FO' },
  kl: { code: 'kl', flag: '🇬🇱', name: 'Kalaallisut', dateLocale: 'kl-GL' },
  nl: { code: 'nl', flag: '🇳🇱', name: 'Nederlands', dateLocale: 'nl-NL' },
  es: { code: 'es', flag: '🇪🇸', name: 'Español', dateLocale: 'es-ES' },
  fr: { code: 'fr', flag: '🇫🇷', name: 'Français', dateLocale: 'fr-FR' }
};

export function normalizeLang(lang) {
  const clean = String(lang || '').toLowerCase().trim().replace('_', '-');
  if (/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/.test(clean)) return clean;
  return 'da';
}

export function getLanguageMeta(lang) {
  const norm = normalizeLang(lang);
  if (LANGUAGE_CATALOG[norm]) return LANGUAGE_CATALOG[norm];
  return {
    code: norm,
    flag: '🌐',
    name: norm.toUpperCase(),
    dateLocale: norm
  };
}

export const DOMAIN_MAP = {
  'Filhåndtering': '💻 Software', 'File Management': '💻 Software',
  'Vektorgrafik': '💻 Software', 'Vector Graphics': '💻 Software',
  'Rastergrafik': '💻 Software', 'Raster Graphics': '💻 Software',
  '3D-Modellering': '💻 Software', '3D Modeling': '💻 Software',

  'CO2 Laserskæring': '⚙️ Maskiner', 'CO2 Laser Cutting': '⚙️ Maskiner',
  'Laserskæring': '⚙️ Maskiner', 'Laser Cutting': '⚙️ Maskiner',
  '3D-Printning': '⚙️ Maskiner', '3D Printing': '⚙️ Maskiner',
  'Folieskæring': '⚙️ Maskiner', 'Vinyl Cutting': '⚙️ Maskiner',
  'Digitalt Broderi': '⚙️ Maskiner', 'Digital Embroidery': '⚙️ Maskiner',
  'Materialekendskab': '⚙️ Maskiner', 'Materials Knowledge': '⚙️ Maskiner', 'Materials': '⚙️ Maskiner', 'Materials Science': '⚙️ Maskiner',

  'Elektronik': '🔌 Hardware og Elektronik', 'Electronics': '🔌 Hardware og Elektronik',
  'Microcontroller': '🔌 Hardware og Elektronik', 'Microcontrollers': '🔌 Hardware og Elektronik',

  'Værkstedskultur': '🤝 Værkstedskultur', 'Shop Culture': '🤝 Værkstedskultur', 'Makerspace Culture': '🤝 Værkstedskultur', 'Workshop Culture': '🤝 Værkstedskultur',
  'Netværk & Fællesskab': '👥 Fællesskab & Netværk', 'Network & Community': '👥 Fællesskab & Netværk',
  'Pædagogik & Praksis': '🎓 Didaktik & Facilitering', 'Pedagogy & Practice': '🎓 Didaktik & Facilitering',
  'Entreprenørskab': '💼 Forretning & Værksted', 'Entrepreneurship': '💼 Forretning & Værksted',
  'Kultur & Oplevelse': '✨ Maker Faire & Kultur', 'Culture & Experience': '✨ Maker Faire & Kultur'
};

export const DOMAIN_I18N_KEYS = {
  '💻 Software': 'domain_software',
  '⚙️ Maskiner': 'domain_machines',
  '🔌 Hardware og Elektronik': 'domain_hardware',
  '🤝 Værkstedskultur': 'domain_culture',
  '👥 Fællesskab & Netværk': 'domain_community',
  '🎓 Didaktik & Facilitering': 'domain_pedagogy',
  '💼 Forretning & Værksted': 'domain_business',
  '✨ Maker Faire & Kultur': 'domain_makerfaire'
};

export const CATEGORY_PAIRS = [
  { da: 'Filhåndtering', en: 'File Management' },
  { da: 'Vektorgrafik', en: 'Vector Graphics' },
  { da: 'Rastergrafik', en: 'Raster Graphics' },
  { da: '3D-Modellering', en: '3D Modeling' },
  { da: 'Digitalt Broderi', en: 'Digital Embroidery' },
  { da: 'Materialekendskab', en: 'Materials Knowledge', aliases: ['Materials', 'Materials Science'] },
  { da: 'Folieskæring', en: 'Vinyl Cutting' },
  { da: '3D-Printning', en: '3D Printing' },
  { da: 'CO2 Laserskæring', en: 'CO2 Laser Cutting' },
  { da: 'Laserskæring', en: 'Laser Cutting' },
  { da: 'Elektronik', en: 'Electronics' },
  { da: 'Microcontroller', en: 'Microcontrollers' },
  { da: 'Værkstedskultur', en: 'Shop Culture', aliases: ['Makerspace Culture', 'Workshop Culture'] },
  { da: 'Netværk & Fællesskab', en: 'Network & Community' },
  { da: 'Pædagogik & Praksis', en: 'Pedagogy & Practice' },
  { da: 'Entreprenørskab', en: 'Entrepreneurship' },
  { da: 'Kultur & Oplevelse', en: 'Culture & Experience' }
];

const CATEGORY_TO_PAIR = new Map();
CATEGORY_PAIRS.forEach((pair) => {
  CATEGORY_TO_PAIR.set(pair.da, pair);
  CATEGORY_TO_PAIR.set(pair.en, pair);
  (pair.aliases || []).forEach((alias) => CATEGORY_TO_PAIR.set(alias, pair));
});

export function getCanonicalCategory(catName) {
  const clean = String(catName || '').trim();
  const pair = CATEGORY_TO_PAIR.get(clean);
  return pair ? pair.da : clean;
}

export function getPairedCategory(catName, targetLang = null) {
  const clean = String(catName || '').trim();
  const pair = CATEGORY_TO_PAIR.get(clean);
  if (!pair) return clean;
  if (targetLang === 'da') return pair.da;
  if (targetLang === 'en') return pair.en;
  return clean === pair.da ? pair.en : pair.da;
}

export function getCategoryEquivalents(catName) {
  const clean = String(catName || '').trim();
  const pair = CATEGORY_TO_PAIR.get(clean);
  if (!pair) return [clean];
  return [pair.da, pair.en, ...(pair.aliases || [])];
}

export function matchesCategoryList(catList, catName) {
  if (!Array.isArray(catList) || catList.length === 0) return false;
  const equivs = new Set(getCategoryEquivalents(catName));
  return catList.some((c) => equivs.has(String(c || '').trim()));
}

export const CATEGORY_ORDER = CATEGORY_PAIRS.flatMap((p) => [p.da, p.en, ...(p.aliases || [])]);

export const DOMAIN_ICONS = {
  '💻 Software': 'monitor',
  '⚙️ Maskiner': 'cog',
  '🔌 Hardware og Elektronik': 'cpu',
  '🤝 Værkstedskultur': 'shield-check',
  '👥 Fællesskab & Netværk': 'users',
  '🎓 Didaktik & Facilitering': 'book-open',
  '💼 Forretning & Værksted': 'briefcase',
  '✨ Maker Faire & Kultur': 'sparkles'
};

export const DOMAIN_ORDER = [
  '💻 Software',
  '⚙️ Maskiner',
  '🔌 Hardware og Elektronik',
  '🤝 Værkstedskultur',
  '👥 Fællesskab & Netværk',
  '🎓 Didaktik & Facilitering',
  '💼 Forretning & Værksted',
  '✨ Maker Faire & Kultur'
];

export const MAKER_DEFAULT_DOMAINS = [
  '💻 Software',
  '⚙️ Maskiner',
  '🔌 Hardware og Elektronik',
  '🤝 Værkstedskultur'
];

export const BRANCH_COLOR_PALETTE = [
  { stroke: '#34d399', fill: '#063325', text: '#6ee7b7' },
  { stroke: '#38bdf8', fill: '#082f49', text: '#7dd3fc' },
  { stroke: '#a78bfa', fill: '#2e1065', text: '#c4b5fd' },
  { stroke: '#f472b6', fill: '#500724', text: '#f9a8d4' },
  { stroke: '#fb923c', fill: '#431407', text: '#fdba74' },
  { stroke: '#facc15', fill: '#422006', text: '#fde047' },
  { stroke: '#2dd4bf', fill: '#042f2e', text: '#5eead4' },
  { stroke: '#60a5fa', fill: '#172554', text: '#93c5fd' },
  { stroke: '#e879f9', fill: '#4a044e', text: '#f0abfc' },
  { stroke: '#fb7185', fill: '#4c0519', text: '#fda4af' },
  { stroke: '#a3e635', fill: '#1a2e05', text: '#bef264' },
  { stroke: '#22d3ee', fill: '#083344', text: '#67e8f9' },
  { stroke: '#818cf8', fill: '#1e1b4b', text: '#a5b4fc' },
  { stroke: '#f59e0b', fill: '#451a03', text: '#fcd34d' },
  { stroke: '#4ade80', fill: '#052e16', text: '#86efac' },
  { stroke: '#c084fc', fill: '#3b0764', text: '#d8b4fe' },
  { stroke: '#f87171', fill: '#450a0a', text: '#fca5a5' },
  { stroke: '#14b8a6', fill: '#042f2e', text: '#5eead4' },
  { stroke: '#0ea5e9', fill: '#0c4a6e', text: '#7dd3fc' },
  { stroke: '#ec4899', fill: '#500724', text: '#f9a8d4' },
  { stroke: '#eab308', fill: '#422006', text: '#fef08a' },
  { stroke: '#84cc16', fill: '#1a2e05', text: '#d9f99d' },
  { stroke: '#6366f1', fill: '#1e1b4b', text: '#c7d2fe' },
  { stroke: '#f97316', fill: '#431407', text: '#fed7aa' }
];

export function getBranchColorStyle(catName, stableKey = null) {
  const canonical = getCanonicalCategory(catName);
  const pairIdx = CATEGORY_PAIRS.findIndex((p) => p.da === canonical);
  let idx;
  if (pairIdx >= 0) {
    idx = pairIdx % BRANCH_COLOR_PALETTE.length;
  } else {
    const seed = String(stableKey || canonical);
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    idx = hash % BRANCH_COLOR_PALETTE.length;
  }
  const c = BRANCH_COLOR_PALETTE[idx];
  return `--branch-stroke:${c.stroke}; --branch-fill:${c.fill}; --branch-text:${c.text};`;
}
