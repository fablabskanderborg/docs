import {
  BASE_EDITOR_LEVELS,
  DEFAULT_POINTS,
  DEFAULT_THRESHOLD,
  DOMAIN_MAP,
  getPairedCategory,
  normalizeLang
} from '../config.js';
import { state, roles } from '../state.js';
import { t, tf } from '../i18n.js';
import { esc, refreshIcons, sanitizeIcon, sortCategoriesConsistently } from '../utils.js';
import { fetchCatalog, supabaseClient } from '../api.js';
import { getThreshold } from '../engine/progression.js';

let isOpen = false;
let baseline = null;
let draft = null;
let veLang = 'da';
let veBranch = '';
let selectedKey = null;
let connectMode = false;
let connectSourceId = null;
let sortables = [];
let onCatalogChanged = () => {};

const skKey = (lang, id) => `${normalizeLang(lang)}::${id}`;
const thKey = (lang, cat, lvl) => `${normalizeLang(lang)}::${cat}::${lvl}`;
const cnKey = (from, to) => `${from}=>${to}`;
const otherLangOf = (lang) => (normalizeLang(lang) === 'en' ? 'da' : 'en');

function syncStructuralToPairedLang(skill) {
  if (!skill || !draft) return;
  const pairedLang = otherLangOf(skill.lang);
  const pk = skKey(pairedLang, skill.id);
  const paired = draft.skills[pk];
  if (!paired) return;
  paired.level = parseInt(skill.level, 10) || 1;
  paired.points = parseInt(skill.points, 10) || 0;
  paired.svg = skill.svg || 'folder';
  paired.requireProof = !!skill.requireProof;
  paired.isOfficial = skill.isOfficial !== false;
}

export function initVisualEditor(cbs) {
  onCatalogChanged = cbs.onCatalogChanged;

  document.getElementById('veLangSelect').addEventListener('change', (e) => {
    const nextLang = normalizeLang(e.target.value);
    const prevBranch = veBranch;
    const prevSelectedSkill = selectedKey ? draft?.skills?.[selectedKey] : null;
    veLang = nextLang;
    veBranch = prevBranch ? getPairedCategory(prevBranch, veLang) : '';
    selectedKey = prevSelectedSkill && draft?.skills?.[skKey(veLang, prevSelectedSkill.id)]
      ? skKey(veLang, prevSelectedSkill.id)
      : null;
    connectSourceId = null;
    populateBranches();
    renderBoard();
    renderInspector();
  });

  document.getElementById('veBranchSelect').addEventListener('change', (e) => {
    veBranch = e.target.value;
    selectedKey = null;
    connectSourceId = null;
    renderBoard();
    renderInspector();
    scrollBoardToBottom();
  });

  document.getElementById('veAddBranchBtn').addEventListener('click', addNewBranch);
  document.getElementById('veConnectModeBtn').addEventListener('click', () => toggleConnectMode());
  document.getElementById('veExitConnectBtn').addEventListener('click', () => toggleConnectMode(false));
  document.getElementById('vePushBtn').addEventListener('click', pushAllChanges);
  document.getElementById('veCloseBtn').addEventListener('click', attemptCloseVisualEditor);

  window.addEventListener('resize', () => { if (isOpen) drawRedLines(); });
  window.addEventListener('beforeunload', (e) => {
    if (hasUnsavedEditorChanges()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

export function hasUnsavedEditorChanges() {
  return isOpen && baseline && draft && computeDiff().totalChanges > 0;
}

export function openVisualEditor(preselectBranch = '', preselectSkillKey = null) {
  if (!roles.canEditOfficialTree()) {
    alert(t('ve_admin_only'));
    return;
  }
  baseline = buildSnapshot();
  draft = JSON.parse(JSON.stringify(baseline));
  veLang = normalizeLang(state.lang);
  veBranch = preselectBranch || Array.from(state.expandedCategories)[0] || '';
  selectedKey = preselectSkillKey;
  connectMode = false;
  connectSourceId = null;
  isOpen = true;

  document.getElementById('veLangSelect').value = veLang;
  document.getElementById('veConnectModeBtn').classList.remove('active');
  document.getElementById('veConnectBanner').style.display = 'none';

  populateBranches();
  document.getElementById('visualEditorModal').style.display = 'flex';
  renderBoard();
  renderInspector();
  updateDirtyUI();
  scrollBoardToBottom();
}

export function openVisualEditorForSkill(skill) {
  if (!skill) return openVisualEditor();
  openVisualEditor(skill.cat, skKey(skill.lang || state.lang, skill.id));
}

export function attemptCloseVisualEditor() {
  const diff = computeDiff();
  if (diff.totalChanges > 0) {
    if (!confirm(tf('ve_confirm_close', { count: diff.totalChanges }))) return;
  }
  isOpen = false;
  connectMode = false;
  connectSourceId = null;
  document.getElementById('visualEditorModal').style.display = 'none';
  onCatalogChanged();
}

function scrollBoardToBottom() {
  requestAnimationFrame(() => {
    const scroller = document.getElementById('veBoardScroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });
}

function buildSnapshot() {
  const skills = {};
  state.allSkills.forEach((s) => {
    skills[skKey(s.lang, s.id)] = { ...s, level: Math.max(1, parseInt(s.level, 10) || 1) };
  });
  const thresholds = { ...state.levelThresholds };
  const connections = [...new Set(state.skillConnections.map((c) => cnKey(c.from_skill_id, c.to_skill_id)))].sort();
  return { skills, thresholds, connections };
}

function normalizeSkill(s) {
  return JSON.stringify([
    s.lang, s.id, s.cat, s.catTitle || '#', s.subCat || '',
    parseInt(s.level, 10) || 1, parseInt(s.points, 10) || 0,
    s.svg || 'folder', (s.shortDesc || '').trim(), (s.fullDesc || '').trim(),
    (s.guideUrl || '').trim(), (s.guideText || '').trim(), (s.infoText || '').trim(),
    s.isOfficial !== false, !!s.requireProof
  ]);
}

function computeDiff() {
  const upsertedSkills = [];
  const deletedSkills = [];

  Object.keys(draft.skills).forEach((k) => {
    if (!baseline.skills[k] || normalizeSkill(draft.skills[k]) !== normalizeSkill(baseline.skills[k])) {
      upsertedSkills.push(draft.skills[k]);
    }
  });
  Object.keys(baseline.skills).forEach((k) => {
    if (!draft.skills[k]) deletedSkills.push({ id: baseline.skills[k].id, lang: baseline.skills[k].lang });
  });

  const upsertedThresholds = [];
  const thKeys = new Set([...Object.keys(baseline.thresholds), ...Object.keys(draft.thresholds)]);
  thKeys.forEach((k) => {
    const bVal = baseline.thresholds[k] ?? DEFAULT_THRESHOLD;
    const dVal = draft.thresholds[k] ?? DEFAULT_THRESHOLD;
    if (Number(bVal) !== Number(dVal)) {
      const [lang, category, lvl] = k.split('::');
      upsertedThresholds.push({ lang, category, level: parseInt(lvl, 10), threshold: Number(dVal) });
    }
  });

  const baseSet = new Set(baseline.connections);
  const draftSet = new Set(draft.connections);
  const addedConnections = [];
  const deletedConnections = [];

  draftSet.forEach((ck) => {
    if (!baseSet.has(ck)) {
      const [from_skill_id, to_skill_id] = ck.split('=>');
      addedConnections.push({ from_skill_id, to_skill_id, connection_type: 'exception' });
    }
  });
  baseSet.forEach((ck) => {
    if (!draftSet.has(ck)) {
      const [from_skill_id, to_skill_id] = ck.split('=>');
      deletedConnections.push({ from_skill_id, to_skill_id });
    }
  });

  const totalChanges =
    upsertedSkills.length + deletedSkills.length + upsertedThresholds.length +
    addedConnections.length + deletedConnections.length;

  return { upsertedSkills, deletedSkills, upsertedThresholds, addedConnections, deletedConnections, totalChanges };
}

function updateDirtyUI() {
  const { totalChanges } = computeDiff();
  const badge = document.getElementById('veDirtyBadge');
  const pushBtn = document.getElementById('vePushBtn');
  badge.className = `ve-dirty-badge ${totalChanges > 0 ? 'has-changes' : ''}`;
  if (totalChanges === 0) badge.textContent = t('ve_no_changes');
  else if (totalChanges === 1) badge.textContent = t('ve_unsaved_one');
  else badge.textContent = tf('ve_unsaved_many', { count: totalChanges });
  pushBtn.disabled = totalChanges === 0;
  pushBtn.textContent = tf('ve_push_btn', { count: totalChanges });
}

function getDraftBranches(lang) {
  const set = new Set();
  Object.values(draft.skills).forEach((s) => { if (normalizeLang(s.lang) === lang && s.cat) set.add(s.cat); });
  return sortCategoriesConsistently(Array.from(set));
}

function populateBranches() {
  const sel = document.getElementById('veBranchSelect');
  const branches = getDraftBranches(veLang);
  sel.innerHTML = branches.length
    ? branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('')
    : `<option value="">${esc(t('ve_no_branches'))}</option>`;
  veBranch = branches.includes(veBranch) ? veBranch : branches[0] || '';
  sel.value = veBranch;
}

function addNewBranch() {
  const name = prompt(t('ve_prompt_branch'));
  if (!name?.trim()) return;
  veBranch = name.trim();
  addSkillAtLevel(1);
  populateBranches();
  document.getElementById('veBranchSelect').value = veBranch;
}

function toggleConnectMode(force) {
  connectMode = typeof force === 'boolean' ? force : !connectMode;
  connectSourceId = null;
  document.getElementById('veConnectModeBtn').classList.toggle('active', connectMode);
  document.getElementById('veConnectBanner').style.display = connectMode ? 'flex' : 'none';
  document.getElementById('veConnectBannerText').textContent = t('ve_connect_hint');
  renderBoard();
}

function findDraftSkill(id, lang) {
  return draft.skills[skKey(lang, id)] || Object.values(draft.skills).find((s) => s.id === id) || null;
}

function getLevelsDesc(branchSkills) {
  const maxLvl = branchSkills.reduce((mx, s) => Math.max(mx, parseInt(s.level, 10) || 1), 1);
  const topLvl = Math.max(BASE_EDITOR_LEVELS, maxLvl);
  const levels = [];
  for (let l = topLvl; l >= 1; l--) levels.push(l);
  return { levels, topLvl };
}

function renderBoard() {
  const board = document.getElementById('veBoard');
  sortables.forEach((s) => s.destroy());
  sortables = [];
  board.innerHTML = '<svg class="ve-svg-overlay" id="veSvgOverlay"></svg>';

  if (!veBranch) {
    board.insertAdjacentHTML('beforeend', `<p style="padding:30px; color:var(--text-muted);">${esc(t('ve_select_branch_hint'))}</p>`);
    return;
  }

  const branchSkills = Object.values(draft.skills).filter((s) => normalizeLang(s.lang) === veLang && s.cat === veBranch);
  const branchIds = new Set(branchSkills.map((s) => s.id));
  const { levels, topLvl } = getLevelsDesc(branchSkills);

  levels.forEach((lvl) => {
    const lvlSkills = branchSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
    const totalPts = lvlSkills.reduce((sum, s) => sum + (parseInt(s.points, 10) || 0), 0);
    const curTh = getThreshold(veLang, veBranch, lvl, draft.thresholds);

    const row = document.createElement('div');
    row.className = 've-level-row';
    row.dataset.level = lvl;

    const meta = document.createElement('div');
    meta.className = 've-row-meta';
    meta.innerHTML = `
      <div>
        <div class="ve-row-title"><span>${esc(t('level'))} ${lvl}</span><span class="ve-row-pts-sum">${totalPts} pt</span></div>
        ${lvl < topLvl ? `
          <div class="ve-threshold-row">
            <span>${esc(tf('ve_open_next', { next: lvl + 1 }))}</span>
            <div style="display:flex; align-items:center; gap:4px;">
              <input type="number" min="0" step="5" class="ve-threshold-input" value="${curTh}"><span>pt</span>
            </div>
          </div>
          ${totalPts > 0 && curTh > totalPts ? `<div class="ve-threshold-warn">${esc(tf('ve_threshold_warn', { max: totalPts }))}</div>` : ''}
        ` : `<div class="ve-threshold-row" style="justify-content:center; color:var(--text-muted);">${esc(t('ve_top_level'))}</div>`}
      </div>
      <button type="button" class="btn btn-sm btn-secondary" style="width:100%;">${esc(tf('ve_new_in_level', { lvl }))}</button>
    `;

    meta.querySelector('.ve-threshold-input')?.addEventListener('change', (e) => {
      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
      draft.thresholds[thKey(veLang, veBranch, lvl)] = val;
      // Hold DA og EN tærskler 1-til-1 synkroniseret
      const pairedLang = otherLangOf(veLang);
      const pairedCat = getPairedCategory(veBranch, pairedLang);
      draft.thresholds[thKey(pairedLang, pairedCat, lvl)] = val;
      updateDirtyUI();
      renderBoard();
    });
    meta.querySelector('button').addEventListener('click', () => addSkillAtLevel(lvl));

    const cardsWrap = document.createElement('div');
    cardsWrap.className = 've-row-cards';
    cardsWrap.dataset.level = lvl;

    lvlSkills.forEach((s) => {
      const k = skKey(s.lang, s.id);
      const crossOut = draft.connections
        .map((c) => c.split('=>'))
        .filter(([from, to]) => from === s.id && !branchIds.has(to));

      const card = document.createElement('div');
      card.className = `ve-card ${selectedKey === k ? 'selected' : ''} ${connectSourceId === s.id ? 'connect-source' : ''}`;
      card.dataset.skillKey = k;
      card.dataset.skillId = s.id;
      card.dataset.level = lvl;

      const dotTitle = s.requireProof ? t('ve_requires_photo_title') : t('ve_has_guide_title');
      card.innerHTML = `
        <span class="ve-card-pts">${s.points} pt</span>
        ${s.guideUrl || s.guideText || s.requireProof ? `<span class="ve-card-guide-dot" title="${esc(dotTitle)}">${s.guideUrl || s.guideText ? '📘' : ''}${s.requireProof ? '📷' : ''}</span>` : ''}
        <i data-lucide="${esc(s.svg)}" style="width:20px; height:20px; color:var(--accent-primary);"></i>
        <div class="ve-card-title">${esc(s.shortDesc)}${!s.isOfficial ? ' ★' : ''}</div>
        <div class="ve-card-id">${esc(s.id)}</div>
        ${crossOut.length ? `<div class="ve-card-links">${crossOut.map(([, toId]) => {
          const trg = findDraftSkill(toId, veLang);
          return `<span class="ve-link-chip">↗ ${esc(trg ? `${trg.cat}: ${trg.shortDesc}` : toId)}</span>`;
        }).join('')}</div>` : ''}
      `;

      card.addEventListener('click', (e) => {
        e.stopPropagation();
        handleCardClick(s);
      });
      cardsWrap.appendChild(card);
    });

    row.appendChild(meta);
    row.appendChild(cardsWrap);
    board.appendChild(row);

    if (window.Sortable) {
      sortables.push(
        new window.Sortable(cardsWrap, {
          group: 've-levels',
          animation: 150,
          ghostClass: 'sortable-ghost',
          onEnd: (evt) => {
            const movedKey = evt.item.dataset.skillKey;
            const newLvl = parseInt(evt.to.dataset.level, 10) || 1;
            if (movedKey && draft.skills[movedKey]) {
              draft.skills[movedKey].level = newLvl;
              syncStructuralToPairedLang(draft.skills[movedKey]);
              updateDirtyUI();
              renderBoard();
              if (selectedKey === movedKey) renderInspector();
            }
          }
        })
      );
    }
  });

  refreshIcons();
  requestAnimationFrame(drawRedLines);
}

function handleCardClick(skill) {
  if (connectMode) {
    if (!connectSourceId) {
      connectSourceId = skill.id;
      document.getElementById('veConnectBannerText').textContent = tf('ve_connect_source', { title: skill.shortDesc });
      renderBoard();
      return;
    }
    if (connectSourceId === skill.id) {
      connectSourceId = null;
      renderBoard();
      return;
    }
    const ck = cnKey(connectSourceId, skill.id);
    const idx = draft.connections.indexOf(ck);
    if (idx >= 0) draft.connections.splice(idx, 1);
    else { draft.connections.push(ck); draft.connections.sort(); }
    connectSourceId = null;
    updateDirtyUI();
    renderBoard();
    renderInspector();
    return;
  }

  selectedKey = skKey(skill.lang, skill.id);
  renderBoard();
  renderInspector();
}

function drawRedLines() {
  const svg = document.getElementById('veSvgOverlay');
  const board = document.getElementById('veBoard');
  if (!svg || !board) return;

  const svgNS = 'http://www.w3.org/2000/svg';
  svg.innerHTML = '<defs><marker id="veRedArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" /></marker></defs>';
  const rect = board.getBoundingClientRect();
  svg.setAttribute('width', board.scrollWidth);
  svg.setAttribute('height', board.scrollHeight);

  const cardMap = {};
  board.querySelectorAll('.ve-card').forEach((c) => {
    const r = c.getBoundingClientRect();
    cardMap[c.dataset.skillId] = {
      level: parseInt(c.dataset.level, 10) || 1,
      top: r.top - rect.top,
      bottom: r.bottom - rect.top,
      cx: r.left - rect.left + r.width / 2,
      cy: r.top - rect.top + r.height / 2
    };
  });

  const conns = draft.connections.map((c) => c.split('=>')).filter(([f, to]) => cardMap[f] && cardMap[to]);
  conns.forEach(([fromId, toId], idx) => {
    const a = cardMap[fromId];
    const b = cardMap[toId];
    const shift = ((idx % 5) - 2) * 10;
    let d;
    if (a.level === b.level) {
      const archY = Math.min(a.top, b.top) - 26 - (idx % 3) * 10;
      d = `M ${a.cx} ${a.top - 2} C ${a.cx} ${archY}, ${b.cx} ${archY}, ${b.cx} ${b.top - 4}`;
    } else {
      const up = b.cy < a.cy;
      const sy = up ? a.top - 2 : a.bottom + 2;
      const ey = up ? b.bottom + 5 : b.top - 5;
      if (Math.abs(b.level - a.level) > 1) {
        const bowX = Math.max(a.cx, b.cx) + 75 + (idx % 4) * 16;
        d = `M ${a.cx} ${sy} C ${bowX} ${sy}, ${bowX} ${ey}, ${b.cx} ${ey}`;
      } else {
        const midY = (sy + ey) / 2 + shift;
        d = `M ${a.cx} ${sy} C ${a.cx} ${midY}, ${b.cx} ${midY}, ${b.cx} ${ey}`;
      }
    }

    const hit = document.createElementNS(svgNS, 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('class', 've-red-hit');
    hit.addEventListener('click', () => {
      if (confirm(t('ve_confirm_remove_conn'))) {
        draft.connections = draft.connections.filter((c) => c !== cnKey(fromId, toId));
        updateDirtyUI();
        renderBoard();
        renderInspector();
      }
    });

    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('d', d);
    line.setAttribute('class', 've-red-line');
    line.setAttribute('marker-end', 'url(#veRedArrow)');

    svg.appendChild(hit);
    svg.appendChild(line);
  });
}

function addSkillAtLevel(level) {
  const defaultId = `${veBranch.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X')}_${Date.now().toString().slice(-4)}`;
  const rawId = prompt(tf('ve_prompt_id', { branch: veBranch, lvl: level }), defaultId);
  if (!rawId?.trim()) return;
  const cleanId = rawId.trim().toUpperCase().replace(/\s+/g, '_');
  const k = skKey(veLang, cleanId);
  if (draft.skills[k]) return alert(t('ve_id_exists'));

  const title = prompt(t('ve_prompt_title'), t('ve_default_title')) || cleanId;
  const sample = Object.values(draft.skills).find((s) => normalizeLang(s.lang) === veLang && s.cat === veBranch);

  const newSkill = {
    lang: veLang, id: cleanId, cat: veBranch, catTitle: '#', subCat: sample?.subCat || '',
    level, points: DEFAULT_POINTS, svg: sample?.svg || 'star',
    shortDesc: title.trim(), fullDesc: '', guideUrl: '', guideText: '', infoText: '',
    isOfficial: true, requireProof: false, createdBy: state.user?.id || null, visibility: 'public', version: 1
  };
  draft.skills[k] = newSkill;

  // Opret samtidig modsvarende sprog-udgave, så DA og EN forbliver 1-til-1
  const pairedLang = otherLangOf(veLang);
  const pk = skKey(pairedLang, cleanId);
  if (!draft.skills[pk]) {
    const pairedCat = getPairedCategory(veBranch, pairedLang);
    const pairedSample = Object.values(draft.skills).find((s) => normalizeLang(s.lang) === pairedLang && s.cat === pairedCat);
    draft.skills[pk] = {
      ...newSkill,
      lang: pairedLang,
      cat: pairedCat,
      subCat: pairedSample?.subCat || newSkill.subCat
    };
  }

  selectedKey = k;
  updateDirtyUI();
  renderBoard();
  renderInspector();
}

function renderInspector() {
  const panel = document.getElementById('veInspector');
  if (!selectedKey || !draft.skills[selectedKey]) {
    panel.innerHTML = `<div style="color:var(--text-muted); font-size:0.86rem; text-align:center; margin-top:24px;">${esc(t('ve_inspector_empty'))}</div>`;
    return;
  }

  const s = draft.skills[selectedKey];
  const allBranches = getDraftBranches(veLang);
  const { topLvl } = getLevelsDesc(Object.values(draft.skills).filter((x) => normalizeLang(x.lang) === veLang && x.cat === veBranch));
  const outgoing = draft.connections.map((c) => c.split('=>')).filter(([f]) => f === s.id);
  const lvlPref = t('lvl_prefix');

  panel.innerHTML = `
    <h3><span>${esc(t('ve_edit_heading'))}</span><span style="font-size:0.75rem; color:var(--text-muted);">${esc(s.id)}</span></h3>
    <div class="ve-field"><label>${esc(t('ve_lbl_title'))}</label><input type="text" id="veInTitle" value="${esc(s.shortDesc)}"></div>
    <div style="display:flex; gap:8px;">
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_level'))}</label>
        <select id="veInLevel">${Array.from({ length: topLvl }, (_, i) => i + 1).map((l) => `<option value="${l}" ${s.level === l ? 'selected' : ''}>${esc(t('level'))} ${l}</option>`).join('')}</select>
      </div>
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_points'))}</label><input type="number" id="veInPoints" min="0" step="5" value="${s.points}"></div>
    </div>
    <div class="ve-field"><label>${esc(t('ve_lbl_desc'))}</label><textarea id="veInFull">${esc(s.fullDesc)}</textarea></div>
    <div class="ve-field"><label>${esc(t('ve_lbl_guide_url'))}</label><input type="text" id="veInGuideUrl" value="${esc(s.guideUrl)}"></div>
    <div class="ve-field"><label>${esc(t('ve_lbl_guide_text'))}</label><textarea id="veInGuideText">${esc(s.guideText)}</textarea></div>
    <div class="ve-field"><label>${esc(t('ve_lbl_info'))}</label><textarea id="veInInfo">${esc(s.infoText)}</textarea></div>
    <div style="display:flex; gap:8px;">
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_icon'))}</label><input type="text" id="veInSvg" value="${esc(s.svg)}"></div>
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_badge'))}</label><input type="text" id="veInCatTitle" value="${esc(s.catTitle)}"></div>
    </div>
    <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; font-weight:700; cursor:pointer; background:var(--card-bg); padding:8px 10px; border-radius:6px; border:1px solid var(--inactive-border);">
      <input type="checkbox" id="veInRequireProof" style="width:auto;" ${s.requireProof ? 'checked' : ''}>
      <span>${esc(t('ve_lbl_req_proof'))}</span>
    </label>
    <hr style="border:none; border-top:1px solid var(--inactive-border); width:100%;">
    <div>
      <strong style="color:var(--exception-red); font-size:0.86rem;">${esc(t('ve_red_conns'))}</strong>
      <div id="veOutgoingList" style="margin:8px 0;"></div>
      <div style="display:flex; flex-direction:column; gap:6px; background:var(--card-bg); padding:8px; border-radius:6px;">
        <select id="veTargetBranchSel">${allBranches.map((b) => `<option value="${esc(b)}" ${b === veBranch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>
        <select id="veTargetSkillSel"></select>
        <button type="button" class="btn btn-sm btn-red-outline" id="veAddConnBtn">${esc(t('ve_add_conn'))}</button>
      </div>
    </div>
    <button type="button" class="btn btn-danger" id="veDeleteSkillBtn" style="width:100%; margin-top:6px;">${esc(t('ve_delete_skill'))}</button>
  `;

  const bind = (id, field, parse = (v) => v, rerenderBoard = false, syncPaired = false) => {
    document.getElementById(id).addEventListener('input', (e) => {
      s[field] = parse(e.target.value);
      if (syncPaired) syncStructuralToPairedLang(s);
      updateDirtyUI();
      if (rerenderBoard) renderBoard();
    });
  };
  bind('veInTitle', 'shortDesc', (v) => v, true, false);
  bind('veInLevel', 'level', (v) => parseInt(v, 10) || 1, true, true);
  bind('veInPoints', 'points', (v) => parseInt(v, 10) || 0, true, true);
  bind('veInFull', 'fullDesc');
  bind('veInGuideUrl', 'guideUrl', (v) => v, true, false);
  bind('veInGuideText', 'guideText', (v) => v, true, false);
  bind('veInInfo', 'infoText');
  bind('veInSvg', 'svg', (v) => v, true, true);
  bind('veInCatTitle', 'catTitle');
  document.getElementById('veInRequireProof').addEventListener('change', (e) => {
    s.requireProof = !!e.target.checked;
    syncStructuralToPairedLang(s);
    updateDirtyUI();
    renderBoard();
  });

  const outWrap = document.getElementById('veOutgoingList');
  outgoing.forEach(([, toId]) => {
    const trg = findDraftSkill(toId, veLang);
    const row = document.createElement('div');
    row.className = 've-conn-item';
    row.innerHTML = `<span>➔ ${esc(trg ? `${trg.cat} (${lvlPref}${trg.level}): ${trg.shortDesc}` : toId)}</span>`;
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', () => {
      draft.connections = draft.connections.filter((c) => c !== cnKey(s.id, toId));
      updateDirtyUI();
      renderBoard();
      renderInspector();
    });
    row.appendChild(delBtn);
    outWrap.appendChild(row);
  });

  const populateTargetSkills = () => {
    const tb = document.getElementById('veTargetBranchSel').value;
    const cands = Object.values(draft.skills)
      .filter((x) => normalizeLang(x.lang) === veLang && x.cat === tb && x.id !== s.id)
      .sort((a, b) => a.level - b.level);
    document.getElementById('veTargetSkillSel').innerHTML = cands
      .map((c) => `<option value="${esc(c.id)}">${esc(lvlPref)}${c.level} • ${esc(c.shortDesc)}</option>`)
      .join('');
  };
  document.getElementById('veTargetBranchSel').addEventListener('change', populateTargetSkills);
  populateTargetSkills();

  document.getElementById('veAddConnBtn').addEventListener('click', () => {
    const targetId = document.getElementById('veTargetSkillSel').value;
    if (!targetId) return;
    const ck = cnKey(s.id, targetId);
    if (!draft.connections.includes(ck)) {
      draft.connections.push(ck);
      draft.connections.sort();
      updateDirtyUI();
      renderBoard();
      renderInspector();
    }
  });

  document.getElementById('veDeleteSkillBtn').addEventListener('click', () => {
    if (!confirm(tf('ve_confirm_delete', { title: s.shortDesc }))) return;
    delete draft.skills[selectedKey];
    // Slet også den modsvarende sprog-række for at bevare 1-til-1 mellem DA og EN
    delete draft.skills[skKey(otherLangOf(s.lang), s.id)];
    draft.connections = draft.connections.filter((c) => {
      const [f, to] = c.split('=>');
      return f !== s.id && to !== s.id;
    });
    selectedKey = null;
    updateDirtyUI();
    renderBoard();
    renderInspector();
  });
}

async function pushAllChanges() {
  const diff = computeDiff();
  if (diff.totalChanges === 0) return;

  const btn = document.getElementById('vePushBtn');
  btn.disabled = true;
  btn.textContent = t('ve_pushing');

  try {
    if (diff.upsertedSkills.length) {
      const payload = diff.upsertedSkills.map((s) => ({
        id: s.id,
        lang: normalizeLang(s.lang),
        domain: DOMAIN_MAP[s.cat] || '💻 Software',
        category: s.cat,
        category_title: s.catTitle || '#',
        subcategory: s.subCat || '',
        level: parseInt(s.level, 10) || 1,
        points: parseInt(s.points, 10) || 0,
        svg_icon: sanitizeIcon(s.svg),
        short_desc: (s.shortDesc || '').trim(),
        full_desc: (s.fullDesc || '').trim(),
        guide_url: (s.guideUrl || '').trim(),
        guide_text: (s.guideText || '').trim(),
        info_text: (s.infoText || '').trim(),
        is_official: s.isOfficial !== false,
        require_proof: !!s.requireProof,
        version: (parseInt(s.version, 10) || 1) + (baseline.skills[skKey(s.lang, s.id)] ? 1 : 0),
        updated_at: new Date().toISOString()
      }));
      const { error } = await supabaseClient.from('skills').upsert(payload, { onConflict: 'id, lang' });
      if (error) throw error;
    }

    for (const del of diff.deletedSkills) {
      const { error } = await supabaseClient.from('skills').delete().match({ id: del.id, lang: del.lang });
      if (error) throw error;
    }

    if (diff.upsertedThresholds.length) {
      const { error } = await supabaseClient
        .from('skill_level_thresholds')
        .upsert(diff.upsertedThresholds, { onConflict: 'lang, category, level' });
      if (error) throw error;
    }

    for (const delC of diff.deletedConnections) {
      const { error } = await supabaseClient.from('skill_connections').delete().match(delC);
      if (error) throw error;
    }

    if (diff.addedConnections.length) {
      const { error } = await supabaseClient
        .from('skill_connections')
        .upsert(diff.addedConnections, { onConflict: 'from_skill_id, to_skill_id' });
      if (error) throw error;
    }

    const catalog = await fetchCatalog();
    state.allSkills = catalog.skills;
    state.levelThresholds = catalog.thresholds;
    state.skillConnections = catalog.connections;

    baseline = buildSnapshot();
    draft = JSON.parse(JSON.stringify(baseline));
    updateDirtyUI();
    renderBoard();
    renderInspector();
    onCatalogChanged();
    alert(tf('ve_saved_alert', { count: diff.totalChanges }));
  } catch (err) {
    alert(`${t('ve_save_err')} ${err.message}`);
    updateDirtyUI();
  }
}
