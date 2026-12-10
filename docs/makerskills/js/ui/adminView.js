import { DEFAULT_POINTS, DOMAIN_MAP } from '../config.js';
import { state, roles } from '../state.js';
import { t } from '../i18n.js';
import {
  compressImageToBlob,
  downloadCSV,
  esc,
  generate5LetterCode,
  parseCSV,
  refreshIcons,
  sanitizeIcon,
  sortCategoriesConsistently
} from '../utils.js';
import {
  adminListStaffUsers,
  adminSearchUsersByEmail,
  adminUpdateUserRoleAndProfile,
  deleteLocationProfile,
  deleteSkill,
  fetchCatalog,
  fetchClassOverviewData,
  fetchEnrolledClasses,
  fetchFeedbackSummary,
  fetchLocations,
  fetchMentorshipHistory,
  promoteSkillToOfficial,
  removeStudentFromClass,
  saveLocationBranchItem,
  saveLocationProfile,
  supabaseClient,
  teacherSetStudentSkill,
  uploadLocationImage
} from '../api.js';
import {
  calculateGlobalTitle,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending
} from '../engine/progression.js';
import { renderClassMolecularIntoContainer, renderMolecularIntoContainer } from './molecularView.js';
import { renderClassHexViewIntoContainer, renderHexViewIntoContainer } from './hexView.js';

let cbs = {};
let activeClassOverview = null; // { cls, skills, stats, expandedDomains, expandedCategories, tab, range, specificDate, branchFilter, studentFilter }
let studentOverlayTab = 'tree'; // 'tree' | 'history'
let studentHistoryRange = 'all'; // 'today' | '7d' | '30d' | 'all'

// === DATO-HJÆLPERE (LOKAL DANSK TIDSZONE) ===
function toLocalDateKey(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return null;
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodayDateKey() {
  return toLocalDateKey(new Date());
}

function getOffsetDateKey(daysBack) {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  return toLocalDateKey(d);
}

function formatDateHeading(dateKey) {
  if (!dateKey || dateKey === 'UNKNOWN') return 'Tidligere (uden tidsstempel)';
  const todayKey = getTodayDateKey();
  const yesterdayKey = getOffsetDateKey(1);

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const formatted = dateObj.toLocaleDateString('da-DK', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
  const cap = formatted.charAt(0).toUpperCase() + formatted.slice(1);

  if (dateKey === todayKey) return `I dag – ${cap}`;
  if (dateKey === yesterdayKey) return `I går – ${cap}`;
  return cap;
}

function formatClockTime(isoString) {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
}

function getSkillMetaMap(skillsList) {
  const map = new Map();
  skillsList.forEach((s) => map.set(s.id, s));
  return map;
}

function buildAchievedHistoryEntries(students, allowedSkills) {
  const skillMap = getSkillMetaMap(allowedSkills);
  const fallbackMap = getSkillMetaMap(state.allSkills);
  const entries = [];

  students.forEach((stu) => {
    const prog = stu.progress || {};
    const compMap = stu.completedAt || {};
    const verMap = stu.verifiedBy || {};

    Object.keys(prog).forEach((skillId) => {
      if (!isSkillAchieved(prog, skillId)) return;
      const skill = skillMap.get(skillId);
      if (!skill) return; // Kun udfordringer der hører til holdets aktive grene

      const rawTs = compMap[skillId] || null;
      const dateObj = rawTs ? new Date(rawTs) : null;
      const validDate = dateObj && !Number.isNaN(dateObj.getTime()) ? dateObj : null;
      const dateKey = validDate ? toLocalDateKey(validDate) : 'UNKNOWN';

      entries.push({
        studentId: stu.id,
        studentName: stu.name,
        skillId: skill.id,
        skillTitle: skill.shortDesc || fallbackMap.get(skillId)?.shortDesc || skillId,
        category: skill.cat,
        level: skill.level,
        points: skill.points ?? DEFAULT_POINTS,
        verified: !!verMap[skillId],
        completedAt: rawTs,
        timestampMs: validDate ? validDate.getTime() : 0,
        dateKey
      });
    });
  });

  entries.sort((a, b) => b.timestampMs - a.timestampMs || a.studentName.localeCompare(b.studentName, 'da'));
  return entries;
}

function filterHistoryEntries(entries, { range = 'all', specificDate = '', branch = '', studentId = '' }) {
  const todayKey = getTodayDateKey();
  const min7Key = getOffsetDateKey(6);
  const min30Key = getOffsetDateKey(29);

  return entries.filter((e) => {
    if (branch && e.category !== branch) return false;
    if (studentId && e.studentId !== studentId) return false;

    if (specificDate) {
      return e.dateKey === specificDate;
    }
    if (range === 'today') {
      return e.dateKey === todayKey;
    }
    if (range === '7d') {
      return e.dateKey !== 'UNKNOWN' && e.dateKey >= min7Key;
    }
    if (range === '30d') {
      return e.dateKey !== 'UNKNOWN' && e.dateKey >= min30Key;
    }
    return true;
  });
}

function countTodayForStudent(stu, allowedSkills) {
  const todayKey = getTodayDateKey();
  const entries = buildAchievedHistoryEntries([stu], allowedSkills);
  return entries.filter((e) => e.dateKey === todayKey).length;
}

function renderGroupedHistoryMarkup(entries, { showStudentName = true }) {
  if (entries.length === 0) {
    return `<div class="history-empty">${esc(t('history_empty'))}</div>`;
  }

  const byDate = new Map();
  entries.forEach((e) => {
    if (!byDate.has(e.dateKey)) byDate.set(e.dateKey, []);
    byDate.get(e.dateKey).push(e);
  });

  let html = '';
  byDate.forEach((dayItems, dateKey) => {
    const dayPoints = dayItems.reduce((sum, x) => sum + x.points, 0);
    html += `
      <section class="history-day-group">
        <div class="history-day-header">
          <span>📅 ${esc(formatDateHeading(dateKey))}</span>
          <span>${dayItems.length} opnåede • ${dayPoints} pt</span>
        </div>
        <div class="history-day-list">
          ${dayItems
            .map(
              (item) => `
              <div class="history-entry-row">
                <div class="history-entry-main">
                  <span class="history-entry-time">${esc(formatClockTime(item.completedAt))}</span>
                  <div>
                    <div>
                      ${showStudentName ? `<strong>${esc(item.studentName)}</strong> — ` : ''}
                      <strong>${esc(item.skillTitle)}</strong>
                      ${item.verified ? `<span style="margin-left:6px; font-size:0.74rem; color:var(--active-achieved); font-weight:700;">${esc(t('verified_badge'))}</span>` : ''}
                    </div>
                    <div class="history-entry-meta">${esc(item.category)} • ${esc(t('level'))} ${item.level}</div>
                  </div>
                </div>
                <strong style="color:var(--active-achieved); white-space:nowrap;">+${item.points} pt</strong>
              </div>
            `
            )
            .join('')}
        </div>
      </section>
    `;
  });

  return html;
}

export function initAdminView(callbacks) {
  cbs = callbacks;

  document.getElementById('btnCloseAdmin').addEventListener('click', closeAdminModal);
  document.getElementById('btnCreateClass').addEventListener('click', handleCreateClass);
  document.getElementById('btnCloseProgressView').addEventListener('click', () => {
    document.getElementById('adminStudentProgressView').style.display = 'none';
  });
  document.getElementById('btnCloseClassCats').addEventListener('click', () => {
    document.getElementById('adminClassCategoriesView').style.display = 'none';
    state.editingClassId = null;
  });
  document.getElementById('btnSelectAllClassCats').addEventListener('click', () => toggleAllClassCats(true));
  document.getElementById('btnDeselectAllClassCats').addEventListener('click', () => toggleAllClassCats(false));
  document.getElementById('btnSaveClassCats').addEventListener('click', saveClassCategories);

  document.getElementById('btnOpenVisualEditorFromAdmin').addEventListener('click', () => {
    closeAdminModal();
    cbs.onOpenEditor();
  });
  document.getElementById('btnUploadCsv').addEventListener('click', handleCsvUpload);
  document.getElementById('btnExportCsv').addEventListener('click', handleExportSkillsCsv);
  document.getElementById('btnExportFeedbackCsv').addEventListener('click', handleExportFeedbackCsv);

  document.getElementById('btnShowAllGlobal').addEventListener('click', () => setAllGlobalCats(true));
  document.getElementById('btnHideAllGlobal').addEventListener('click', () => setAllGlobalCats(false));
  document.getElementById('btnReloadSupabase').addEventListener('click', async () => {
    localStorage.removeItem('ms_allSkills');
    await cbs.onReloadAll();
    alert('Friske data hentet fra Supabase.');
  });
  document.getElementById('btnClearCache').addEventListener('click', () => {
    if (confirm('Ryd lokal browser-cache?')) {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('ms_'))
        .forEach((k) => localStorage.removeItem(k));
      location.reload();
    }
  });

  document.getElementById('btnCloseStudentTree').addEventListener('click', closeStudentTreeModal);
  document.getElementById('btnApproveAllPending').addEventListener('click', approveAllPendingForInspected);
  document.getElementById('btnStudentViewTree').addEventListener('click', () => {
    studentOverlayTab = 'tree';
    renderStudentTreeOverlay();
  });
  document.getElementById('btnStudentViewHistory').addEventListener('click', () => {
    studentOverlayTab = 'history';
    renderStudentTreeOverlay();
  });
  document.getElementById('btnStudentViewMentors')?.addEventListener('click', () => {
    studentOverlayTab = 'mentors';
    renderStudentTreeOverlay();
  });

  document.getElementById('btnCloseClassOverview').addEventListener('click', closeClassOverviewModal);
  document.getElementById('btnClassViewTree').addEventListener('click', () => {
    if (!activeClassOverview) return;
    activeClassOverview.tab = 'tree';
    renderClassOverviewContent();
  });
  document.getElementById('btnClassViewHistory').addEventListener('click', () => {
    if (!activeClassOverview) return;
    activeClassOverview.tab = 'history';
    renderClassOverviewContent();
  });

  document.getElementById('btnCloseClassSkillMissing').addEventListener('click', closeClassSkillMissingModal);
  document.getElementById('btnDoneClassSkillMissing').addEventListener('click', closeClassSkillMissingModal);
  document.getElementById('classSkillMissingModal').addEventListener('click', (e) => {
    if (e.target.id === 'classSkillMissingModal') closeClassSkillMissingModal();
  });

  document.getElementById('btnAdminSearchUser')?.addEventListener('click', handleAdminSearchUsers);
  document.getElementById('adminUserSearchEmail')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAdminSearchUsers();
    }
  });
  document.getElementById('adminUserEditForm')?.addEventListener('submit', handleAdminSaveUserRole);
  document.getElementById('btnCancelEditUser')?.addEventListener('click', hideAdminUserEditForm);
  document.getElementById('btnCancelEditUserBottom')?.addEventListener('click', hideAdminUserEditForm);

  // Lokationsprofiler
  document.getElementById('adminLocationSelect')?.addEventListener('change', renderSelectedLocationEditor);
  document.getElementById('btnNewLocation')?.addEventListener('click', handleNewLocation);
  document.getElementById('btnSaveLocation')?.addEventListener('click', handleSaveLocation);
  document.getElementById('btnDeleteLocation')?.addEventListener('click', handleDeleteLocation);
  document.getElementById('locWorkshopImgFile')?.addEventListener('change', handleUploadWorkshopImg);
  document.getElementById('locBranchSelect')?.addEventListener('change', syncLocationBranchFields);
  document.getElementById('locBranchImgFile')?.addEventListener('change', handleUploadBranchImg);
  document.getElementById('btnSaveLocationBranch')?.addEventListener('click', handleSaveLocationBranch);
}

export async function openAdminModal() {
  if (!roles.canManageClasses()) return;
  document.getElementById('adminRoleSubtitle').textContent = `Logget ind som: ${t(`role_${state.role}`)}`;
  document.getElementById('adminOnlyEditorCard').style.display = roles.canEditOfficialTree() ? 'block' : 'none';
  const usersCard = document.getElementById('adminOnlyUsersCard');
  if (usersCard) usersCard.style.display = roles.isAdmin() ? 'block' : 'none';
  hideAdminUserEditForm();
  const modal = document.getElementById('adminModal');
  modal.style.display = 'flex';
  const wideBox = modal.querySelector('.admin-modal-wide');
  const bodyGrid = modal.querySelector('.admin-body-grid');
  if (wideBox) wideBox.scrollTop = 0;
  if (bodyGrid) bodyGrid.scrollTop = 0;
  await renderAdminContent();
}

export function closeAdminModal() {
  document.getElementById('adminModal').style.display = 'none';
  cbs.onAppChanged();
}

export function closeClassOverviewModal() {
  document.getElementById('classOverviewModal').style.display = 'none';
  document.getElementById('classOverviewGrid').innerHTML = '';
  document.getElementById('classHistoryView').innerHTML = '';
  activeClassOverview = null;
}

export function closeClassSkillMissingModal() {
  document.getElementById('classSkillMissingModal').style.display = 'none';
}

async function renderAdminContent() {
  state.locations = await fetchLocations();
  renderGlobalCategoryToggles();
  renderCustomSkillsForStaff();
  renderLocationAdminPanel();
  await renderManagedClasses();
  if (roles.isAdmin()) {
    await renderAdminStaffList();
  }
}

function renderGlobalCategoryToggles() {
  const container = document.getElementById('adminCategoryList');
  container.innerHTML = '';
  const cats = sortCategoriesConsistently([
    ...new Set(state.allSkills.filter((s) => (s.lang || 'da') === state.lang).map((s) => s.cat))
  ]);

  const byDom = {};
  cats.forEach((c) => {
    const dom = DOMAIN_MAP[c] || '💻 Software';
    if (!byDom[dom]) byDom[dom] = [];
    byDom[dom].push(c);
  });

  Object.entries(byDom).forEach(([dom, domCats]) => {
    const box = document.createElement('div');
    box.className = 'domain-group-box';
    box.innerHTML = `<div class="domain-group-header"><span>${esc(dom)}</span></div>`;
    const list = document.createElement('div');
    list.className = 'domain-group-items';

    domCats.forEach((cat) => {
      const label = document.createElement('label');
      label.style.cssText = 'display:flex; gap:8px; align-items:center; font-size:0.86rem; cursor:pointer;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !state.hiddenCats.includes(cat);
      cb.addEventListener('change', () => {
        if (cb.checked) state.hiddenCats = state.hiddenCats.filter((x) => x !== cat);
        else if (!state.hiddenCats.includes(cat)) state.hiddenCats.push(cat);
        localStorage.setItem('ms_hiddenCats', JSON.stringify(state.hiddenCats));
        cbs.onAppChanged();
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode(cat));
      list.appendChild(label);
    });

    box.appendChild(list);
    container.appendChild(box);
  });
}

function setAllGlobalCats(showAll) {
  const cats = [...new Set(state.allSkills.filter((s) => (s.lang || 'da') === state.lang).map((s) => s.cat))];
  state.hiddenCats = showAll ? [] : cats;
  localStorage.setItem('ms_hiddenCats', JSON.stringify(state.hiddenCats));
  renderGlobalCategoryToggles();
  cbs.onAppChanged();
}

function renderCustomSkillsForStaff() {
  const container = document.getElementById('adminCustomSkillsList');
  const customSkills = state.allSkills.filter((s) => !s.isOfficial && (s.lang || 'da') === state.lang);

  if (customSkills.length === 0) {
    container.innerHTML = '<span style="font-size:0.84rem; color:var(--text-muted);">Ingen bruger- eller superbruger-udfordringer oprettet endnu.</span>';
    return;
  }

  container.innerHTML = '';
  customSkills.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'student-row';
    row.innerHTML = `
      <div>
        <strong>★ ${esc(s.shortDesc)}</strong>
        <span style="font-size:0.78rem; color:var(--text-muted);">(${esc(s.cat)} • T${s.level} • ${s.points} pt)</span><br>
        <span style="font-size:0.8rem; color:var(--text-muted);">${esc(s.fullDesc)}</span>
      </div>
    `;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';

    if (roles.isAdmin()) {
      const promoteBtn = document.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.className = 'btn btn-sm btn-success';
      promoteBtn.textContent = '⬆ Gør officiel';
      promoteBtn.addEventListener('click', async () => {
        await promoteSkillToOfficial(s.id, s.lang);
        s.isOfficial = true;
        s.visibility = 'public';
        renderCustomSkillsForStaff();
        cbs.onAppChanged();
      });
      actions.appendChild(promoteBtn);
    }

    if (roles.isAdmin() || s.createdBy === state.user?.id) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = '🗑️ Slet';
      delBtn.addEventListener('click', async () => {
        if (!confirm(`Slet "${s.shortDesc}"?`)) return;
        await deleteSkill(s.id, s.lang);
        state.allSkills = state.allSkills.filter((x) => !(x.id === s.id && x.lang === s.lang));
        renderCustomSkillsForStaff();
        cbs.onAppChanged();
      });
      actions.appendChild(delBtn);
    }

    row.appendChild(actions);
    container.appendChild(row);
  });
}

async function renderManagedClasses() {
  const container = document.getElementById('adminClassList');
  if (!state.user || !supabaseClient) return;

  let query = supabaseClient.from('classes').select('*, class_members(count)').order('created_at', { ascending: false });
  if (!roles.isAdmin()) query = query.eq('created_by', state.user.id);

  const { data, error } = await query;
  if (error || !data?.length) {
    container.innerHTML = '<span style="font-size:0.84rem; color:var(--text-muted);">Ingen hold oprettet endnu.</span>';
    return;
  }

  container.innerHTML = '';
  data.forEach((cls) => {
    const reqVal = !!cls.require_validation;
    const tag = document.createElement('div');
    tag.className = 'class-tag';
    tag.innerHTML = `
      <div>
        <strong>${esc(cls.name)}</strong>
        <span style="margin-left:6px; font-size:0.75rem; color:${reqVal ? 'var(--pending-color)' : 'var(--text-muted)'};">
          ${esc(reqVal ? t('validation_required_badge') : t('validation_free_badge'))}
        </span><br>
        <span style="font-size:0.78rem; color:var(--text-muted);">Kode: <strong style="color:var(--accent-primary);">${esc(cls.invite_code)}</strong> | Elever: ${cls.class_members?.[0]?.count || 0}</span>
      </div>
    `;

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';

    const overviewBtn = document.createElement('button');
    overviewBtn.type = 'button';
    overviewBtn.className = 'btn btn-sm';
    overviewBtn.textContent = '📊 Hold-overblik';
    overviewBtn.addEventListener('click', () => openClassOverviewModal(cls, 'tree'));

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'btn btn-sm btn-success';
    todayBtn.textContent = '📅 I dag & Historik';
    todayBtn.addEventListener('click', () => openClassOverviewModal(cls, 'history'));

    const valBtn = document.createElement('button');
    valBtn.type = 'button';
    valBtn.className = `btn btn-sm ${reqVal ? 'btn-pending' : 'btn-secondary'}`;
    valBtn.textContent = reqVal ? '🔒 Validering: TIL' : '🔓 Validering: FRA';
    valBtn.addEventListener('click', async () => {
      await supabaseClient.from('classes').update({ require_validation: !reqVal }).eq('id', cls.id);
      state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
      renderManagedClasses();
      cbs.onAppChanged();
    });

    const locSel = document.createElement('select');
    locSel.style.cssText = 'width:auto; min-height:36px; padding:4px 8px; font-size:0.78rem;';
    locSel.title = 'Vælg lokationsprofil for dette hold';
    locSel.innerHTML = `<option value="">📍 Ingen lokation</option>` +
      state.locations.map((l) => `<option value="${esc(l.id)}" ${cls.location_id === l.id ? 'selected' : ''}>📍 ${esc(l.name)}</option>`).join('');
    locSel.addEventListener('change', async (e) => {
      const val = e.target.value || null;
      await supabaseClient.from('classes').update({ location_id: val }).eq('id', cls.id);
      state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
      cbs.onAppChanged();
    });

    const catBtn = document.createElement('button');
    catBtn.type = 'button';
    catBtn.className = 'btn btn-sm btn-secondary';
    catBtn.textContent = '⚙️ Grene';
    catBtn.addEventListener('click', () => openClassCategoriesPanel(cls));

    const stuBtn = document.createElement('button');
    stuBtn.type = 'button';
    stuBtn.className = 'btn btn-sm btn-secondary';
    stuBtn.textContent = '👥 Vis Elever';
    stuBtn.addEventListener('click', () => viewClassProgress(cls));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Slet';
    delBtn.addEventListener('click', async () => {
      if (!confirm(`Slet holdet "${cls.name}"?`)) return;
      await supabaseClient.from('classes').delete().eq('id', cls.id);
      state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
      renderManagedClasses();
      cbs.onAppChanged();
    });

    btns.append(overviewBtn, todayBtn, stuBtn, locSel, catBtn, valBtn, delBtn);
    tag.appendChild(btns);
    container.appendChild(tag);
  });
}

async function handleCreateClass() {
  const nameInput = document.getElementById('newClassNameInput');
  const locId = document.getElementById('newClassLocationSelect')?.value || null;
  const reqVal = document.getElementById('newClassRequireValidation').checked;
  const name = nameInput.value.trim();
  if (!name || !state.user) return;

  const { error } = await supabaseClient.from('classes').insert({
    name,
    invite_code: generate5LetterCode(),
    created_by: state.user.id,
    require_validation: reqVal,
    location_id: locId
  });
  if (error) return alert(`Kunne ikke oprette hold: ${error.message}`);

  nameInput.value = '';
  document.getElementById('newClassRequireValidation').checked = false;
  await renderManagedClasses();
}

function openClassCategoriesPanel(cls) {
  state.editingClassId = cls.id;
  document.getElementById('adminStudentProgressView').style.display = 'none';
  document.getElementById('classCategoriesTitle').textContent = `Grene for: ${cls.name}`;
  const container = document.getElementById('classCategoriesCheckboxes');
  container.innerHTML = '';

  const cats = sortCategoriesConsistently([
    ...new Set(state.allSkills.filter((s) => (s.lang || 'da') === state.lang).map((s) => s.cat))
  ]);
  const allSelected = !cls.active_categories || cls.active_categories.length === 0;

  cats.forEach((cat) => {
    const lbl = document.createElement('label');
    lbl.style.cssText = 'display:flex; gap:8px; padding:4px 0; align-items:center; cursor:pointer;';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'class-cat-checkbox';
    cb.value = cat;
    cb.checked = allSelected || cls.active_categories.includes(cat);
    lbl.append(cb, document.createTextNode(cat));
    container.appendChild(lbl);
  });

  document.getElementById('adminClassCategoriesView').style.display = 'block';
}

function toggleAllClassCats(checked) {
  document.querySelectorAll('.class-cat-checkbox').forEach((cb) => { cb.checked = checked; });
}

async function saveClassCategories() {
  if (!state.editingClassId) return;
  const checked = Array.from(document.querySelectorAll('.class-cat-checkbox:checked')).map((cb) => cb.value);
  const allCats = [...new Set(state.allSkills.filter((s) => (s.lang || 'da') === state.lang).map((s) => s.cat))];
  const toSave = checked.length === allCats.length ? null : checked;

  const { error } = await supabaseClient
    .from('classes')
    .update({ active_categories: toSave })
    .eq('id', state.editingClassId);
  if (error) return alert(`Fejl: ${error.message}`);

  document.getElementById('adminClassCategoriesView').style.display = 'none';
  state.editingClassId = null;
  state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
  await renderManagedClasses();
  cbs.onAppChanged();
}

async function viewClassProgress(cls) {
  document.getElementById('adminClassCategoriesView').style.display = 'none';
  document.getElementById('progressClassTitle').textContent = `Elever på: ${cls.name}`;
  const list = document.getElementById('studentProgressList');
  list.textContent = 'Henter elever...';
  document.getElementById('adminStudentProgressView').style.display = 'block';

  try {
    const { students } = await fetchClassOverviewData(cls.id);
    if (!students.length) {
      list.innerHTML = '<span style="color:var(--text-muted);">Ingen elever tilmeldt endnu.</span>';
      return;
    }

    let classSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
    if (classSkills.length === 0) classSkills = state.allSkills.filter((s) => (s.lang || 'da') === 'da');
    if (cls.active_categories?.length) {
      const allowedIds = new Set(state.allSkills.filter((s) => cls.active_categories.includes(s.cat)).map((s) => s.id));
      classSkills = classSkills.filter((s) => allowedIds.has(s.id));
    }

    const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);

    list.innerHTML = '';
    students.forEach((stu) => {
      const done = classSkills.filter((s) => isSkillAchieved(stu.progress, s.id)).length;
      const pending = classSkills.filter((s) => isSkillPending(stu.progress, s.id)).length;
      const todayCount = countTodayForStudent(stu, classSkills);
      const title = calculateGlobalTitle(langSkills, stu.progress);

      const row = document.createElement('div');
      row.className = 'student-row';
      row.innerHTML = `
        <div>
          <strong>${esc(stu.name)}</strong>
          ${todayCount > 0 ? `<span class="today-pill-badge">✨ ${todayCount} i dag</span>` : ''}
          ${pending > 0 ? `<span style="margin-left:6px; background:var(--pending-btn-bg); color:#fff; padding:2px 8px; border-radius:999px; font-size:0.74rem;">⏳ ${pending} afventer</span>` : ''}
          <br><span style="font-size:0.78rem; color:var(--accent-primary);">${esc(title)}</span>
        </div>
      `;

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
      right.innerHTML = `<span><strong style="color:var(--active-achieved);">${done}</strong> / ${classSkills.length}</span>`;

      const openStu = (initialTab) => {
        state.inspectedStudent = {
          id: stu.id,
          name: stu.name,
          progress: stu.progress,
          proofs: stu.proofs,
          completedAt: stu.completedAt || {},
          verifiedBy: stu.verifiedBy || {},
          cls
        };
        studentOverlayTab = initialTab;
        studentHistoryRange = initialTab === 'history' && todayCount > 0 ? 'today' : 'all';
        renderStudentTreeOverlay();
      };

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'btn btn-sm';
      viewBtn.textContent = `👁️ ${t('student_view')}`;
      viewBtn.addEventListener('click', () => openStu('tree'));

      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'btn btn-sm btn-secondary';
      histBtn.textContent = '📅 Historik';
      histBtn.addEventListener('click', () => openStu('history'));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-sm btn-danger';
      removeBtn.textContent = '🗑️ Fjern';
      removeBtn.title = `Fjern ${stu.name} fra holdet`;
      removeBtn.addEventListener('click', async () => {
        if (!confirm(`Er du sikker på, at du vil fjerne "${stu.name}" fra holdet "${cls.name}"?`)) return;
        try {
          await removeStudentFromClass(cls.id, stu.id);
          if (state.user && stu.id === state.user.id) {
            state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
          }
          await renderManagedClasses();
          await viewClassProgress(cls);
          cbs.onAppChanged();
        } catch (err) {
          alert(`Kunne ikke fjerne elev: ${err.message}`);
        }
      });

      right.append(viewBtn, histBtn, removeBtn);
      row.appendChild(right);
      list.appendChild(row);
    });
  } catch (err) {
    list.innerHTML = `<span style="color:var(--exception-red);">Fejl ved hentning af elever: ${esc(err.message)}</span>`;
  }
}

/* ============================================================================
   HOLD-OVERBLIK & HOLD-HISTORIK (I DAG + FULD TIDSLINJE)
   ============================================================================ */
function buildClassStats(skillsList, students) {
  const bySkill = {};
  skillsList.forEach((s) => {
    const achieved = [];
    const pending = [];
    const inProgress = [];
    const notStarted = [];

    students.forEach((stu) => {
      if (isSkillAchieved(stu.progress, s.id)) achieved.push(stu);
      else if (isSkillPending(stu.progress, s.id)) pending.push(stu);
      else if (isSkillInProgress(stu.progress, s.id)) inProgress.push(stu);
      else notStarted.push(stu);
    });

    bySkill[s.id] = {
      achieved,
      pending,
      inProgress,
      notStarted,
      missing: [...pending, ...inProgress, ...notStarted]
    };
  });

  return { totalStudents: students.length, students, bySkill };
}

async function openClassOverviewModal(cls, initialTab = 'tree') {
  const modal = document.getElementById('classOverviewModal');
  const grid = document.getElementById('classOverviewGrid');
  const hist = document.getElementById('classHistoryView');
  document.getElementById('classOverviewTitle').textContent = cls.name;
  document.getElementById('classOverviewSubtitle').textContent = 'Henter holddata...';
  grid.innerHTML = '';
  hist.innerHTML = '';
  modal.style.display = 'flex';

  try {
    const { students } = await fetchClassOverviewData(cls.id);
    let classSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
    if (classSkills.length === 0) {
      classSkills = state.allSkills.filter((s) => (s.lang || 'da') === 'da');
    }
    if (cls.active_categories?.length) {
      const allowedIds = new Set(state.allSkills.filter((s) => cls.active_categories.includes(s.cat)).map((s) => s.id));
      classSkills = classSkills.filter((s) => allowedIds.has(s.id));
    }

    const stats = buildClassStats(classSkills, students);
    activeClassOverview = {
      cls,
      skills: classSkills,
      stats,
      expandedDomains: new Set(),
      expandedCategories: new Set(),
      tab: initialTab,
      range: 'today',
      specificDate: '',
      branchFilter: '',
      studentFilter: ''
    };

    renderClassOverviewContent();
  } catch (err) {
    document.getElementById('classOverviewSubtitle').textContent = `Fejl: ${err.message}`;
  }
}

function renderClassOverviewContent() {
  if (!activeClassOverview) return;
  const { cls, skills, stats, tab } = activeClassOverview;
  const grid = document.getElementById('classOverviewGrid');
  const hist = document.getElementById('classHistoryView');
  const legend = document.getElementById('classOverviewLegend');

  const allEntries = buildAchievedHistoryEntries(stats.students, skills);
  const todayKey = getTodayDateKey();
  const todayCount = allEntries.filter((e) => e.dateKey === todayKey).length;
  document.getElementById('classTodayCount').textContent = String(todayCount);

  document.getElementById('btnClassViewTree').setAttribute('aria-pressed', String(tab === 'tree'));
  document.getElementById('btnClassViewHistory').setAttribute('aria-pressed', String(tab === 'history'));
  legend.style.display = tab === 'tree' ? 'flex' : 'none';

  const allCompletedSkills = skills.filter(
    (s) => stats.totalStudents > 0 && (stats.bySkill[s.id]?.achieved.length || 0) === stats.totalStudents
  ).length;

  document.getElementById('classOverviewSubtitle').textContent =
    `${stats.totalStudents} elever • ${todayCount} opnået i dag • ${allCompletedSkills} / ${skills.length} udfordringer opnået af alle`;

  if (tab === 'history') {
    grid.style.display = 'none';
    hist.style.display = 'flex';
    renderClassHistoryPanel(hist, allEntries);
  } else {
    hist.style.display = 'none';
    grid.style.display = 'flex';
    renderClassOverviewTree();
  }
}

function renderClassOverviewTree() {
  if (!activeClassOverview) return;
  const { cls, skills, stats, expandedDomains, expandedCategories } = activeClassOverview;
  const grid = document.getElementById('classOverviewGrid');

  if (state.treeStyle === 'hex') {
    renderClassHexViewIntoContainer(grid, skills, stats, {
      onSelectSkill: openClassSkillMissingModal,
      onRequestRender: renderClassOverviewContent
    });
  } else {
    renderClassMolecularIntoContainer(grid, skills, stats, {
      className: cls.name,
      expandedDomains,
      expandedCategories,
      onSelectSkill: openClassSkillMissingModal,
      onRequestRender: renderClassOverviewContent
    });
  }

  refreshIcons();
}

function renderClassHistoryPanel(container, allEntries) {
  const ov = activeClassOverview;
  if (!ov) return;

  const filtered = filterHistoryEntries(allEntries, {
    range: ov.range,
    specificDate: ov.specificDate,
    branch: ov.branchFilter,
    studentId: ov.studentFilter
  });

  const activeStudentsInPeriod = new Set(filtered.map((e) => e.studentId)).size;
  const totalPointsInPeriod = filtered.reduce((sum, e) => sum + e.points, 0);
  const branches = sortCategoriesConsistently([...new Set(ov.skills.map((s) => s.cat))]);

  const rangeButtons = [
    ['today', t('range_today')],
    ['7d', t('range_7d')],
    ['30d', t('range_30d')],
    ['all', t('range_all')]
  ];

  container.innerHTML = `
    <div class="history-toolbar">
      <div class="history-filter-row">
        <div class="history-filter-pills" role="group" aria-label="Vælg tidsrum">
          ${rangeButtons
            .map(
              ([val, lbl]) => `
              <button type="button" class="fb-pill-btn class-hist-range-btn" data-range="${val}" aria-pressed="${String(!ov.specificDate && ov.range === val)}">
                ${esc(lbl)}
              </button>
            `
            )
            .join('')}
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="btnExportClassHistoryCsv">${esc(t('export_csv'))}</button>
      </div>

      <div class="history-extra-filters">
        <label style="display:flex; align-items:center; gap:6px; font-size:0.82rem; color:var(--text-muted);">
          <span>${esc(t('specific_date'))}</span>
          <input type="date" id="classHistDateInput" value="${esc(ov.specificDate)}">
        </label>

        <select id="classHistStudentSelect" aria-label="Filtrér på elev">
          <option value="">${esc(t('all_students'))} (${ov.stats.totalStudents})</option>
          ${ov.stats.students
            .map(
              (stu) => `<option value="${esc(stu.id)}" ${ov.studentFilter === stu.id ? 'selected' : ''}>${esc(stu.name)}</option>`
            )
            .join('')}
        </select>

        <select id="classHistBranchSelect" aria-label="Filtrér på gren">
          <option value="">${esc(t('all_branches'))}</option>
          ${branches
            .map((b) => `<option value="${esc(b)}" ${ov.branchFilter === b ? 'selected' : ''}>${esc(b)}</option>`)
            .join('')}
        </select>

        ${
          ov.specificDate || ov.studentFilter || ov.branchFilter
            ? `<button type="button" class="btn btn-sm btn-secondary" id="btnResetClassHistFilters">${esc(t('reset_filters'))}</button>`
            : ''
        }
      </div>
    </div>

    <div class="history-summary-grid">
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_achieved'))}</span>
        <span class="history-stat-value">${filtered.length}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_active_students'))}</span>
        <span class="history-stat-value">${activeStudentsInPeriod} / ${ov.stats.totalStudents}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_total_points'))}</span>
        <span class="history-stat-value" style="color:var(--in-progress-color);">${totalPointsInPeriod} pt</span>
      </div>
    </div>

    ${renderGroupedHistoryMarkup(filtered, { showStudentName: true })}
  `;

  container.querySelectorAll('.class-hist-range-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ov.range = btn.dataset.range;
      ov.specificDate = '';
      renderClassHistoryPanel(container, allEntries);
    });
  });

  container.querySelector('#classHistDateInput')?.addEventListener('change', (e) => {
    ov.specificDate = e.target.value;
    renderClassHistoryPanel(container, allEntries);
  });

  container.querySelector('#classHistStudentSelect')?.addEventListener('change', (e) => {
    ov.studentFilter = e.target.value;
    renderClassHistoryPanel(container, allEntries);
  });

  container.querySelector('#classHistBranchSelect')?.addEventListener('change', (e) => {
    ov.branchFilter = e.target.value;
    renderClassHistoryPanel(container, allEntries);
  });

  container.querySelector('#btnResetClassHistFilters')?.addEventListener('click', () => {
    ov.specificDate = '';
    ov.studentFilter = '';
    ov.branchFilter = '';
    ov.range = 'today';
    renderClassHistoryPanel(container, allEntries);
  });

  container.querySelector('#btnExportClassHistoryCsv')?.addEventListener('click', () => {
    if (!filtered.length) return alert('Ingen historik at eksportere for det valgte filter.');
    const rows = [['Dato', 'Klokkeslaet', 'Hold', 'Elev', 'Gren', 'Trin', 'Udfordring', 'Point', 'Godkendt']];
    filtered.forEach((item) => {
      rows.push([
        item.dateKey === 'UNKNOWN' ? '' : item.dateKey,
        formatClockTime(item.completedAt),
        ov.cls.name,
        item.studentName,
        item.category,
        item.level,
        item.skillTitle,
        item.points,
        item.verified ? 'Ja' : 'Nej'
      ]);
    });
    const safeName = ov.cls.name.toLowerCase().replace(/[^a-z0-9æøå_-]+/gi, '-');
    downloadCSV(`historik-${safeName}-${getTodayDateKey()}.csv`, rows);
  });
}

function openClassSkillMissingModal(skill) {
  if (!activeClassOverview) return;
  const { stats } = activeClassOverview;
  const stat = stats.bySkill[skill.id] || { achieved: [], pending: [], inProgress: [], notStarted: [], missing: [] };

  document.getElementById('classSkillMissingMeta').textContent =
    `${skill.cat} • ${t('level')} ${skill.level} • Opnået af ${stat.achieved.length} / ${stats.totalStudents} elever`;
  document.getElementById('classSkillMissingTitle').textContent = skill.shortDesc;
  document.getElementById('classSkillMissingDesc').textContent = skill.fullDesc || '';
  document.getElementById('classSkillMissingHeading').textContent =
    `${t('missing_students_heading')} (${stat.missing.length})`;

  const missingList = document.getElementById('classSkillMissingList');
  missingList.innerHTML = '';

  if (stats.totalStudents === 0) {
    missingList.innerHTML = `<span style="font-size:0.86rem; color:var(--text-muted);">${esc(t('no_students_enrolled'))}</span>`;
  } else if (stat.missing.length === 0) {
    missingList.innerHTML = `<div style="padding:10px; border-radius:6px; background:var(--achieved-fill); color:var(--active-achieved); font-weight:700;">${esc(t('all_students_achieved'))}</div>`;
  } else {
    stat.missing.forEach((stu) => {
      const isPend = isSkillPending(stu.progress, skill.id);
      const isProg = isSkillInProgress(stu.progress, skill.id);

      let badgeHtml = `<span style="font-size:0.76rem; color:var(--text-muted);">${esc(t('not_started'))}</span>`;
      if (isPend) {
        badgeHtml = `<span style="font-size:0.76rem; background:var(--pending-btn-bg); color:#fff; padding:2px 8px; border-radius:999px; font-weight:700;">⏳ ${esc(t('state_pending'))}</span>`;
      } else if (isProg) {
        badgeHtml = `<span style="font-size:0.76rem; color:var(--in-progress-color); font-weight:700;">◐ ${esc(t('state_in_progress'))}</span>`;
      }

      const row = document.createElement('div');
      row.className = 'student-row';
      row.innerHTML = `<strong>${esc(stu.name)}</strong>`;

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; align-items:center; gap:8px;';
      right.innerHTML = badgeHtml;

      if (isPend) {
        const approveBtn = document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.className = 'btn btn-sm btn-success';
        approveBtn.textContent = '✓ Godkend';
        approveBtn.addEventListener('click', async () => {
          try {
            await teacherSetStudentSkill(stu.id, skill.id, 'achieved', state.user.id);
            stu.progress[skill.id] = 'achieved';
            if (!stu.completedAt) stu.completedAt = {};
            if (!stu.verifiedBy) stu.verifiedBy = {};
            stu.completedAt[skill.id] = new Date().toISOString();
            stu.verifiedBy[skill.id] = state.user.id;
            activeClassOverview.stats = buildClassStats(activeClassOverview.skills, activeClassOverview.stats.students);
            renderClassOverviewContent();
            openClassSkillMissingModal(skill);
          } catch (err) {
            alert(`Kunne ikke godkende: ${err.message}`);
          }
        });
        right.appendChild(approveBtn);
      }

      row.appendChild(right);
      missingList.appendChild(row);
    });
  }

  const achievedDetails = document.getElementById('classSkillAchievedDetails');
  achievedDetails.open = false;
  document.getElementById('classSkillAchievedSummary').textContent =
    `${t('achieved_students_summary')} (${stat.achieved.length})`;

  const achievedList = document.getElementById('classSkillAchievedList');
  if (stat.achieved.length === 0) {
    achievedList.innerHTML = `<span style="font-size:0.84rem; color:var(--text-muted);">${esc(t('no_students_achieved_yet'))}</span>`;
  } else {
    achievedList.innerHTML = stat.achieved
      .map((stu) => {
        const ts = stu.completedAt?.[skill.id];
        const datePart = ts ? `${formatDateHeading(toLocalDateKey(new Date(ts)))} kl. ${formatClockTime(ts)}` : '';
        return `<div class="student-row"><span>✓ ${esc(stu.name)}</span><span style="font-size:0.78rem; color:var(--text-muted);">${esc(datePart)}</span></div>`;
      })
      .join('');
  }

  document.getElementById('classSkillMissingModal').style.display = 'flex';
}

/* ============================================================================
   ELEV-OVERSIGT & ELEV-HISTORIK
   ============================================================================ */
export async function renderStudentTreeOverlay() {
  const stu = state.inspectedStudent;
  if (!stu) return;

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
  let inspectSkills = langSkills.length ? langSkills : state.allSkills.filter((s) => (s.lang || 'da') === 'da');
  if (stu.cls?.active_categories?.length) {
    const allowedIds = new Set(
      state.allSkills.filter((s) => stu.cls.active_categories.includes(s.cat)).map((s) => s.id)
    );
    inspectSkills = inspectSkills.filter((s) => allowedIds.has(s.id));
  }

  document.getElementById('studentTreeName').textContent = stu.name;
  document.getElementById('studentTreeTitle').textContent = calculateGlobalTitle(langSkills, stu.progress);
  const done = inspectSkills.filter((s) => isSkillAchieved(stu.progress, s.id)).length;
  const pending = inspectSkills.filter((s) => isSkillPending(stu.progress, s.id));
  document.getElementById('studentTreeScore').textContent = `${done} / ${inspectSkills.length}`;

  const allStuEntries = buildAchievedHistoryEntries([stu], inspectSkills);
  const todayKey = getTodayDateKey();
  const todayStuCount = allStuEntries.filter((e) => e.dateKey === todayKey).length;
  document.getElementById('studentTodayCount').textContent = String(todayStuCount);

  document.getElementById('btnStudentViewTree').setAttribute('aria-pressed', String(studentOverlayTab === 'tree'));
  document.getElementById('btnStudentViewHistory').setAttribute('aria-pressed', String(studentOverlayTab === 'history'));
  document.getElementById('btnStudentViewMentors')?.setAttribute('aria-pressed', String(studentOverlayTab === 'mentors'));

  const approveBtn = document.getElementById('btnApproveAllPending');
  approveBtn.style.display = pending.length > 0 ? 'inline-flex' : 'none';
  document.getElementById('pendingApproveCount').textContent = String(pending.length);

  const treeContainer = document.getElementById('studentHoneycombGrid');
  const histContainer = document.getElementById('studentHistoryView');

  if (studentOverlayTab === 'history') {
    treeContainer.style.display = 'none';
    histContainer.style.display = 'flex';
    renderStudentHistoryPanel(histContainer, stu, allStuEntries);
  } else if (studentOverlayTab === 'mentors') {
    treeContainer.style.display = 'none';
    histContainer.style.display = 'flex';
    await renderStudentMentorshipPanel(histContainer, stu);
  } else {
    histContainer.style.display = 'none';
    treeContainer.style.display = 'flex';
    if (state.treeStyle === 'hex') {
      renderHexViewIntoContainer(treeContainer, inspectSkills, stu.progress, {
        isReadOnly: true,
        proofMap: stu.proofs,
        onOpenSkill: cbs.onOpenSkill,
        onRequestRender: renderStudentTreeOverlay
      });
    } else {
      await renderMolecularIntoContainer(treeContainer, inspectSkills, stu.progress, {
        isReadOnly: true,
        proofMap: stu.proofs,
        onOpenSkill: cbs.onOpenSkill,
        onRequestRender: renderStudentTreeOverlay
      });
    }
  }

  document.getElementById('studentTreeModal').style.display = 'flex';
  refreshIcons();
}

function renderStudentHistoryPanel(container, stu, allEntries) {
  const filtered = filterHistoryEntries(allEntries, { range: studentHistoryRange });
  const totalPts = filtered.reduce((sum, e) => sum + e.points, 0);
  const uniqueDays = new Set(filtered.filter((e) => e.dateKey !== 'UNKNOWN').map((e) => e.dateKey)).size;

  const rangeButtons = [
    ['today', t('range_today')],
    ['7d', t('range_7d')],
    ['30d', t('range_30d')],
    ['all', t('range_all')]
  ];

  container.innerHTML = `
    <div class="history-toolbar">
      <div class="history-filter-row">
        <div class="history-filter-pills" role="group" aria-label="Vælg tidsrum for elev">
          ${rangeButtons
            .map(
              ([val, lbl]) => `
              <button type="button" class="fb-pill-btn stu-hist-range-btn" data-range="${val}" aria-pressed="${String(studentHistoryRange === val)}">
                ${esc(lbl)}
              </button>
            `
            )
            .join('')}
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="btnExportStudentHistoryCsv">${esc(t('export_csv'))}</button>
      </div>
    </div>

    <div class="history-summary-grid">
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_achieved'))}</span>
        <span class="history-stat-value">${filtered.length}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_active_days'))}</span>
        <span class="history-stat-value">${uniqueDays}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('stat_earned_points'))}</span>
        <span class="history-stat-value" style="color:var(--in-progress-color);">${totalPts} pt</span>
      </div>
    </div>

    ${renderGroupedHistoryMarkup(filtered, { showStudentName: false })}
  `;

  container.querySelectorAll('.stu-hist-range-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      studentHistoryRange = btn.dataset.range;
      renderStudentHistoryPanel(container, stu, allEntries);
    });
  });

  container.querySelector('#btnExportStudentHistoryCsv')?.addEventListener('click', () => {
    if (!filtered.length) return alert('Ingen historik at eksportere for det valgte filter.');
    const rows = [['Dato', 'Klokkeslaet', 'Elev', 'Gren', 'Trin', 'Udfordring', 'Point', 'Godkendt']];
    filtered.forEach((item) => {
      rows.push([
        item.dateKey === 'UNKNOWN' ? '' : item.dateKey,
        formatClockTime(item.completedAt),
        stu.name,
        item.category,
        item.level,
        item.skillTitle,
        item.points,
        item.verified ? 'Ja' : 'Nej'
      ]);
    });
    const safeName = stu.name.toLowerCase().replace(/[^a-z0-9æøå_-]+/gi, '-');
    downloadCSV(`elev-historik-${safeName}-${getTodayDateKey()}.csv`, rows);
  });
}

async function approveAllPendingForInspected() {
  const stu = state.inspectedStudent;
  if (!stu || !state.user) return;
  const pendingIds = Object.keys(stu.progress).filter((id) => stu.progress[id] === 'pending');

  const nowIso = new Date().toISOString();
  for (const skillId of pendingIds) {
    await teacherSetStudentSkill(stu.id, skillId, 'achieved', state.user.id);
    stu.progress[skillId] = 'achieved';
    if (!stu.completedAt) stu.completedAt = {};
    if (!stu.verifiedBy) stu.verifiedBy = {};
    stu.completedAt[skillId] = nowIso;
    stu.verifiedBy[skillId] = state.user.id;
  }
  await renderStudentTreeOverlay();
  if (stu.cls) await viewClassProgress(stu.cls);
}

export function closeStudentTreeModal() {
  document.getElementById('studentTreeModal').style.display = 'none';
  document.getElementById('studentHoneycombGrid').innerHTML = '';
  document.getElementById('studentHistoryView').innerHTML = '';
  state.inspectedStudent = null;
  studentOverlayTab = 'tree';
  state.studentViewExpandedDomains.clear();
  state.studentViewExpandedCategories.clear();
}

async function handleCsvUpload() {
  if (!roles.canEditOfficialTree()) return;
  const file = document.getElementById('csvFileInput').files?.[0];
  if (!file) return alert('Vælg en CSV-fil først.');

  const text = await file.text();
  const parsed = parseCSV(text);
  if (parsed.length < 2) return;

  const h = parsed[0].map((x) => x.toLowerCase().trim());
  const idx = (names) => h.findIndex((col) => names.includes(col));

  const rows = [];
  for (let i = 1; i < parsed.length; i++) {
    const v = parsed[i];
    const id = v[idx(['id'])]?.trim();
    const cat = v[idx(['kategori', 'category'])]?.trim();
    if (!id || !cat) continue;

    rows.push({
      lang: (v[idx(['sprog', 'lang', 'language'])] || 'da').toLowerCase().trim(),
      domain: DOMAIN_MAP[cat] || '💻 Software',
      category: cat,
      category_title: (v[idx(['kategori_titel'])] || '#').trim() || '#',
      subcategory: (v[idx(['underkategori'])] || '').trim(),
      id,
      level: parseInt(v[idx(['niveau', 'level'])], 10) || 1,
      svg_icon: sanitizeIcon(v[idx(['svg_ikon', 'svg_icon'])] || 'folder'),
      short_desc: (v[idx(['kort_beskrivelse'])] || '').trim(),
      full_desc: (v[idx(['kompetence', 'udfordring'])] || '').trim(),
      guide_url: (v[idx(['vejledning_url', 'guide_url'])] || '').trim(),
      guide_text: (v[idx(['vejledning_tekst', 'guide_text'])] || '').trim(),
      info_text: (v[idx(['info_tekst', 'info_text'])] || '').trim(),
      points: parseInt(v[idx(['point', 'points'])], 10) || DEFAULT_POINTS,
      is_official: true,
      visibility: 'public'
    });
  }

  const { error } = await supabaseClient.from('skills').upsert(rows, { onConflict: 'id, lang' });
  if (error) return alert(`CSV fejl: ${error.message}`);

  const catalog = await fetchCatalog();
  state.allSkills = catalog.skills;
  document.getElementById('csvFileInput').value = '';
  cbs.onAppChanged();
  alert(`✅ ${rows.length} udfordringer synkroniseret!`);
}

function handleExportSkillsCsv() {
  const rows = [
    ['Sprog', 'Kategori', 'Kategori_Titel', 'Underkategori', 'ID', 'Niveau', 'SVG_Ikon', 'Kort_Beskrivelse', 'Kompetence', 'Vejledning_URL', 'Vejledning_Tekst', 'Info_Tekst', 'Point', 'Officiel']
  ];
  [...state.allSkills]
    .sort((a, b) => a.lang.localeCompare(b.lang) || a.cat.localeCompare(b.cat) || a.level - b.level)
    .forEach((s) => {
      rows.push([
        s.lang, s.cat, s.catTitle, s.subCat, s.id, s.level, s.svg,
        s.shortDesc, s.fullDesc, s.guideUrl, s.guideText, s.infoText, s.points, s.isOfficial ? 'true' : 'false'
      ]);
    });
  downloadCSV(`makerskilltree-${new Date().toISOString().slice(0, 10)}.csv`, rows);
}

async function handleExportFeedbackCsv() {
  try {
    const summary = await fetchFeedbackSummary();
    if (!summary.length) return alert('Der er ikke indsamlet brugerfeedback endnu.');

    const rows = [
      ['skill_id', 'lang', 'skill_version', 'response_count', 'avg_difficulty', 'avg_understood_example', 'avg_understood_why', 'avg_knows_how_to_use', 'scope_too_small', 'scope_just_right', 'scope_too_big']
    ];
    summary.forEach((r) => {
      rows.push([
        r.skill_id, r.lang, r.skill_version, r.response_count,
        r.avg_difficulty, r.avg_understood_example, r.avg_understood_why, r.avg_knows_how_to_use,
        r.scope_too_small, r.scope_just_right, r.scope_too_big
      ]);
    });
    downloadCSV(`makerskilltree-feedback-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  } catch (err) {
    alert(`Kunne ikke hente feedback: ${err.message}`);
  }
}

/* ============================================================================
   BRUGER- & ROLLETILDELING (KUN ADMIN)
   ============================================================================ */
function splitFullName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return { first: '', last: '' };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { first: parts[0], last: '' };
  return {
    first: parts.slice(0, -1).join(' '),
    last: parts[parts.length - 1]
  };
}

function hideAdminUserEditForm() {
  const form = document.getElementById('adminUserEditForm');
  if (form) form.style.display = 'none';
  const status = document.getElementById('adminEditUserStatus');
  if (status) status.textContent = '';
}

function openAdminUserEditForm(userRow) {
  const form = document.getElementById('adminUserEditForm');
  if (!form || !userRow) return;

  const isTargetAdmin = userRow.role === 'admin';
  const { first, last } = splitFullName(userRow.full_name);

  document.getElementById('adminEditUserId').value = userRow.id;
  document.getElementById('adminEditUserEmail').textContent =
    `${userRow.email || '(ingen e-mail)'} • ${t(`role_${userRow.role || 'student'}`)}`;
  document.getElementById('adminUserFirstName').value = first;
  document.getElementById('adminUserLastName').value = last;
  document.getElementById('adminUserInstitution').value = userRow.institution || '';

  const radios = form.querySelectorAll('input[name="adminUserRole"]');
  radios.forEach((r) => {
    r.disabled = isTargetAdmin;
    r.checked = r.value === (isTargetAdmin ? 'superuser' : (userRow.role || 'student'));
  });

  const statusEl = document.getElementById('adminEditUserStatus');
  if (isTargetAdmin) {
    statusEl.style.color = 'var(--in-progress-color)';
    statusEl.textContent = 'Admin-rollen er beskyttet og kan kun ændres i Supabase. Navn og institution kan stadig opdateres.';
  } else {
    statusEl.textContent = '';
  }

  form.dataset.targetIsAdmin = isTargetAdmin ? 'true' : 'false';
  form.style.display = 'block';
  document.getElementById('adminUserFirstName').focus();
}

async function handleAdminSearchUsers() {
  if (!roles.isAdmin()) return;
  const input = document.getElementById('adminUserSearchEmail');
  const resultsEl = document.getElementById('adminUserSearchResults');
  const query = (input?.value || '').trim();

  if (query.length < 2) {
    resultsEl.innerHTML = '<span style="font-size:0.82rem; color:var(--text-muted);">Indtast mindst 2 tegn fra brugerens e-mailadresse.</span>';
    return;
  }

  resultsEl.innerHTML = '<span style="font-size:0.82rem; color:var(--text-muted);">Søger...</span>';
  try {
    const users = await adminSearchUsersByEmail(query);
    if (!users.length) {
      resultsEl.innerHTML = '<span style="font-size:0.82rem; color:var(--text-muted);">Ingen oprettede brugere matchede den e-mailadresse. Brugeren skal oprette en konto først.</span>';
      return;
    }

    resultsEl.innerHTML = '';
    users.forEach((u) => {
      const row = document.createElement('div');
      row.className = 'student-row';
      row.innerHTML = `
        <div>
          <strong>${esc(u.email)}</strong>
          <span style="margin-left:6px; font-size:0.75rem; color:var(--accent-primary); font-weight:700;">${esc(t(`role_${u.role || 'student'}`))}</span>
          <br>
          <span style="font-size:0.78rem; color:var(--text-muted);">
            ${esc(u.full_name || 'Intet navn')}${u.institution ? ` • ${esc(u.institution)}` : ''}
          </span>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = '✏️ Vælg';
      btn.addEventListener('click', () => openAdminUserEditForm(u));
      row.appendChild(btn);
      resultsEl.appendChild(row);
    });

    if (users.length === 1) {
      openAdminUserEditForm(users[0]);
    }
  } catch (err) {
    resultsEl.innerHTML = `<span style="font-size:0.82rem; color:var(--exception-red);">Søgning fejlede: ${esc(err.message)}</span>`;
  }
}

async function handleAdminSaveUserRole(e) {
  e.preventDefault();
  if (!roles.isAdmin()) return;

  const form = document.getElementById('adminUserEditForm');
  const userId = document.getElementById('adminEditUserId').value;
  const first = document.getElementById('adminUserFirstName').value.trim();
  const last = document.getElementById('adminUserLastName').value.trim();
  const institution = document.getElementById('adminUserInstitution').value.trim();
  const isTargetAdmin = form.dataset.targetIsAdmin === 'true';
  const checkedRole = form.querySelector('input[name="adminUserRole"]:checked')?.value || 'student';
  const targetRole = isTargetAdmin ? 'admin' : checkedRole;
  const fullName = [first, last].filter(Boolean).join(' ').trim();

  if (!userId || !fullName) return;

  const btn = document.getElementById('btnSaveUserRole');
  const statusEl = document.getElementById('adminEditUserStatus');
  btn.disabled = true;
  statusEl.style.color = 'var(--text-muted)';
  statusEl.textContent = 'Gemmer...';

  try {
    await adminUpdateUserRoleAndProfile({
      userId,
      fullName,
      institution,
      role: targetRole
    });
    statusEl.style.color = 'var(--active-achieved)';
    statusEl.textContent = `✅ Gemt (${fullName} – ${t(`role_${targetRole}`)})`;
    await renderAdminStaffList();
    if ((document.getElementById('adminUserSearchEmail')?.value || '').trim().length >= 2) {
      await handleAdminSearchUsers();
    }
  } catch (err) {
    statusEl.style.color = 'var(--exception-red)';
    statusEl.textContent = `Fejl: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function renderAdminStaffList() {
  const container = document.getElementById('adminStaffList');
  if (!container || !roles.isAdmin()) return;

  container.innerHTML = '<span style="font-size:0.82rem; color:var(--text-muted);">Henter...</span>';
  try {
    const staff = await adminListStaffUsers();
    if (!staff.length) {
      container.innerHTML = '<span style="font-size:0.82rem; color:var(--text-muted);">Ingen undervisere eller superbrugere tildelt endnu.</span>';
      return;
    }

    container.innerHTML = '';
    staff.forEach((u) => {
      const row = document.createElement('div');
      row.className = 'student-row';
      row.innerHTML = `
        <div>
          <strong>${esc(u.full_name || u.email)}</strong>
          <span style="margin-left:6px; font-size:0.74rem; padding:1px 7px; border-radius:999px; border:1px solid var(--accent-primary); color:var(--accent-primary); font-weight:700;">
            ${esc(t(`role_${u.role}`))}
          </span>
          <br>
          <span style="font-size:0.78rem; color:var(--text-muted);">
            ${esc(u.email)}${u.institution ? ` • ${esc(u.institution)}` : ''}
          </span>
        </div>
      `;
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm btn-secondary';
      editBtn.textContent = '✏️ Redigér';
      editBtn.addEventListener('click', () => openAdminUserEditForm(u));
      row.appendChild(editBtn);
      container.appendChild(row);
    });
  } catch (err) {
    container.innerHTML = `<span style="font-size:0.82rem; color:var(--exception-red);">Kunne ikke hente brugerliste: ${esc(err.message)}</span>`;
  }
}

async function renderStudentMentorshipPanel(container, stu) {
  container.innerHTML = '<div class="history-empty">Indlæser...</div>';
  const rows = await fetchMentorshipHistory(stu.id);
  if (!rows.length) {
    container.innerHTML = `<div class="history-empty">${esc(t('bonus_history_student_empty'))}</div>`;
    return;
  }

  const totalPts = rows.reduce((sum, r) => sum + (parseInt(r.points_awarded, 10) || 0), 0);
  const skillMap = getSkillMetaMap(state.allSkills);

  container.innerHTML = `
    <div class="history-summary-grid">
      <div class="history-stat-card">
        <span class="history-stat-label">Antal giv-det-videre</span>
        <span class="history-stat-value">${rows.length}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('lbl_bonus_points'))}</span>
        <span class="history-stat-value" style="color:var(--active-achieved);">+${totalPts} pt</span>
      </div>
    </div>
    <section class="history-day-group">
      <div class="history-day-header">
        <span>${esc(t('bonus_history_title'))}</span>
        <span>${rows.length} • +${totalPts} pt</span>
      </div>
      <div class="history-day-list">
        ${rows
          .map((r) => {
            const sk = skillMap.get(r.skill_id);
            const dt = r.created_at ? formatDateHeading(toLocalDateKey(new Date(r.created_at))) : '';
            const tm = r.created_at ? formatClockTime(r.created_at) : '';
            return `
              <div class="history-entry-row">
                <div class="history-entry-main">
                  <span class="history-entry-time">${esc(tm)}</span>
                  <div>
                    <div><strong>${esc(r.learner_name)}</strong> — ${esc(sk?.shortDesc || r.skill_id)}</div>
                    <div class="history-entry-meta">${esc(dt)}${sk?.cat ? ` • ${esc(sk.cat)}` : ''}</div>
                  </div>
                </div>
                <strong style="color:var(--active-achieved); white-space:nowrap;">+${r.points_awarded} pt</strong>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}

/* ============================================================================
   LOKATIONSPROFILER (ADMIN / UNDERVISER)
   ============================================================================ */
let draftWorkshopImages = [];

function renderLocationAdminPanel() {
  const sel = document.getElementById('adminLocationSelect');
  const newClassLocSel = document.getElementById('newClassLocationSelect');
  if (newClassLocSel) {
    const prev = newClassLocSel.value;
    newClassLocSel.innerHTML =
      '<option value="">— Ingen lokation —</option>' +
      state.locations.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join('');
    if (prev) newClassLocSel.value = prev;
  }
  if (!sel) return;

  const prevSel = sel.value;
  sel.innerHTML =
    '<option value="">— Vælg lokation —</option>' +
    state.locations.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join('');
  if (prevSel && state.locations.some((l) => l.id === prevSel)) {
    sel.value = prevSel;
  } else if (state.locations.length > 0 && !sel.value) {
    sel.value = state.locations[0].id;
  }

  const branchSel = document.getElementById('locBranchSelect');
  if (branchSel) {
    const cats = sortCategoriesConsistently([
      ...new Set(state.allSkills.filter((s) => (s.lang || 'da') === state.lang).map((s) => s.cat))
    ]);
    branchSel.innerHTML = cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  }

  renderSelectedLocationEditor();
}

function renderSelectedLocationEditor() {
  const sel = document.getElementById('adminLocationSelect');
  const editor = document.getElementById('adminLocationEditor');
  if (!sel || !editor) return;

  const loc = state.locations.find((l) => l.id === sel.value);
  if (!loc) {
    editor.style.display = 'none';
    return;
  }

  editor.style.display = 'block';
  document.getElementById('locNameInput').value = loc.name || '';
  document.getElementById('locDescInput').value = loc.description || '';
  draftWorkshopImages = [...(loc.workshopImages || [])];
  renderWorkshopThumbs();
  syncLocationBranchFields();
}

function renderWorkshopThumbs() {
  const wrap = document.getElementById('locWorkshopThumbs');
  if (!wrap) return;
  if (!draftWorkshopImages.length) {
    wrap.innerHTML = '<span style="font-size:0.78rem; color:var(--text-muted);">Ingen værkstedsbilleder endnu.</span>';
    return;
  }
  wrap.innerHTML = '';
  draftWorkshopImages.forEach((url, idx) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:relative;';
    box.innerHTML = `<img src="${esc(url)}" alt="Værkstedsbillede">`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-sm btn-danger';
    del.textContent = '✕';
    del.style.cssText = 'position:absolute; top:4px; right:4px; min-height:24px; padding:2px 6px; font-size:0.7rem;';
    del.addEventListener('click', () => {
      draftWorkshopImages.splice(idx, 1);
      renderWorkshopThumbs();
    });
    box.appendChild(del);
    wrap.appendChild(box);
  });
}

function syncLocationBranchFields() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const cat = document.getElementById('locBranchSelect')?.value;
  const loc = state.locations.find((l) => l.id === locId);
  const item = loc?.branchItems?.[cat] || { title: '', description: '', imageUrl: '' };
  document.getElementById('locBranchEquipName').value = item.title || '';
  document.getElementById('locBranchEquipDesc').value = item.description || '';
  document.getElementById('locBranchEquipImgUrl').value = item.imageUrl || '';
  document.getElementById('locBranchStatus').textContent = '';
}

async function handleNewLocation() {
  const name = prompt('Navn på ny lokation (f.eks. FabLab Skanderborg):');
  if (!name?.trim()) return;
  try {
    const created = await saveLocationProfile({ name: name.trim(), description: '', workshopImages: [] });
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    document.getElementById('adminLocationSelect').value = created.id;
    renderSelectedLocationEditor();
    await renderManagedClasses();
  } catch (err) {
    alert(`Kunne ikke oprette lokation: ${err.message}`);
  }
}

async function handleSaveLocation() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  if (!locId) return;
  const name = document.getElementById('locNameInput').value.trim();
  const description = document.getElementById('locDescInput').value.trim();
  if (!name) return alert('Udfyld et lokationsnavn.');
  try {
    await saveLocationProfile({ id: locId, name, description, workshopImages: draftWorkshopImages });
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    await renderManagedClasses();
    alert('✅ Lokationsprofil gemt!');
  } catch (err) {
    alert(`Kunne ikke gemme lokation: ${err.message}`);
  }
}

async function handleDeleteLocation() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const loc = state.locations.find((l) => l.id === locId);
  if (!loc || !confirm(`Slet lokationen "${loc.name}"?`)) return;
  try {
    await deleteLocationProfile(locId);
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    await renderManagedClasses();
  } catch (err) {
    alert(`Kunne ikke slette lokation: ${err.message}`);
  }
}

async function handleUploadWorkshopImg(e) {
  const file = e.target.files?.[0];
  const locId = document.getElementById('adminLocationSelect')?.value;
  if (!file || !locId) return;
  try {
    const blob = await compressImageToBlob(file, 1200, 0.82);
    const url = await uploadLocationImage(locId, 'workshop', blob);
    if (url) {
      draftWorkshopImages.push(url);
      renderWorkshopThumbs();
    }
  } catch (err) {
    alert(`Kunne ikke uploade billede: ${err.message}`);
  } finally {
    e.target.value = '';
  }
}

async function handleUploadBranchImg(e) {
  const file = e.target.files?.[0];
  const locId = document.getElementById('adminLocationSelect')?.value;
  const cat = document.getElementById('locBranchSelect')?.value;
  if (!file || !locId || !cat) return;
  try {
    const blob = await compressImageToBlob(file, 1000, 0.82);
    const url = await uploadLocationImage(locId, cat, blob);
    if (url) document.getElementById('locBranchEquipImgUrl').value = url;
  } catch (err) {
    alert(`Kunne ikke uploade maskinbillede: ${err.message}`);
  } finally {
    e.target.value = '';
  }
}

async function handleSaveLocationBranch() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const cat = document.getElementById('locBranchSelect')?.value;
  if (!locId || !cat) return;
  const title = document.getElementById('locBranchEquipName').value.trim();
  const description = document.getElementById('locBranchEquipDesc').value.trim();
  const imageUrl = document.getElementById('locBranchEquipImgUrl').value.trim();
  const statusEl = document.getElementById('locBranchStatus');
  try {
    await saveLocationBranchItem({ locationId: locId, category: cat, title, description, imageUrl });
    state.locations = await fetchLocations();
    statusEl.textContent = `✅ Gemt for ${cat}`;
  } catch (err) {
    statusEl.textContent = `Fejl: ${err.message}`;
  }
}
