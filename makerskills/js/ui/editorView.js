import {
  BASE_EDITOR_LEVELS,
  DEFAULT_POINTS,
  DOMAIN_MAP,
  DOMAIN_ORDER,
  UI_LOCALE_CODES,
  getCanonicalCategory,
  getLanguageMeta,
  normalizeLang
} from '../config.js';
import { state, roles } from '../state.js';
import { getDomainLabel, populateLanguageSelects, t, tf } from '../i18n.js';
import {
  esc,
  extractUrlFromInput,
  formatSecondsToTime,
  parseYouTubeMedia,
  refreshIcons,
  sanitizeIcon,
  setYouTubeClipRange
} from '../utils.js';
import {
  createBranchInWorkshop,
  fetchCatalog,
  fetchWorkshopsAndBranches,
  forkBranchToWorkshop,
  supabaseClient,
  updateBranchMetadata,
  uploadGuideMedia
} from '../api.js';
import {
  getActiveLocation,
  getBranchLocalizedTitle,
  getLocationBranchMachines,
  getMachineById,
  getMachineRankInBranch,
  getThreshold
} from '../engine/progression.js';

let isOpen = false;
let baseline = null;
let draft = null;
let veLang = 'da';
let veBranchId = '';
let selectedKey = null;
let connectMode = false;
let connectSourceId = null;
let sortables = [];
let onCatalogChanged = () => {};

const skKey = (lang, id) => `${normalizeLang(lang)}::${id}`;
const thKey = (branchId, lang, lvl) => `${branchId}::${normalizeLang(lang)}::${lvl}`;
const cnKey = (from, to) => `${from}=>${to}`;

function makeClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getActiveWorkshop() {
  return state.workshops.find((w) => w.id === state.activeWorkshopId) || state.workshops[0] || null;
}

function getDraftBranch(branchId) {
  return draft?.branches?.[branchId] || null;
}

function isBranchEditable(branch) {
  if (!branch) return false;
  if (roles.isAdmin()) return true;
  return branch.workshopId === state.activeWorkshopId && state.myWorkshopIds.has(state.activeWorkshopId);
}

function syncStructuralAcrossBranchLangs(skill) {
  if (!skill || !draft) return;
  Object.values(draft.skills).forEach((other) => {
    if (other.id === skill.id && other.branchId === skill.branchId) {
      other.level = parseInt(skill.level, 10) || 1;
      other.points = parseInt(skill.points, 10) || 0;
      other.svg = skill.svg || 'folder';
      other.requireProof = !!skill.requireProof;
      other.machineId = skill.machineId || null;
      other.isOfficial = skill.isOfficial !== false;
      other.archivedAt = skill.archivedAt || null;
    }
  });
}

function getEditorBranchTitleForLoc(br) {
  if (!br) return '';
  return getBranchLocalizedTitle(br, veLang) || getBranchLocalizedTitle(br, 'da') || '';
}

function formatEditorMachineLabel(machine, br, loc = null) {
  if (!machine) return '';
  const activeLoc = loc ?? getActiveLocation();
  const branchTitle = getEditorBranchTitleForLoc(br);
  const rank =
    machine.rankLabel ||
    (activeLoc && br ? getMachineRankInBranch(activeLoc, branchTitle, br.id, machine.id) : null);
  return rank ? `(${rank}) ${machine.name}` : machine.name;
}

function getBranchMachinesForEditor(br) {
  const activeLoc = getActiveLocation();
  if (!br) {
    return state.machines.map((m) => ({ ...m, rankLabel: null, displayName: m.name }));
  }

  const branchTitle = getEditorBranchTitleForLoc(br);
  const locMachines = activeLoc ? getLocationBranchMachines(activeLoc, branchTitle, br.id) : { all: [] };
  const rankMap = new Map();
  const orderMap = new Map();
  locMachines.all.forEach((entry, idx) => {
    rankMap.set(entry.machineId, entry.rankLabel || (entry.isPrimary ? 'A' : 'B'));
    orderMap.set(entry.machineId, idx);
  });

  const titles = Object.values(br.translations || {}).map((tr) => getCanonicalCategory(tr.title));
  const canonSet = new Set(titles.filter(Boolean));
  const matched = state.machines.filter(
    (m) =>
      rankMap.has(m.id) ||
      (m.branchId && m.branchId === br.id) ||
      canonSet.has(getCanonicalCategory(m.category))
  );
  const pool = matched.length > 0 ? matched : state.machines;

  return pool
    .map((m) => {
      const rankLabel = rankMap.get(m.id) || null;
      return {
        ...m,
        rankLabel,
        displayName: rankLabel ? `(${rankLabel}) ${m.name}` : m.name
      };
    })
    .sort((a, b) => {
      const oa = orderMap.has(a.id) ? orderMap.get(a.id) : 1000;
      const ob = orderMap.has(b.id) ? orderMap.get(b.id) : 1000;
      if (oa !== ob) return oa - ob;
      return (a.name || '').localeCompare(b.name || '');
    });
}

export function initVisualEditor(cbs) {
  onCatalogChanged = cbs.onCatalogChanged;

  document.getElementById('veLangSelect').addEventListener('change', (e) => {
    veLang = normalizeLang(e.target.value);
    const prevSelectedSkill = selectedKey ? draft?.skills?.[selectedKey] : null;
    selectedKey = prevSelectedSkill && draft?.skills?.[skKey(veLang, prevSelectedSkill.id)]
      ? skKey(veLang, prevSelectedSkill.id)
      : null;
    connectSourceId = null;
    populateBranches();
    syncBranchSettingsBar();
    renderBoard();
    renderInspector();
  });

  document.getElementById('veAddLangBtn')?.addEventListener('click', handleAddLanguageToBranch);

  document.getElementById('veBranchSelect').addEventListener('change', (e) => {
    veBranchId = e.target.value;
    selectedKey = null;
    connectSourceId = null;
    populateEditorLanguages();
    syncBranchSettingsBar();
    renderBoard();
    renderInspector();
    scrollBoardToBottom();
  });

  document.getElementById('veAddBranchBtn').addEventListener('click', addNewBranch);
  document.getElementById('veBranchSettingsBtn')?.addEventListener('click', () => {
    const bar = document.getElementById('veBranchSettingsBar');
    if (!bar) return;
    const nextShow = bar.style.display === 'none' || !bar.style.display;
    bar.style.display = nextShow ? 'flex' : 'none';
    if (nextShow) syncBranchSettingsBar();
  });
  document.getElementById('veCloseBranchSettingsBtn')?.addEventListener('click', () => {
    document.getElementById('veBranchSettingsBar').style.display = 'none';
  });

  document.getElementById('veBranchTitleInput')?.addEventListener('input', (e) => {
    const br = getDraftBranch(veBranchId);
    if (!br || !isBranchEditable(br)) return;
    if (!br.translations[veLang]) br.translations[veLang] = { title: '', description: '' };
    br.translations[veLang].title = e.target.value;
    Object.values(draft.skills).forEach((sk) => {
      if (sk.branchId === veBranchId && normalizeLang(sk.lang) === veLang) {
        sk.cat = e.target.value.trim() || sk.cat;
      }
    });
    populateBranches();
    updateDirtyUI();
  });

  document.getElementById('veBranchDomainSelect')?.addEventListener('change', (e) => {
    const br = getDraftBranch(veBranchId);
    if (!br || !isBranchEditable(br)) return;
    br.domain = e.target.value;
    Object.values(draft.skills).forEach((sk) => {
      if (sk.branchId === veBranchId) sk.domain = br.domain;
    });
    updateDirtyUI();
  });

  document.getElementById('veBranchVisSelect')?.addEventListener('change', (e) => {
    const br = getDraftBranch(veBranchId);
    if (!br || !isBranchEditable(br)) return;
    br.visibility = e.target.value;
    updateDirtyUI();
  });

  document.getElementById('veForkHereBtn')?.addEventListener('click', handleForkCurrentBranch);
  document.getElementById('veCopyMissingBtn')?.addEventListener('click', handleCopyMissingLangSkills);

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

export function openVisualEditor(preselectBranchIdOrCat = '', preselectSkillKey = null) {
  if (!roles.canEditOfficialTree()) {
    alert(t('ve_no_editable_ws'));
    return;
  }
  baseline = buildSnapshot();
  draft = JSON.parse(JSON.stringify(baseline));
  veLang = normalizeLang(state.lang);

  const availBranches = getWorkshopDraftBranches();
  const byId = availBranches.find((b) => b.id === preselectBranchIdOrCat);
  const byTitle = availBranches.find((b) =>
    Object.values(b.translations || {}).some((tr) => tr.title === preselectBranchIdOrCat)
  );
  const expandedFirst = Array.from(state.expandedCategories)[0];
  const byExpanded = expandedFirst
    ? availBranches.find((b) => Object.values(b.translations || {}).some((tr) => tr.title === expandedFirst))
    : null;

  veBranchId = byId?.id || byTitle?.id || byExpanded?.id || availBranches[0]?.id || '';
  selectedKey = preselectSkillKey;
  connectMode = false;
  connectSourceId = null;
  isOpen = true;

  const ws = getActiveWorkshop();
  const wsBadge = document.getElementById('veWorkshopBadge');
  if (wsBadge) wsBadge.textContent = ws ? `🏛️ ${ws.name} (${ws.code})` : '';

  const domSel = document.getElementById('veBranchDomainSelect');
  if (domSel) {
    domSel.innerHTML = DOMAIN_ORDER.map((d) => `<option value="${esc(d)}">${esc(getDomainLabel(d))}</option>`).join('');
  }

  document.getElementById('veConnectModeBtn').classList.remove('active');
  document.getElementById('veConnectBanner').style.display = 'none';
  document.getElementById('veBranchSettingsBar').style.display = 'none';

  populateEditorLanguages();
  populateBranches();
  syncBranchSettingsBar();
  document.getElementById('visualEditorModal').style.display = 'flex';
  renderBoard();
  renderInspector();
  updateDirtyUI();
  scrollBoardToBottom();
}

export function openVisualEditorForSkill(skill) {
  if (!skill) return openVisualEditor();
  openVisualEditor(skill.branchId || skill.cat, skKey(skill.lang || state.lang, skill.id));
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

  const branches = {};
  state.branches.forEach((b) => {
    branches[b.id] = JSON.parse(JSON.stringify(b));
  });

  const guides = {};
  (state.skillGuides || []).forEach((g) => {
    guides[g.id] = { ...g };
  });

  const thresholds = {};
  Object.entries(state.levelThresholds).forEach(([k, val]) => {
    const parts = k.split('::');
    if (parts.length === 3 && parts[0].includes('-')) {
      thresholds[k] = val;
    }
  });

  const connections = [...new Set(state.skillConnections.map((c) => cnKey(c.from_skill_id, c.to_skill_id)))].sort();
  return { skills, branches, guides, thresholds, connections };
}

function normalizeSkill(s) {
  return JSON.stringify([
    s.lang, s.id, s.branchId || '', s.machineId || '', s.domain || '', s.cat, s.catTitle || '#', s.subCat || '',
    parseInt(s.level, 10) || 1, parseInt(s.points, 10) || 0,
    s.svg || 'folder', (s.shortDesc || '').trim(), (s.fullDesc || '').trim(),
    (s.guideUrl || '').trim(), (s.guideText || '').trim(), (s.infoText || '').trim(),
    s.isOfficial !== false, !!s.requireProof, s.archivedAt || ''
  ]);
}

function normalizeGuide(g) {
  return JSON.stringify([
    g.id, g.skillId, normalizeLang(g.lang), (g.title || '').trim(), g.guideType || 'url',
    (g.url || '').trim(), (g.content || '').trim(), g.machineId || '', parseInt(g.sortOrder, 10) || 100
  ]);
}

function computeDiff() {
  const upsertedSkills = [];
  const deletedSkills = [];
  const updatedBranches = [];
  const upsertedGuides = [];
  const deletedGuideIds = [];

  Object.keys(draft.branches).forEach((bid) => {
    if (JSON.stringify(draft.branches[bid]) !== JSON.stringify(baseline.branches[bid])) {
      updatedBranches.push(draft.branches[bid]);
    }
  });

  Object.keys(draft.skills).forEach((k) => {
    if (!baseline.skills[k] || normalizeSkill(draft.skills[k]) !== normalizeSkill(baseline.skills[k])) {
      upsertedSkills.push(draft.skills[k]);
    }
  });
  Object.keys(baseline.skills).forEach((k) => {
    if (!draft.skills[k]) deletedSkills.push({ id: baseline.skills[k].id, lang: baseline.skills[k].lang });
  });

  Object.keys(draft.guides).forEach((gid) => {
    if (!baseline.guides[gid] || normalizeGuide(draft.guides[gid]) !== normalizeGuide(baseline.guides[gid])) {
      upsertedGuides.push(draft.guides[gid]);
    }
  });
  Object.keys(baseline.guides).forEach((gid) => {
    if (!draft.guides[gid]) deletedGuideIds.push(gid);
  });

  const upsertedThresholds = [];
  const thKeys = new Set([...Object.keys(baseline.thresholds), ...Object.keys(draft.thresholds)]);
  thKeys.forEach((k) => {
    const bVal = baseline.thresholds[k];
    const dVal = draft.thresholds[k];
    if (dVal !== undefined && Number(bVal) !== Number(dVal)) {
      const [branchId, lang, lvl] = k.split('::');
      const br = draft.branches[branchId];
      const catTitle = br ? getBranchLocalizedTitle(br, lang) : '';
      upsertedThresholds.push({
        branch_id: branchId,
        lang,
        category: catTitle,
        level: parseInt(lvl, 10),
        threshold: Number(dVal)
      });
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
    updatedBranches.length + upsertedSkills.length + deletedSkills.length +
    upsertedGuides.length + deletedGuideIds.length +
    upsertedThresholds.length + addedConnections.length + deletedConnections.length;

  return {
    updatedBranches,
    upsertedSkills,
    deletedSkills,
    upsertedGuides,
    deletedGuideIds,
    upsertedThresholds,
    addedConnections,
    deletedConnections,
    totalChanges
  };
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

function getWorkshopDraftBranches() {
  const all = Object.values(draft.branches);
  const subIds = new Set(
    state.subscriptions.filter((s) => s.workshopId === state.activeWorkshopId).map((s) => s.branchId)
  );
  const filtered = all.filter((b) => subIds.has(b.id) || b.workshopId === state.activeWorkshopId);
  return (filtered.length > 0 ? filtered : all).sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100));
}

function populateEditorLanguages() {
  const sel = document.getElementById('veLangSelect');
  if (!sel) return;
  const br = getDraftBranch(veBranchId);
  const langSet = new Set([...UI_LOCALE_CODES, ...(state.availableCatalogLangs || []), veLang]);
  if (br) {
    Object.keys(br.translations || {}).forEach((l) => langSet.add(l));
    Object.values(draft.skills).forEach((s) => {
      if (s.branchId === br.id) langSet.add(normalizeLang(s.lang));
    });
  }
  sel.innerHTML = Array.from(langSet)
    .map((code) => {
      const meta = getLanguageMeta(code);
      return `<option value="${meta.code}">${meta.flag} ${meta.name}</option>`;
    })
    .join('');
  sel.value = veLang;
}

function populateBranches() {
  const sel = document.getElementById('veBranchSelect');
  const branches = getWorkshopDraftBranches();
  sel.innerHTML = branches.length
    ? branches
        .map((b) => {
          const title = getBranchLocalizedTitle(b, veLang);
          const ownedTag = b.workshopId === state.activeWorkshopId ? '' : ` [${t('ws_badge_subscribed')}]`;
          return `<option value="${esc(b.id)}">${esc(title)}${esc(ownedTag)}</option>`;
        })
        .join('')
    : `<option value="">${esc(t('ve_no_branches'))}</option>`;
  veBranchId = branches.some((b) => b.id === veBranchId) ? veBranchId : branches[0]?.id || '';
  sel.value = veBranchId;
}

function syncBranchSettingsBar() {
  const br = getDraftBranch(veBranchId);
  const roBanner = document.getElementById('veReadOnlyBanner');
  const addBtn = document.getElementById('veAddBranchBtn');
  const settingsBtn = document.getElementById('veBranchSettingsBtn');
  const connBtn = document.getElementById('veConnectModeBtn');
  const addLangBtn = document.getElementById('veAddLangBtn');

  const canEditWs = roles.canEditActiveWorkshop();
  if (addBtn) addBtn.style.display = canEditWs ? 'inline-flex' : 'none';

  if (!br) {
    if (roBanner) roBanner.style.display = 'none';
    if (settingsBtn) settingsBtn.style.display = 'none';
    if (connBtn) connBtn.style.display = 'none';
    if (addLangBtn) addLangBtn.style.display = 'none';
    return;
  }

  const editable = isBranchEditable(br);
  if (roBanner) {
    roBanner.style.display = editable ? 'none' : 'flex';
    document.getElementById('veReadOnlyText').textContent = tf('ve_readonly_banner', {
      ws: br.workshopName || t('ws_default_name')
    });
  }
  if (settingsBtn) settingsBtn.style.display = editable ? 'inline-flex' : 'none';
  if (connBtn) connBtn.style.display = editable ? 'inline-flex' : 'none';
  if (addLangBtn) addLangBtn.style.display = editable ? 'inline-flex' : 'none';

  const titleLbl = document.getElementById('veBranchTitleLbl');
  const titleIn = document.getElementById('veBranchTitleInput');
  const domSel = document.getElementById('veBranchDomainSelect');
  const visSel = document.getElementById('veBranchVisSelect');

  const meta = getLanguageMeta(veLang);
  if (titleLbl) titleLbl.textContent = tf('ve_branch_title_lbl', { lang: `${meta.flag} ${meta.name}` });
  if (titleIn) {
    titleIn.value = br.translations?.[veLang]?.title || getBranchLocalizedTitle(br, veLang);
    titleIn.disabled = !editable;
  }
  if (domSel) {
    domSel.value = br.domain || '💻 Software';
    domSel.disabled = !editable;
  }
  if (visSel) {
    visSel.value = br.visibility || 'shared';
    visSel.disabled = !editable;
    const officialOpt = visSel.querySelector('option[value="official"]');
    if (officialOpt) officialOpt.disabled = !roles.isAdmin();
  }
}

async function handleAddLanguageToBranch() {
  const br = getDraftBranch(veBranchId);
  if (!br || !isBranchEditable(br)) return;

  const raw = prompt(t('ve_prompt_lang_code'), 'is');
  if (!raw) return;
  const code = normalizeLang(raw);
  if (!/^[a-z]{2,5}(-[a-z0-9]{2,5})?$/.test(code)) {
    alert(t('ve_invalid_lang_code'));
    return;
  }

  if (!state.availableCatalogLangs.includes(code)) {
    state.availableCatalogLangs.push(code);
    populateLanguageSelects();
  }

  if (!br.translations[code]) {
    br.translations[code] = {
      title: getBranchLocalizedTitle(br, veLang),
      description: ''
    };
    updateDirtyUI();
  }

  veLang = code;
  populateEditorLanguages();
  populateBranches();
  syncBranchSettingsBar();
  renderBoard();
  renderInspector();
}

function handleCopyMissingLangSkills() {
  const br = getDraftBranch(veBranchId);
  if (!br || !isBranchEditable(br)) return;

  const allBranchSkills = Object.values(draft.skills).filter((s) => s.branchId === br.id && !s.archivedAt);
  const byId = new Map();
  allBranchSkills.forEach((s) => {
    if (!byId.has(s.id)) byId.set(s.id, []);
    byId.get(s.id).push(s);
  });

  const branchTitle = br.translations?.[veLang]?.title || getBranchLocalizedTitle(br, veLang);
  let copied = 0;

  byId.forEach((variants, skillId) => {
    const existing = variants.find((v) => normalizeLang(v.lang) === veLang);
    if (existing && existing.shortDesc) return;
    const src =
      variants.find((v) => normalizeLang(v.lang) === 'en' && v.shortDesc) ||
      variants.find((v) => normalizeLang(v.lang) === br.defaultLang && v.shortDesc) ||
      variants.find((v) => normalizeLang(v.lang) === 'da' && v.shortDesc) ||
      variants[0];
    if (!src) return;

    draft.skills[skKey(veLang, skillId)] = {
      ...src,
      lang: veLang,
      cat: branchTitle,
      version: 1
    };
    copied++;
  });

  if (copied > 0) {
    updateDirtyUI();
    renderBoard();
    alert(tf('ve_copied_missing_alert', { count: copied }));
  }
}

async function handleForkCurrentBranch() {
  if (!veBranchId || !state.activeWorkshopId) return;
  const btn = document.getElementById('veForkHereBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = t('lib_btn_forking');
  }
  try {
    const newBranchId = await forkBranchToWorkshop(veBranchId, state.activeWorkshopId);
    const [catalog, wsData] = await Promise.all([
      fetchCatalog(),
      fetchWorkshopsAndBranches(state.user?.id || null)
    ]);
    state.allSkills = catalog.skills;
    state.skillGuides = catalog.guides;
    state.machines = catalog.machines;
    state.levelThresholds = catalog.thresholds;
    state.skillConnections = catalog.connections;
    state.workshops = wsData.workshops;
    state.myWorkshopIds = wsData.myWorkshopIds;
    state.branches = wsData.branches;
    state.subscriptions = wsData.subscriptions;

    baseline = buildSnapshot();
    draft = JSON.parse(JSON.stringify(baseline));
    veBranchId = newBranchId;
    selectedKey = null;
    populateEditorLanguages();
    populateBranches();
    syncBranchSettingsBar();
    renderBoard();
    renderInspector();
    updateDirtyUI();
    onCatalogChanged();
  } catch (err) {
    alert(`${t('lib_err_fork')} ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = t('ve_btn_fork_here');
    }
  }
}

async function addNewBranch() {
  if (!roles.canEditActiveWorkshop()) {
    alert(t('ve_no_editable_ws'));
    return;
  }
  const name = prompt(t('ve_prompt_branch'));
  if (!name?.trim()) return;

  const domChoiceRaw = prompt(t('ve_prompt_branch_domain'), '1');
  const domIdx = Math.max(1, Math.min(DOMAIN_ORDER.length, parseInt(domChoiceRaw, 10) || 1)) - 1;
  const chosenDomain = DOMAIN_ORDER[domIdx] || '💻 Software';

  try {
    const created = await createBranchInWorkshop({
      workshopId: state.activeWorkshopId,
      domain: chosenDomain,
      visibility: roles.isAdmin() ? 'official' : 'shared',
      lang: veLang,
      title: name.trim()
    });

    const wsData = await fetchWorkshopsAndBranches(state.user?.id || null);
    state.workshops = wsData.workshops;
    state.myWorkshopIds = wsData.myWorkshopIds;
    state.branches = wsData.branches;
    state.subscriptions = wsData.subscriptions;

    const newBr = state.branches.find((b) => b.id === created.id);
    if (newBr) {
      baseline.branches[newBr.id] = JSON.parse(JSON.stringify(newBr));
      draft.branches[newBr.id] = JSON.parse(JSON.stringify(newBr));
    }

    veBranchId = created.id;
    populateEditorLanguages();
    populateBranches();
    syncBranchSettingsBar();
    addSkillAtLevel(1);
    onCatalogChanged();
  } catch (err) {
    alert(`${t('err_prefix')} ${err.message}`);
  }
}

function toggleConnectMode(force) {
  const br = getDraftBranch(veBranchId);
  if (!isBranchEditable(br)) return;
  connectMode = typeof force === 'boolean' ? force : !connectMode;
  connectSourceId = null;
  document.getElementById('veConnectModeBtn').classList.toggle('active', connectMode);
  document.getElementById('veConnectBanner').style.display = connectMode ? 'flex' : 'none';
  document.getElementById('veConnectBannerText').textContent = t('ve_connect_hint');
  renderBoard();
}

function findDraftSkill(id, lang) {
  return draft.skills[skKey(lang, id)] || Object.values(draft.skills).find((s) => s.id === id && !s.archivedAt) || null;
}

function getDraftGuidesForSkill(skillId, lang) {
  const norm = normalizeLang(lang);
  return Object.values(draft.guides)
    .filter((g) => g.skillId === skillId && normalizeLang(g.lang) === norm)
    .sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100));
}

function getLevelsDesc(branchSkills) {
  const maxLvl = branchSkills.reduce((mx, s) => Math.max(mx, parseInt(s.level, 10) || 1), 1);
  const topLvl = Math.max(BASE_EDITOR_LEVELS, maxLvl);
  const levels = [];
  for (let l = topLvl; l >= 1; l--) levels.push(l);
  return { levels, topLvl };
}

function updateTranslationStatusBar(br, activeBranchSkillsInLang) {
  const bar = document.getElementById('veTranslationBar');
  const textEl = document.getElementById('veLangProgressText');
  const copyBtn = document.getElementById('veCopyMissingBtn');
  if (!bar || !br) {
    if (bar) bar.style.display = 'none';
    return;
  }

  const allUniqueIds = new Set(
    Object.values(draft.skills)
      .filter((s) => s.branchId === br.id && !s.archivedAt)
      .map((s) => s.id)
  );
  const totalUnique = allUniqueIds.size;
  const doneInLang = activeBranchSkillsInLang.filter((s) => (s.shortDesc || '').trim().length > 0).length;
  const missing = Math.max(0, totalUnique - doneInLang);

  const meta = getLanguageMeta(veLang);
  bar.style.display = 'flex';
  textEl.textContent = tf('ve_lang_progress', {
    lang: `${meta.flag} ${meta.name}`,
    done: doneInLang,
    total: totalUnique
  });

  if (copyBtn) {
    if (missing > 0 && isBranchEditable(br)) {
      copyBtn.style.display = 'inline-flex';
      copyBtn.textContent = tf('ve_copy_missing_btn', { count: missing });
    } else {
      copyBtn.style.display = 'none';
    }
  }
}

function renderBoard() {
  const board = document.getElementById('veBoard');
  sortables.forEach((s) => s.destroy());
  sortables = [];
  board.innerHTML = '<svg class="ve-svg-overlay" id="veSvgOverlay"></svg>';

  const br = getDraftBranch(veBranchId);
  if (!br) {
    board.insertAdjacentHTML('beforeend', `<p style="padding:30px; color:var(--text-muted);">${esc(t('ve_select_branch_hint'))}</p>`);
    return;
  }

  const editable = isBranchEditable(br);
  const branchSkills = Object.values(draft.skills).filter(
    (s) => s.branchId === br.id && normalizeLang(s.lang) === veLang && !s.archivedAt
  );
  updateTranslationStatusBar(br, branchSkills);

  const branchTitle = getBranchLocalizedTitle(br, veLang);
  const branchIds = new Set(branchSkills.map((s) => s.id));
  const { levels, topLvl } = getLevelsDesc(branchSkills);

  levels.forEach((lvl) => {
    const lvlSkills = branchSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
    const totalPts = lvlSkills.reduce((sum, s) => sum + (parseInt(s.points, 10) || 0), 0);
    const curTh = getThreshold(veLang, branchTitle, lvl, draft.thresholds, br.id);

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
              <input type="number" min="0" step="5" class="ve-threshold-input" value="${curTh}" ${editable ? '' : 'disabled'}><span>pt</span>
            </div>
          </div>
          ${totalPts > 0 && curTh > totalPts ? `<div class="ve-threshold-warn">${esc(tf('ve_threshold_warn', { max: totalPts }))}</div>` : ''}
        ` : `<div class="ve-threshold-row" style="justify-content:center; color:var(--text-muted);">${esc(t('ve_top_level'))}</div>`}
      </div>
      ${editable ? `<button type="button" class="btn btn-sm btn-secondary" style="width:100%;">${esc(tf('ve_new_in_level', { lvl }))}</button>` : ''}
    `;

    meta.querySelector('.ve-threshold-input')?.addEventListener('change', (e) => {
      if (!editable) return;
      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
      const langsInBr = new Set([...Object.keys(br.translations || {}), veLang]);
      langsInBr.forEach((l) => {
        draft.thresholds[thKey(br.id, l, lvl)] = val;
      });
      updateDirtyUI();
      renderBoard();
    });
    meta.querySelector('button')?.addEventListener('click', () => addSkillAtLevel(lvl));

    const cardsWrap = document.createElement('div');
    cardsWrap.className = 've-row-cards';
    cardsWrap.dataset.level = lvl;

    lvlSkills.forEach((s) => {
      const k = skKey(s.lang, s.id);
      const crossOut = draft.connections
        .map((c) => c.split('=>'))
        .filter(([from, to]) => from === s.id && !branchIds.has(to));
      const skillGuides = getDraftGuidesForSkill(s.id, s.lang);
      const hasGuides = skillGuides.length > 0 || !!s.guideUrl || !!s.guideText;
      const mach = s.machineId ? getMachineById(s.machineId) : null;

      const card = document.createElement('div');
      card.className = `ve-card ${selectedKey === k ? 'selected' : ''} ${connectSourceId === s.id ? 'connect-source' : ''}`;
      card.dataset.skillKey = k;
      card.dataset.skillId = s.id;
      card.dataset.level = lvl;
      if (!editable) card.style.cursor = 'pointer';

      const dotTitle = s.requireProof ? t('ve_requires_photo_title') : t('ve_has_guide_title');
      const guideBadgeText = skillGuides.length > 0 ? `📘${skillGuides.length}` : (hasGuides ? '📘' : '');
      card.innerHTML = `
        <span class="ve-card-pts">${s.points} pt</span>
        ${hasGuides || s.requireProof ? `<span class="ve-card-guide-dot" title="${esc(dotTitle)}">${guideBadgeText}${s.requireProof ? '📷' : ''}</span>` : ''}
        <i data-lucide="${esc(s.svg)}" style="width:20px; height:20px; color:var(--accent-primary);"></i>
        <div class="ve-card-title">${esc(s.shortDesc)}${!s.isOfficial ? ' ★' : ''}</div>
        <div class="ve-card-id">${esc(s.id)}</div>
        ${mach ? `<div class="ve-card-machine-pill">⚙️ ${esc(formatEditorMachineLabel(mach, br))}</div>` : ''}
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

    if (window.Sortable && editable) {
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
              syncStructuralAcrossBranchLangs(draft.skills[movedKey]);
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
  const br = getDraftBranch(veBranchId);
  const editable = isBranchEditable(br);

  if (connectMode && editable) {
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

  const br = getDraftBranch(veBranchId);
  const editable = isBranchEditable(br);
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

    if (editable) {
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
      svg.appendChild(hit);
    }

    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('d', d);
    line.setAttribute('class', 've-red-line');
    line.setAttribute('marker-end', 'url(#veRedArrow)');
    svg.appendChild(line);
  });
}

function addSkillAtLevel(level) {
  const br = getDraftBranch(veBranchId);
  if (!br || !isBranchEditable(br)) return;

  const ws = getActiveWorkshop();
  const wsCode = (ws?.code || 'MST').toUpperCase();
  const branchTitle = getBranchLocalizedTitle(br, veLang);
  const brPrefix = branchTitle.slice(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, 'X') || 'SKL';
  const defaultId = `${wsCode}_${brPrefix}_${Date.now().toString().slice(-4)}`;

  const rawId = prompt(tf('ve_prompt_id', { branch: branchTitle, lvl: level }), defaultId);
  if (!rawId?.trim()) return;
  const cleanId = rawId.trim().toUpperCase().replace(/\s+/g, '_');
  const k = skKey(veLang, cleanId);
  if (draft.skills[k]) return alert(t('ve_id_exists'));

  const title = prompt(t('ve_prompt_title'), t('ve_default_title')) || cleanId;
  const sample = Object.values(draft.skills).find((s) => s.branchId === br.id && !s.archivedAt);

  const baseSkill = {
    lang: veLang,
    branchId: br.id,
    machineId: null,
    domain: br.domain || '💻 Software',
    id: cleanId,
    cat: branchTitle,
    catTitle: '#',
    subCat: sample?.subCat || '',
    level,
    points: DEFAULT_POINTS,
    svg: sample?.svg || 'star',
    shortDesc: title.trim(),
    fullDesc: '',
    guideUrl: '',
    guideText: '',
    infoText: '',
    isOfficial: true,
    requireProof: false,
    archivedAt: null,
    createdBy: state.user?.id || null,
    visibility: 'public',
    version: 1
  };
  draft.skills[k] = baseSkill;

  const langsInBr = new Set([...Object.keys(br.translations || {}), 'da', 'en']);
  langsInBr.forEach((l) => {
    const lk = skKey(l, cleanId);
    if (!draft.skills[lk]) {
      draft.skills[lk] = {
        ...baseSkill,
        lang: l,
        cat: getBranchLocalizedTitle(br, l)
      };
    }
  });

  selectedKey = k;
  updateDirtyUI();
  renderBoard();
  renderInspector();
}

function renderGuidesBuilderInInspector(container, skill, br, editable) {
  const guides = getDraftGuidesForSkill(skill.id, skill.lang);
  const branchMachines = getBranchMachinesForEditor(br);
  const disAttr = editable ? '' : 'disabled';

  container.innerHTML = '';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;';
  head.innerHTML = `<strong style="color:var(--accent-primary); font-size:0.84rem;">${esc(t('ve_guides_heading'))} (${guides.length})</strong>`;
  if (editable) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm btn-secondary';
    addBtn.textContent = t('ve_btn_add_guide');
    addBtn.addEventListener('click', () => {
      const nextOrder = guides.length > 0 ? Math.max(...guides.map((x) => x.sortOrder || 100)) + 10 : 10;
      const newGuide = {
        id: makeClientUuid(),
        skillId: skill.id,
        lang: normalizeLang(skill.lang),
        title: '',
        guideType: 'video',
        url: '',
        content: '',
        machineId: skill.machineId || null,
        sortOrder: nextOrder,
        isActive: true
      };
      draft.guides[newGuide.id] = newGuide;
      updateDirtyUI();
      renderBoard();
      renderGuidesBuilderInInspector(container, skill, br, editable);
    });
    head.appendChild(addBtn);
  }
  container.appendChild(head);

  if (guides.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:0.78rem; color:var(--text-muted); font-style:italic; padding:6px 0;';
    empty.textContent = t('ve_guide_empty');
    container.appendChild(empty);
    return;
  }

  guides.forEach((g, idx) => {
    const box = document.createElement('div');
    box.className = 've-guide-item-box';

    const machOptions = `<option value="">${esc(t('guide_all_machines'))}</option>` +
      branchMachines
        .map((m) => `<option value="${esc(m.id)}" ${g.machineId === m.id ? 'selected' : ''}>⚙️ ${esc(m.displayName)}</option>`)
        .join('');

    const ytInfo = parseYouTubeMedia(g.url);
    const startVal = ytInfo?.start !== null && ytInfo?.start > 0 ? formatSecondsToTime(ytInfo.start) : '';
    const endVal = ytInfo?.end !== null && ytInfo?.end > 0 ? formatSecondsToTime(ytInfo.end) : '';
    const showClipRow = g.guideType === 'video' || !!ytInfo;

    box.innerHTML = `
      <div class="ve-guide-item-head">
        <span style="font-weight:800; font-size:0.76rem; color:var(--accent-primary);">#${idx + 1}</span>
        ${editable ? `
          <div style="display:flex; gap:4px;">
            <button type="button" class="btn btn-sm btn-secondary ve-g-up" ${idx === 0 ? 'disabled' : ''} style="min-height:26px; padding:2px 6px;">▲</button>
            <button type="button" class="btn btn-sm btn-secondary ve-g-down" ${idx === guides.length - 1 ? 'disabled' : ''} style="min-height:26px; padding:2px 6px;">▼</button>
            <button type="button" class="btn btn-sm btn-danger ve-g-del" style="min-height:26px; padding:2px 6px;">✕</button>
          </div>
        ` : ''}
      </div>
      <input type="text" class="ve-g-title" value="${esc(g.title)}" placeholder="${esc(t('ve_guide_title_ph'))}" ${disAttr}>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
        <select class="ve-g-type" ${disAttr}>
          <option value="video" ${g.guideType === 'video' ? 'selected' : ''}>${esc(t('guide_type_video'))}</option>
          <option value="url" ${g.guideType === 'url' ? 'selected' : ''}>${esc(t('guide_type_url'))}</option>
          <option value="image_raster" ${g.guideType === 'image_raster' ? 'selected' : ''}>${esc(t('guide_type_image_raster'))}</option>
          <option value="image_vector" ${g.guideType === 'image_vector' ? 'selected' : ''}>${esc(t('guide_type_image_vector'))}</option>
          <option value="text" ${g.guideType === 'text' ? 'selected' : ''}>${esc(t('guide_type_text'))}</option>
        </select>
        <select class="ve-g-machine" ${disAttr}>${machOptions}</select>
      </div>
      <input type="text" class="ve-g-url" value="${esc(g.url)}" placeholder="${esc(t('ve_guide_url_ph'))}" ${disAttr}>
      ${showClipRow ? `
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
          <div>
            <label style="font-size:0.7rem; color:var(--text-muted); display:block; margin-bottom:2px;">${esc(t('ve_guide_start_lbl'))}</label>
            <input type="text" class="ve-g-start" value="${esc(startVal)}" placeholder="${esc(t('ve_guide_start_ph'))}" ${disAttr}>
          </div>
          <div>
            <label style="font-size:0.7rem; color:var(--text-muted); display:block; margin-bottom:2px;">${esc(t('ve_guide_end_lbl'))}</label>
            <input type="text" class="ve-g-end" value="${esc(endVal)}" placeholder="${esc(t('ve_guide_end_ph'))}" ${disAttr}>
          </div>
        </div>
      ` : ''}
      ${editable ? `
        <div style="display:flex; gap:6px; align-items:center;">
          <label class="btn btn-sm btn-secondary" style="cursor:pointer; min-height:30px; padding:3px 8px; font-size:0.74rem;">
            <span>${esc(t('ve_guide_upload_media'))}</span>
            <input type="file" class="ve-g-file sr-only" accept="image/*,.svg">
          </label>
          <span class="ve-g-upload-status" style="font-size:0.74rem; color:var(--text-muted);"></span>
        </div>
      ` : ''}
      <textarea class="ve-g-content" rows="2" placeholder="${esc(t('ve_guide_content_ph'))}" ${disAttr}>${esc(g.content)}</textarea>
    `;

    if (editable) {
      box.querySelector('.ve-g-title').addEventListener('input', (e) => {
        g.title = e.target.value;
        updateDirtyUI();
      });
      box.querySelector('.ve-g-type').addEventListener('change', (e) => {
        g.guideType = e.target.value;
        updateDirtyUI();
        renderGuidesBuilderInInspector(container, skill, br, editable);
      });
      box.querySelector('.ve-g-machine').addEventListener('change', (e) => {
        g.machineId = e.target.value || null;
        updateDirtyUI();
      });

      const urlInput = box.querySelector('.ve-g-url');
      const normalizePastedGuideUrl = () => {
        const raw = urlInput.value;
        const cleaned = extractUrlFromInput(raw);
        const yt = parseYouTubeMedia(cleaned);
        let changedStructure = false;

        if (yt) {
          g.url = yt.canonicalUrl;
          if (g.guideType === 'url') {
            g.guideType = 'video';
            changedStructure = true;
          }
          if (raw !== g.url) changedStructure = true;
        } else if (cleaned !== raw) {
          g.url = cleaned;
          if (/<iframe\b/i.test(raw) && g.guideType === 'url') {
            g.guideType = 'video';
          }
          changedStructure = true;
        } else {
          g.url = raw;
        }

        updateDirtyUI();
        if (changedStructure) {
          renderGuidesBuilderInInspector(container, skill, br, editable);
        }
      };

      urlInput.addEventListener('input', (e) => {
        if (/<iframe\b/i.test(e.target.value)) {
          normalizePastedGuideUrl();
        } else {
          g.url = e.target.value;
          updateDirtyUI();
        }
      });
      urlInput.addEventListener('change', normalizePastedGuideUrl);

      const startInput = box.querySelector('.ve-g-start');
      const endInput = box.querySelector('.ve-g-end');
      const syncClipRangeToUrl = () => {
        if (!parseYouTubeMedia(g.url)) return;
        g.url = setYouTubeClipRange(g.url, startInput?.value || '', endInput?.value || '');
        urlInput.value = g.url;
        updateDirtyUI();
      };
      startInput?.addEventListener('change', syncClipRangeToUrl);
      endInput?.addEventListener('change', syncClipRangeToUrl);
      box.querySelector('.ve-g-content').addEventListener('input', (e) => {
        g.content = e.target.value;
        updateDirtyUI();
      });
      box.querySelector('.ve-g-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const st = box.querySelector('.ve-g-upload-status');
        st.textContent = t('ve_guide_uploading');
        try {
          const uploaded = await uploadGuideMedia(skill.id, file);
          g.url = uploaded.url;
          g.guideType = uploaded.guideType;
          if (!g.title) g.title = file.name.replace(/\.[^.]+$/, '');
          updateDirtyUI();
          renderGuidesBuilderInInspector(container, skill, br, editable);
        } catch (err) {
          st.textContent = `${t('err_prefix')} ${err.message}`;
        } finally {
          e.target.value = '';
        }
      });

      box.querySelector('.ve-g-up')?.addEventListener('click', () => {
        if (idx === 0) return;
        const prev = guides[idx - 1];
        const tmp = prev.sortOrder;
        prev.sortOrder = g.sortOrder;
        g.sortOrder = tmp === prev.sortOrder ? tmp - 1 : tmp;
        updateDirtyUI();
        renderGuidesBuilderInInspector(container, skill, br, editable);
      });
      box.querySelector('.ve-g-down')?.addEventListener('click', () => {
        if (idx >= guides.length - 1) return;
        const next = guides[idx + 1];
        const tmp = next.sortOrder;
        next.sortOrder = g.sortOrder;
        g.sortOrder = tmp === next.sortOrder ? tmp + 1 : tmp;
        updateDirtyUI();
        renderGuidesBuilderInInspector(container, skill, br, editable);
      });
      box.querySelector('.ve-g-del')?.addEventListener('click', () => {
        delete draft.guides[g.id];
        updateDirtyUI();
        renderBoard();
        renderGuidesBuilderInInspector(container, skill, br, editable);
      });
    }

    container.appendChild(box);
  });
}

function renderInspector() {
  const panel = document.getElementById('veInspector');
  if (!selectedKey || !draft.skills[selectedKey]) {
    panel.innerHTML = `<div style="color:var(--text-muted); font-size:0.86rem; text-align:center; margin-top:24px;">${esc(t('ve_inspector_empty'))}</div>`;
    return;
  }

  const s = draft.skills[selectedKey];
  const br = getDraftBranch(veBranchId);
  const editable = isBranchEditable(br);
  const disAttr = editable ? '' : 'disabled';

  const allBranches = getWorkshopDraftBranches();
  const branchMachines = getBranchMachinesForEditor(br);
  const { topLvl } = getLevelsDesc(
    Object.values(draft.skills).filter((x) => x.branchId === veBranchId && normalizeLang(x.lang) === veLang && !x.archivedAt)
  );
  const outgoing = draft.connections.map((c) => c.split('=>')).filter(([f]) => f === s.id);
  const lvlPref = t('lvl_prefix');

  panel.innerHTML = `
    <h3><span>${esc(t('ve_edit_heading'))}</span><span style="font-size:0.75rem; color:var(--text-muted);">${esc(s.id)}</span></h3>
    <div class="ve-field"><label>${esc(t('ve_lbl_title'))}</label><input type="text" id="veInTitle" value="${esc(s.shortDesc)}" ${disAttr}></div>
    <div style="display:flex; gap:8px;">
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_level'))}</label>
        <select id="veInLevel" ${disAttr}>${Array.from({ length: topLvl }, (_, i) => i + 1).map((l) => `<option value="${l}" ${s.level === l ? 'selected' : ''}>${esc(t('level'))} ${l}</option>`).join('')}</select>
      </div>
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_points'))}</label><input type="number" id="veInPoints" min="0" step="5" value="${s.points}" ${disAttr}></div>
    </div>
    <div class="ve-field">
      <label>${esc(t('ve_lbl_machine'))}</label>
      <select id="veInMachine" ${disAttr}>
        <option value="">${esc(t('guide_all_machines'))}</option>
        ${branchMachines.map((m) => `<option value="${esc(m.id)}" ${s.machineId === m.id ? 'selected' : ''}>⚙️ ${esc(m.displayName)}</option>`).join('')}
      </select>
    </div>
    <div class="ve-field"><label>${esc(t('ve_lbl_desc'))}</label><textarea id="veInFull" ${disAttr}>${esc(s.fullDesc)}</textarea></div>
    <div id="veGuidesBuilderWrap" style="background:var(--card-bg); border:1px solid var(--inactive-border); border-radius:8px; padding:10px;"></div>
    <div class="ve-field"><label>${esc(t('ve_lbl_info'))}</label><textarea id="veInInfo" ${disAttr}>${esc(s.infoText)}</textarea></div>
    <div style="display:flex; gap:8px;">
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_icon'))}</label><input type="text" id="veInSvg" value="${esc(s.svg)}" ${disAttr}></div>
      <div class="ve-field" style="flex:1;"><label>${esc(t('ve_lbl_badge'))}</label><input type="text" id="veInCatTitle" value="${esc(s.catTitle)}" ${disAttr}></div>
    </div>
    <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; font-weight:700; cursor:pointer; background:var(--card-bg); padding:8px 10px; border-radius:6px; border:1px solid var(--inactive-border);">
      <input type="checkbox" id="veInRequireProof" style="width:auto;" ${s.requireProof ? 'checked' : ''} ${disAttr}>
      <span>${esc(t('ve_lbl_req_proof'))}</span>
    </label>
    ${editable ? `
      <hr style="border:none; border-top:1px solid var(--inactive-border); width:100%;">
      <div>
        <strong style="color:var(--exception-red); font-size:0.86rem;">${esc(t('ve_red_conns'))}</strong>
        <div id="veOutgoingList" style="margin:8px 0;"></div>
        <div style="display:flex; flex-direction:column; gap:6px; background:var(--card-bg); padding:8px; border-radius:6px;">
          <select id="veTargetBranchSel">${allBranches.map((b) => `<option value="${esc(b.id)}" ${b.id === veBranchId ? 'selected' : ''}>${esc(getBranchLocalizedTitle(b, veLang))}</option>`).join('')}</select>
          <select id="veTargetSkillSel"></select>
          <button type="button" class="btn btn-sm btn-red-outline" id="veAddConnBtn">${esc(t('ve_add_conn'))}</button>
        </div>
      </div>
      <button type="button" class="btn btn-danger" id="veDeleteSkillBtn" style="width:100%; margin-top:6px;">${esc(t('ve_delete_skill'))}</button>
    ` : ''}
  `;

  renderGuidesBuilderInInspector(document.getElementById('veGuidesBuilderWrap'), s, br, editable);

  if (!editable) return;

  const bind = (id, field, parse = (v) => v, rerenderBoard = false, syncAll = false) => {
    document.getElementById(id).addEventListener('input', (e) => {
      s[field] = parse(e.target.value);
      if (syncAll) syncStructuralAcrossBranchLangs(s);
      updateDirtyUI();
      if (rerenderBoard) renderBoard();
    });
  };
  bind('veInTitle', 'shortDesc', (v) => v, true, false);
  bind('veInLevel', 'level', (v) => parseInt(v, 10) || 1, true, true);
  bind('veInPoints', 'points', (v) => parseInt(v, 10) || 0, true, true);
  bind('veInFull', 'fullDesc');
  bind('veInInfo', 'infoText');
  bind('veInSvg', 'svg', (v) => v, true, true);
  bind('veInCatTitle', 'catTitle');
  document.getElementById('veInMachine').addEventListener('change', (e) => {
    s.machineId = e.target.value || null;
    syncStructuralAcrossBranchLangs(s);
    updateDirtyUI();
    renderBoard();
  });
  document.getElementById('veInRequireProof').addEventListener('change', (e) => {
    s.requireProof = !!e.target.checked;
    syncStructuralAcrossBranchLangs(s);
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
    const tbId = document.getElementById('veTargetBranchSel').value;
    const cands = Object.values(draft.skills)
      .filter((x) => x.branchId === tbId && normalizeLang(x.lang) === veLang && x.id !== s.id && !x.archivedAt)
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
    const nowIso = new Date().toISOString();
    Object.keys(draft.skills).forEach((k) => {
      const item = draft.skills[k];
      if (item.id === s.id && item.branchId === s.branchId) {
        if (baseline.skills[k]) {
          item.archivedAt = nowIso;
        } else {
          delete draft.skills[k];
        }
      }
    });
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
    for (const br of diff.updatedBranches) {
      await updateBranchMetadata(br.id, {
        domain: br.domain,
        visibility: br.visibility,
        translations: br.translations
      });
    }

    if (diff.upsertedSkills.length) {
      const payload = diff.upsertedSkills.map((s) => {
        const br = draft.branches[s.branchId];
        return {
          id: s.id,
          lang: normalizeLang(s.lang),
          branch_id: s.branchId || null,
          machine_id: s.machineId || null,
          domain: br?.domain || s.domain || DOMAIN_MAP[s.cat] || '💻 Software',
          category: (br ? getBranchLocalizedTitle(br, s.lang) : s.cat) || s.cat,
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
          archived_at: s.archivedAt || null,
          version: (parseInt(s.version, 10) || 1) + (baseline.skills[skKey(s.lang, s.id)] ? 1 : 0),
          updated_at: new Date().toISOString()
        };
      });
      const { error } = await supabaseClient.from('skills').upsert(payload, { onConflict: 'id, lang' });
      if (error) throw error;
    }

    for (const del of diff.deletedSkills) {
      const { error } = await supabaseClient.from('skills').delete().match({ id: del.id, lang: del.lang });
      if (error) throw error;
    }

    if (diff.upsertedGuides.length) {
      const gPayload = diff.upsertedGuides.map((g) => ({
        id: g.id,
        skill_id: g.skillId,
        lang: normalizeLang(g.lang),
        title: (g.title || '').trim(),
        guide_type: g.guideType || 'url',
        url: (parseYouTubeMedia(g.url)?.canonicalUrl || extractUrlFromInput(g.url) || '').trim(),
        content: (g.content || '').trim(),
        machine_id: g.machineId || null,
        sort_order: parseInt(g.sortOrder, 10) || 100,
        is_active: true,
        updated_at: new Date().toISOString()
      }));
      const { error } = await supabaseClient.from('skill_guides').upsert(gPayload, { onConflict: 'id' });
      if (error) throw error;
    }

    if (diff.deletedGuideIds.length) {
      const { error } = await supabaseClient.from('skill_guides').delete().in('id', diff.deletedGuideIds);
      if (error) throw error;
    }

    if (diff.upsertedThresholds.length) {
      const { error } = await supabaseClient
        .from('skill_level_thresholds')
        .upsert(diff.upsertedThresholds, { onConflict: 'branch_id, lang, level' });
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

    const [catalog, wsData] = await Promise.all([
      fetchCatalog(),
      fetchWorkshopsAndBranches(state.user?.id || null)
    ]);
    state.allSkills = catalog.skills;
    state.skillGuides = catalog.guides;
    state.machines = catalog.machines;
    state.levelThresholds = catalog.thresholds;
    state.skillConnections = catalog.connections;
    state.availableCatalogLangs = catalog.availableCatalogLangs;
    state.workshops = wsData.workshops;
    state.myWorkshopIds = wsData.myWorkshopIds;
    state.branches = wsData.branches;
    state.subscriptions = wsData.subscriptions;
    populateLanguageSelects();

    baseline = buildSnapshot();
    draft = JSON.parse(JSON.stringify(baseline));
    updateDirtyUI();
    populateEditorLanguages();
    populateBranches();
    syncBranchSettingsBar();
    renderBoard();
    renderInspector();
    await onCatalogChanged();
    alert(tf('ve_saved_alert', { count: diff.totalChanges }));
  } catch (err) {
    alert(`${t('ve_save_err')} ${err.message}`);
    updateDirtyUI();
  }
}
