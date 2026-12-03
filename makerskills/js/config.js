export const SUPABASE_URL = 'https://roxcgmhqtyenmhdubzig.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJveGNnbWhxdHllbm1oZHViemlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY5NjA3MTgsImV4cCI6MjEwMjUzNjcxOH0.ZBs7GtWZX02ZVTig88DDq-CCSWuGGSGqzvJxdwcsY1g';

export const PROOF_BUCKET = 'skill-proofs';
export const DEFAULT_POINTS = 10;
export const DEFAULT_THRESHOLD = 50;
export const BASE_EDITOR_LEVELS = 5;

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
  'Materialekendskab': '⚙️ Maskiner', 'Materials Knowledge': '⚙️ Maskiner', 'Materials': '⚙️ Maskiner',

  'Elektronik': '🔌 Hardware og Elektronik', 'Electronics': '🔌 Hardware og Elektronik',
  'Microcontroller': '🔌 Hardware og Elektronik', 'Microcontrollers': '🔌 Hardware og Elektronik',

  'Værkstedskultur': '🤝 Værkstedskultur', 'Shop Culture': '🤝 Værkstedskultur', 'Makerspace Culture': '🤝 Værkstedskultur',
  'Netværk & Fællesskab': '👥 Fællesskab & Netværk', 'Network & Community': '👥 Fællesskab & Netværk',
  'Pædagogik & Praksis': '🎓 Didaktik & Facilitering', 'Pedagogy & Practice': '🎓 Didaktik & Facilitering',
  'Entreprenørskab': '💼 Forretning & Værksted', 'Entrepreneurship': '💼 Forretning & Værksted',
  'Kultur & Oplevelse': '✨ Maker Faire & Kultur', 'Culture & Experience': '✨ Maker Faire & Kultur'
};

export const CATEGORY_ORDER = [
  'Filhåndtering', 'File Management',
  'Vektorgrafik', 'Vector Graphics',
  'Rastergrafik', 'Raster Graphics',
  '3D-Modellering', '3D Modeling',
  'Digitalt Broderi', 'Digital Embroidery',
  'Materialekendskab', 'Materials Knowledge', 'Materials',
  'Folieskæring', 'Vinyl Cutting',
  '3D-Printning', '3D Printing',
  'CO2 Laserskæring', 'CO2 Laser Cutting',
  'Laserskæring', 'Laser Cutting',
  'Elektronik', 'Electronics',
  'Microcontroller', 'Microcontrollers',
  'Værkstedskultur', 'Shop Culture', 'Makerspace Culture',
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