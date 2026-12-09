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