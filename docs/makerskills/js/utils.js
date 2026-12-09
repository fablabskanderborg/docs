import { CATEGORY_ORDER } from './config.js';

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeIcon(iconName) {
  if (!iconName) return 'folder';
  const clean = String(iconName).toLowerCase().trim();
  const map = {
    'spline-pointer': 'pen-tool',
    'spline': 'pen-tool',
    'squares-unite': 'shapes',
    'axis-3d': 'box',
    'spool': 'disc'
  };
  return map[clean] || clean;
}

export function sortCategoriesConsistently(catArray) {
  return [...catArray].sort((a, b) => {
    const idxA = CATEGORY_ORDER.indexOf(a);
    const idxB = CATEGORY_ORDER.indexOf(b);
    if (idxA === -1 && idxB === -1) return a.localeCompare(b);
    if (idxA === -1) return 1;
    if (idxB === -1) return -1;
    return idxA - idxB;
  });
}

export function generate5LetterCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let current = '';
  let inQuotes = false;
  const clean = String(text ?? '').replace(/^\uFEFF/, '');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(current.trim());
      current = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(current.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }
  row.push(current.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

export function escapeCSVField(val) {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCSV(filename, rows) {
  const csvContent = rows.map(row => row.map(escapeCSVField).join(',')).join('\n');
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function compressImageToBlob(file, maxWidth = 1000, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width: w, height: h } = img;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Billedkomprimering fejlede'))),
          'image/jpeg',
          quality
        );
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function spawnFloatingEmojis(x, y) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const list = ['⭐', '✨', '🚀', '🎯', '💡', '🔥', '⚙️'];
  for (let i = 0; i < 5; i++) {
    const el = document.createElement('div');
    el.className = 'floating-emoji';
    el.textContent = list[Math.floor(Math.random() * list.length)];
    el.style.left = `${x + (Math.random() * 40 - 20)}px`;
    el.style.top = `${y + (Math.random() * 20 - 10)}px`;
    el.style.setProperty('--tx', `${Math.random() * 60 - 30}px`);
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }
}

export function fireSideConfetti() {
  if (typeof window.confetti !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const burst = (originX, angle, count, scalar) => {
    window.confetti({
      particleCount: count,
      angle,
      spread: 62,
      startVelocity: 52,
      scalar,
      gravity: 0.9,
      ticks: 260,
      zIndex: 35000,
      origin: { x: originX, y: 0.72 }
    });
  };

  // Stor konfetti fra begge sider af udfordringsfeltet (over modal-baggrunden)
  burst(0.08, 60, 75, 1.45);
  burst(0.92, 120, 75, 1.45);

  setTimeout(() => {
    burst(0.14, 65, 55, 1.3);
    burst(0.86, 115, 55, 1.3);
  }, 180);
}

export function triggerScreenShake() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.body.classList.add('shake');
  setTimeout(() => document.body.classList.remove('shake'), 300);
}