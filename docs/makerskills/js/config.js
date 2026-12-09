export const SUPABASE_URL = 'https://roxcgmhqtyenmhdubzig.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJveGNnbWhxdHllbm1oZHViemlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY5NjA3MTgsImV4cCI6MjEwMjUzNjcxOH0.ZBs7GtWZX02ZVTig88DDq-CCSWuGGSGqzvJxdwcsY1g';

export const PROOF_BUCKET = 'skill-proofs';
export const DEFAULT_POINTS = 10;
export const DEFAULT_THRESHOLD = 50;
export const BASE_EDITOR_LEVELS = 5;

export const DOMAIN_MAP = {
  'Filhåndtering': '💻 Software', 'File Management': '💻 Software', 'Керування файлами': '💻 Software',
  'Vektorgrafik': '💻 Software', 'Vector Graphics': '💻 Software', 'Векторна графіка': '💻 Software',
  'Rastergrafik': '💻 Software', 'Raster Graphics': '💻 Software', 'Растрова графіка': '💻 Software',
  '3D-Modellering': '💻 Software', '3D Modeling': '💻 Software', '3D-Моделювання': '💻 Software',

  'CO2 Laserskæring': '⚙️ Maskiner', 'CO2 Laser Cutting': '⚙️ Maskiner', 'Лазерна різка CO2': '⚙️ Maskiner',
  'Laserskæring': '⚙️ Maskiner', 'Laser Cutting': '⚙️ Maskiner',
  '3D-Printning': '⚙️ Maskiner', '3D Printing': '⚙️ Maskiner', '3D-Друк': '⚙️ Maskiner',
  'Folieskæring': '⚙️ Maskiner', 'Vinyl Cutting': '⚙️ Maskiner', 'Плотерна різка': '⚙️ Maskiner',
  'Digitalt Broderi': '⚙️ Maskiner', 'Digital Embroidery': '⚙️ Maskiner', 'Цифрова вишивка': '⚙️ Maskiner',
  'Materialekendskab': '⚙️ Maskiner', 'Materials Knowledge': '⚙️ Maskiner', 'Materials': '⚙️ Maskiner', 'Materials Science': '⚙️ Maskiner', 'Матеріалознавство': '⚙️ Maskiner',

  'Elektronik': '🔌 Hardware og Elektronik', 'Electronics': '🔌 Hardware og Elektronik', 'Електроніка': '🔌 Hardware og Elektronik',
  'Microcontroller': '🔌 Hardware og Elektronik', 'Microcontrollers': '🔌 Hardware og Elektronik', 'Мікроконтролери': '🔌 Hardware og Elektronik',

  'Værkstedskultur': '🤝 Værkstedskultur', 'Shop Culture': '🤝 Værkstedskultur', 'Makerspace Culture': '🤝 Værkstedskultur', 'Workshop Culture': '🤝 Værkstedskultur', 'Культура майстерні': '🤝 Værkstedskultur',
  'Netværk & Fællesskab': '👥 Fællesskab & Netværk', 'Network & Community': '👥 Fællesskab & Netværk',
  'Pædagogik & Praksis': '🎓 Didaktik & Facilitering', 'Pedagogy & Practice': '🎓 Didaktik & Facilitering',
  'Entreprenørskab': '💼 Forretning & Værksted', 'Entrepreneurship': '💼 Forretning & Værksted',
  'Kultur & Oplevelse': '✨ Maker Faire & Kultur', 'Culture & Experience': '✨ Maker Faire & Kultur'
};

export const CATEGORY_ORDER = [
  'Filhåndtering', 'File Management', 'Керування файлами',
  'Vektorgrafik', 'Vector Graphics', 'Векторна графіка',
  'Rastergrafik', 'Raster Graphics', 'Растрова графіка',
  '3D-Modellering', '3D Modeling', '3D-Моделювання',
  'Digitalt Broderi', 'Digital Embroidery', 'Цифрова вишивка',
  'Materialekendskab', 'Materials Knowledge', 'Materials', 'Materials Science', 'Матеріалознавство',
  'Folieskæring', 'Vinyl Cutting', 'Плотерна різка',
  '3D-Printning', '3D Printing', '3D-Друк',
  'CO2 Laserskæring', 'CO2 Laser Cutting', 'Лазерна різка CO2',
  'Laserskæring', 'Laser Cutting',
  'Elektronik', 'Electronics', 'Електроніка',
  'Microcontroller', 'Microcontrollers', 'Мікроконтролери',
  'Værkstedskultur', 'Shop Culture', 'Makerspace Culture', 'Workshop Culture', 'Культура майстерні',
  'Netværk & Fællesskab', 'Network & Community',
  'Pædagogik & Praksis', 'Pedagogy & Practice',
  'Entreprenørskab', 'Entrepreneurship',
  'Kultur & Oplevelse', 'Culture & Experience'
];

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

// Skalerbar 24-farvers palette til "Flerfarvet (Grene)"-temaet (håndterer også fremtidige grene)
export const BRANCH_COLOR_PALETTE = [
  { stroke: '#34d399', fill: '#063325', text: '#6ee7b7' }, // 0 Smaragd
  { stroke: '#38bdf8', fill: '#082f49', text: '#7dd3fc' }, // 1 Himmelblå
  { stroke: '#a78bfa', fill: '#2e1065', text: '#c4b5fd' }, // 2 Violet
  { stroke: '#f472b6', fill: '#500724', text: '#f9a8d4' }, // 3 Pink
  { stroke: '#fb923c', fill: '#431407', text: '#fdba74' }, // 4 Orange
  { stroke: '#facc15', fill: '#422006', text: '#fde047' }, // 5 Gul
  { stroke: '#2dd4bf', fill: '#042f2e', text: '#5eead4' }, // 6 Turkis
  { stroke: '#60a5fa', fill: '#172554', text: '#93c5fd' }, // 7 Kongeblå
  { stroke: '#e879f9', fill: '#4a044e', text: '#f0abfc' }, // 8 Fuchsia
  { stroke: '#fb7185', fill: '#4c0519', text: '#fda4af' }, // 9 Koralrød
  { stroke: '#a3e635', fill: '#1a2e05', text: '#bef264' }, // 10 Lime
  { stroke: '#22d3ee', fill: '#083344', text: '#67e8f9' }, // 11 Cyan
  { stroke: '#818cf8', fill: '#1e1b4b', text: '#a5b4fc' }, // 12 Indigo
  { stroke: '#f59e0b', fill: '#451a03', text: '#fcd34d' }, // 13 Rav
  { stroke: '#4ade80', fill: '#052e16', text: '#86efac' }, // 14 Grøn
  { stroke: '#c084fc', fill: '#3b0764', text: '#d8b4fe' }, // 15 Lilla
  { stroke: '#f87171', fill: '#450a0a', text: '#fca5a5' }, // 16 Rød
  { stroke: '#14b8a6', fill: '#042f2e', text: '#5eead4' }, // 17 Havgrøn
  { stroke: '#0ea5e9', fill: '#0c4a6e', text: '#7dd3fc' }, // 18 Azur
  { stroke: '#ec4899', fill: '#500724', text: '#f9a8d4' }, // 19 Magenta
  { stroke: '#eab308', fill: '#422006', text: '#fef08a' }, // 20 Guld
  { stroke: '#84cc16', fill: '#1a2e05', text: '#d9f99d' }, // 21 Olivenlime
  { stroke: '#6366f1', fill: '#1e1b4b', text: '#c7d2fe' }, // 22 Blålilla
  { stroke: '#f97316', fill: '#431407', text: '#fed7aa' }  // 23 Brændt orange
];

export function getBranchColorStyle(catName) {
  const clean = String(catName || '').trim();
  const knownIdx = CATEGORY_ORDER.indexOf(clean);
  let idx;
  if (knownIdx >= 0) {
    // Saml sprog-varianter af samme gren på samme farve-indeks hvor muligt
    idx = knownIdx % BRANCH_COLOR_PALETTE.length;
  } else {
    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
      hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
    }
    idx = hash % BRANCH_COLOR_PALETTE.length;
  }
  const c = BRANCH_COLOR_PALETTE[idx];
  return `--branch-stroke:${c.stroke}; --branch-fill:${c.fill}; --branch-text:${c.text};`;
}
