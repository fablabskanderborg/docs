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


/* ============================================================================
   EMBED-KODE, YOUTUBE-KLIP (START/SLUT) & TIDSKONVERTERING
   ============================================================================ */
export function parseTimeToSeconds(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().toLowerCase();
  if (!str) return null;

  if (/^\d+s?$/.test(str)) {
    const n = parseInt(str, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  // mm:ss eller hh:mm:ss
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(str)) {
    const parts = str.split(':').map((p) => parseInt(p, 10));
    if (parts.some((n) => !Number.isFinite(n))) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  // YouTube-format f.eks. 1h2m11s / 2m11s
  const hms = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const h = parseInt(hms[1] || '0', 10);
    const m = parseInt(hms[2] || '0', 10);
    const s = parseInt(hms[3] || '0', 10);
    return h * 3600 + m * 60 + s;
  }

  return null;
}

export function formatSecondsToTime(totalSec) {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(Number(totalSec))) return '';
  const sec = Math.max(0, Math.floor(Number(totalSec)));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad2 = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${m}:${pad2(s)}`;
}

export function extractUrlFromInput(raw) {
  let str = String(raw || '').trim();
  if (!str) return '';

  // Hvis brugeren indsætter en hel <iframe ... src="..."> embed-kode
  if (/<iframe\b/i.test(str)) {
    const srcMatch = str.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (srcMatch) {
      str = (srcMatch[1] || srcMatch[2] || srcMatch[3] || '').trim();
    }
  }

  // Afkod HTML-entiteter fra YouTube/Vimeo embed-koder
  str = str
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&quot;/gi, '"');

  // Ret semikolon i query-parametre (f.eks. start=131;end=255 -> start=131&end=255)
  const qIdx = str.indexOf('?');
  if (qIdx >= 0) {
    const base = str.slice(0, qIdx);
    const queryAndHash = str.slice(qIdx + 1).replace(
      /;(?=(?:start|end|t|si|rel|list|autoplay|mute|loop|controls|modestbranding|enablejsapi)=)/gi,
      '&'
    );
    str = `${base}?${queryAndHash}`;
  }

  return str.trim();
}

export function parseYouTubeMedia(raw) {
  const cleanUrl = extractUrlFromInput(raw);
  if (!cleanUrl) return null;
  if (!/(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(cleanUrl)) return null;

  let videoId = '';
  let start = null;
  let end = null;

  try {
    const parsed = new URL(cleanUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;

    if (host.includes('youtu.be')) {
      videoId = path.replace(/^\/+/, '').split('/')[0] || '';
    } else if (/^\/(embed|shorts|live|v)\//i.test(path)) {
      videoId = path.split('/')[2] || '';
    } else {
      videoId = parsed.searchParams.get('v') || '';
    }

    start = parseTimeToSeconds(parsed.searchParams.get('start') ?? parsed.searchParams.get('t'));
    end = parseTimeToSeconds(parsed.searchParams.get('end'));

    if (start === null && parsed.hash) {
      const hashMatch = parsed.hash.match(/t=([0-9hms:]+)/i);
      if (hashMatch?.[1]) start = parseTimeToSeconds(hashMatch[1]);
    }
  } catch {
    const idMatch = cleanUrl.match(/(?:embed\/|shorts\/|live\/|youtu\.be\/|[?&]v=)([a-zA-Z0-9_-]{6,})/);
    videoId = idMatch?.[1] || '';
    const stMatch = cleanUrl.match(/[?&#;](?:start|t)=([0-9hms:]+)/i);
    const enMatch = cleanUrl.match(/[?&#;]end=([0-9hms:]+)/i);
    if (stMatch?.[1]) start = parseTimeToSeconds(stMatch[1]);
    if (enMatch?.[1]) end = parseTimeToSeconds(enMatch[1]);
  }

  videoId = String(videoId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!videoId) return null;

  if (start !== null && start <= 0) start = 0;
  if (end !== null && (end <= 0 || (start !== null && end <= start))) {
    end = null;
  }

  const embedParams = new URLSearchParams();
  embedParams.set('rel', '0');
  embedParams.set('modestbranding', '1');
  embedParams.set('enablejsapi', '1');
  if (start !== null && start > 0) embedParams.set('start', String(start));
  if (end !== null && end > 0) embedParams.set('end', String(end));
  if (typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)) {
    embedParams.set('origin', window.location.origin);
  }

  const canonicalParams = new URLSearchParams();
  if (start !== null && start > 0) canonicalParams.set('start', String(start));
  if (end !== null && end > 0) canonicalParams.set('end', String(end));
  const canonQs = canonicalParams.toString();

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}${start !== null && start > 0 ? `&t=${start}s` : ''}`;

  return {
    videoId,
    start,
    end,
    embedUrl: `https://www.youtube.com/embed/${videoId}?${embedParams.toString()}`,
    canonicalUrl: `https://www.youtube.com/embed/${videoId}${canonQs ? `?${canonQs}` : ''}`,
    watchUrl
  };
}

export function setYouTubeClipRange(raw, startInput, endInput) {
  const yt = parseYouTubeMedia(raw);
  if (!yt) return extractUrlFromInput(raw);
  const start = parseTimeToSeconds(startInput);
  const end = parseTimeToSeconds(endInput);
  const params = new URLSearchParams();
  if (start !== null && start > 0) params.set('start', String(start));
  if (end !== null && end > 0 && (start === null || end > start)) params.set('end', String(end));
  const qs = params.toString();
  return `https://www.youtube.com/embed/${yt.videoId}${qs ? `?${qs}` : ''}`;
}

export function formatDurationCompact(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0));
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}
