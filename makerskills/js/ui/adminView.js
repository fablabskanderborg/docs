import {
  DEFAULT_POINTS,
  DEFAULT_WORKSHOP_ID,
  DOMAIN_MAP,
  getCanonicalCategory,
  getLanguageMeta,
  getPairedCategory,
  matchesCategoryList,
  normalizeLang
} from '../config.js';
import { state, roles } from '../state.js';
import { getDateLocale, getDomainLabel, t, tf } from '../i18n.js';
import {
  compressImageToBlob,
  downloadCSV,
  esc,
  formatDurationCompact,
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
  createWorkshop,
  deleteActivityTemplate,
  deleteClassActivity,
  deleteLocationProfile,
  fetchActivityEnrollments,
  fetchActivityTemplates,
  fetchClassActivities,
  fetchManagedClasses,
  deleteSkill,
  fetchCatalog,
  fetchClassOverviewData,
  fetchEnrolledClasses,
  fetchFeedbackSummary,
  fetchGuideEvaluationSummary,
  fetchStudentGuideUsage,
  removeLocationBranchMachine,
  saveLocationBranchMachine,
  saveMachine,
  fetchLocations,
  fetchMentorshipHistory,
  fetchWorkshopsAndBranches,
  forkBranchToWorkshop,
  promoteSkillToOfficial,
  removeStudentFromClass,
  resetClassFrontDesk,
  saveActivityTemplate,
  saveClassActivity,
  saveLocationBranchItem,
  saveLocationProfile,
  setClassActivityPushed,
  setWorkshopBranchActive,
  staffRemoveActivityEnrollment,
  subscribeWorkshopToBranch,
  supabaseClient,
  teacherSetStudentSkill,
  unsubscribeWorkshopFromBranch,
  uploadLocationImage
} from '../api.js';
import {
  calculateGlobalTitle,
  getActiveLocation,
  getBranchLocalizedTitle,
  getLocationBranchMachines,
  getMachineById,
  getMachineRankInBranch,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending,
  resolveWorkshopSkills
} from '../engine/progression.js';
import { renderClassMolecularIntoContainer, renderMolecularIntoContainer } from './molecularView.js';
import { renderClassHexViewIntoContainer, renderHexViewIntoContainer } from './hexView.js';

let cbs = {};
let activeClassOverview = null;
let studentOverlayTab = 'tree';
let studentHistoryRange = 'all';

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
  if (!dateKey || dateKey === 'UNKNOWN') return t('admin_date_unknown');
  const todayKey = getTodayDateKey();
  const yesterdayKey = getOffsetDateKey(1);

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const formatted = dateObj.toLocaleDateString(getDateLocale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
  const cap = formatted.charAt(0).toUpperCase() + formatted.slice(1);

  if (dateKey === todayKey) return tf('admin_date_today_prefix', { date: cap });
  if (dateKey === yesterdayKey) return tf('admin_date_yesterday_prefix', { date: cap });
  return cap;
}

function formatClockTime(isoString) {
  if (!isoString) return '--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString(getDateLocale(), { hour: '2-digit', minute: '2-digit' });
}

function getSkillMetaMap(skillsList) {
  const map = new Map();
  skillsList.forEach((s) => map.set(s.id, s));
  return map;
}

function getLangSkillMetaMap() {
  const map = new Map();
  state.allSkills.forEach((s) => map.set(s.id, s));
  resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress).forEach((s) => map.set(s.id, s));
  return map;
}

function buildAchievedHistoryEntries(students, allowedSkills) {
  const skillMap = getSkillMetaMap(allowedSkills);
  const fallbackMap = getLangSkillMetaMap();
  const entries = [];

  students.forEach((stu) => {
    const prog = stu.progress || {};
    const compMap = stu.completedAt || {};
    const verMap = stu.verifiedBy || {};

    Object.keys(prog).forEach((skillId) => {
      if (!isSkillAchieved(prog, skillId)) return;
      const skill = skillMap.get(skillId);
      if (!skill) return;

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

  entries.sort((a, b) => b.timestampMs - a.timestampMs || a.studentName.localeCompare(b.studentName, getDateLocale()));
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
          <span>${esc(tf('admin_history_day_stats', { count: dayItems.length, pts: dayPoints }))}</span>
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

  document.getElementById('adminWorkshopSelect')?.addEventListener('change', async (e) => {
    if (typeof cbs.onWorkshopChanged === 'function') {
      await cbs.onWorkshopChanged(e.target.value);
    }
    await renderAdminContent();
  });
  document.getElementById('btnToggleNewWorkshop')?.addEventListener('click', () => {
    const form = document.getElementById('adminNewWorkshopForm');
    if (form) form.style.display = form.style.display === 'none' ? 'block' : 'none';
  });
  document.getElementById('btnCancelNewWorkshop')?.addEventListener('click', () => {
    const form = document.getElementById('adminNewWorkshopForm');
    if (form) form.style.display = 'none';
  });
  document.getElementById('adminNewWorkshopForm')?.addEventListener('submit', handleCreateWorkshop);
  document.getElementById('libFilterSelect')?.addEventListener('change', renderBranchLibraryList);
  document.getElementById('libSearchInput')?.addEventListener('input', renderBranchLibraryList);

  document.getElementById('btnOpenVisualEditorFromAdmin').addEventListener('click', () => {
    closeAdminModal();
    cbs.onOpenEditor();
  });
  document.getElementById('csvFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const lbl = document.getElementById('csvFileNameDisplay');
    if (lbl) lbl.textContent = file ? file.name : t('admin_no_file_chosen');
  });
  document.getElementById('btnUploadCsv').addEventListener('click', handleCsvUpload);
  document.getElementById('btnExportCsv').addEventListener('click', handleExportSkillsCsv);
  document.getElementById('btnExportFeedbackCsv').addEventListener('click', handleExportFeedbackCsv);

  document.getElementById('btnShowAllGlobal').addEventListener('click', () => setAllGlobalCats(true));
  document.getElementById('btnHideAllGlobal').addEventListener('click', () => setAllGlobalCats(false));
  document.getElementById('btnReloadSupabase').addEventListener('click', async () => {
    localStorage.removeItem('ms_allSkills');
    await cbs.onReloadAll();
    alert(t('admin_reloaded_alert'));
  });
  document.getElementById('btnClearCache').addEventListener('click', () => {
    if (confirm(t('admin_confirm_clear_cache'))) {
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
  document.getElementById('btnStudentViewGuides')?.addEventListener('click', () => {
    studentOverlayTab = 'guides';
    renderStudentTreeOverlay();
  });
  document.getElementById('btnRefreshGuideEval')?.addEventListener('click', renderGuideEvaluationPanel);
  wireGuideEvalFilterControls();
  document.getElementById('btnExportGuideEvalCsv')?.addEventListener('click', handleExportGuideEvaluationCsv);
  document.getElementById('btnNewCatalogMachine')?.addEventListener('click', handleCreateCatalogMachine);
  document.getElementById('btnAddLocBranchMachine')?.addEventListener('click', handleAddLocationBranchMachine);

  document.getElementById('btnCloseClassOverview').addEventListener('click', closeClassOverviewModal);
  document.getElementById('btnClassSelectPushMode')?.addEventListener('click', () => {
    if (!activeClassOverview || !roles.isStaff()) return;
    activeClassOverview.treeSelectionMode = !activeClassOverview.treeSelectionMode;
    if (!activeClassOverview.treeSelectionMode) {
      activeClassOverview.treeSelectedSkillIds.clear();
    }
    renderClassOverviewContent();
  });
  document.getElementById('btnClassViewTree').addEventListener('click', () => {
    if (!activeClassOverview) return;
    activeClassOverview.tab = 'tree';
    renderClassOverviewContent();
  });
  document.getElementById('btnClassViewActivities')?.addEventListener('click', () => {
    if (!activeClassOverview) return;
    activeClassOverview.tab = 'activities';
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
  document.getElementById('adminRoleSubtitle').textContent = tf('admin_logged_in_as', { role: t(`role_${state.role}`) });
  document.getElementById('adminOnlyEditorCard').style.display = roles.canEditOfficialTree() ? 'block' : 'none';
  const csvInput = document.getElementById('csvFileInput');
  const csvLbl = document.getElementById('csvFileNameDisplay');
  if (csvInput) csvInput.value = '';
  if (csvLbl) csvLbl.textContent = t('admin_no_file_chosen');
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
  const actEl = document.getElementById('classActivitiesView');
  if (actEl) actEl.innerHTML = '';
  const qpEl = document.getElementById('classTreeQuickPushBar');
  if (qpEl) { qpEl.style.display = 'none'; qpEl.innerHTML = ''; }
  activeClassOverview = null;
}

export function closeClassSkillMissingModal() {
  document.getElementById('classSkillMissingModal').style.display = 'none';
}

async function refreshWorkshopsState() {
  const wsData = await fetchWorkshopsAndBranches(state.user?.id || null);
  state.workshops = wsData.workshops;
  state.myWorkshopIds = wsData.myWorkshopIds;
  state.branches = wsData.branches;
  state.subscriptions = wsData.subscriptions;
  document.getElementById('adminOnlyEditorCard').style.display = roles.canEditOfficialTree() ? 'block' : 'none';
}

async function renderAdminContent() {
  const [locations] = await Promise.all([fetchLocations(), refreshWorkshopsState()]);
  state.locations = locations;
  renderWorkshopAndLibraryPanel();
  renderGlobalCategoryToggles();
  renderCustomSkillsForStaff();
  renderLocationAdminPanel();
  if (state.user) state.managedClasses = await fetchManagedClasses(state.user.id);
  await renderManagedClasses();
  await renderGuideEvaluationPanel();
  if (roles.isAdmin()) {
    await renderAdminStaffList();
  }
}

function renderWorkshopAndLibraryPanel() {
  const sel = document.getElementById('adminWorkshopSelect');
  if (sel) {
    sel.innerHTML = state.workshops
      .map((w) => {
        const isMine = roles.isAdmin() || state.myWorkshopIds.has(w.id);
        return `<option value="${esc(w.id)}">🏛️ ${esc(w.name)} (${esc(w.code)})${isMine ? '' : ' [Read-only]'}</option>`;
      })
      .join('');
    sel.value = state.activeWorkshopId;
  }
  renderBranchLibraryList();
}

async function handleCreateWorkshop(e) {
  e.preventDefault();
  const name = document.getElementById('newWorkshopNameInput').value.trim();
  const code = document.getElementById('newWorkshopCodeInput').value.trim().toUpperCase();
  const description = document.getElementById('newWorkshopDescInput').value.trim();
  if (!name || !code) return;

  try {
    const newWsId = await createWorkshop({ name, code, description, defaultLang: state.lang });
    document.getElementById('newWorkshopNameInput').value = '';
    document.getElementById('newWorkshopCodeInput').value = '';
    document.getElementById('newWorkshopDescInput').value = '';
    document.getElementById('adminNewWorkshopForm').style.display = 'none';

    await refreshWorkshopsState();
    if (typeof cbs.onWorkshopChanged === 'function') {
      await cbs.onWorkshopChanged(newWsId);
    }
    await renderAdminContent();
    alert(tf('admin_ws_created_alert', { name }));
  } catch (err) {
    alert(`${t('admin_err_create_ws')} ${err.message}`);
  }
}

function renderBranchLibraryList() {
  const container = document.getElementById('adminBranchLibraryList');
  if (!container) return;

  const filterMode = document.getElementById('libFilterSelect')?.value || 'all';
  const query = (document.getElementById('libSearchInput')?.value || '').trim().toLowerCase();

  const subsByBranch = new Map();
  state.subscriptions
    .filter((s) => s.workshopId === state.activeWorkshopId)
    .forEach((s) => subsByBranch.set(s.branchId, s));

  const skillsByBranch = new Map();
  state.allSkills.forEach((s) => {
    if (!s.branchId || s.archivedAt || !s.isOfficial) return;
    if (!skillsByBranch.has(s.branchId)) skillsByBranch.set(s.branchId, []);
    skillsByBranch.get(s.branchId).push(s);
  });

  const canEditWs = roles.canEditActiveWorkshop();

  const filtered = state.branches.filter((br) => {
    const sub = subsByBranch.get(br.id);
    const isOwned = br.workshopId === state.activeWorkshopId;
    if (filterMode === 'active' && !sub?.isActive) return false;
    if (filterMode === 'owned' && !isOwned) return false;

    if (query) {
      const allTitles = Object.values(br.translations || {}).map((tr) => tr.title.toLowerCase()).join(' ');
      const wsName = (br.workshopName || '').toLowerCase();
      if (!allTitles.includes(query) && !wsName.includes(query) && !(br.domain || '').toLowerCase().includes(query)) {
        return false;
      }
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('lib_empty'))}</span>`;
    return;
  }

  const branchNameById = new Map(state.branches.map((b) => [b.id, getBranchLocalizedTitle(b, state.lang)]));
  container.innerHTML = '';

  filtered.forEach((br) => {
    const sub = subsByBranch.get(br.id);
    const isOwned = br.workshopId === state.activeWorkshopId;
    const isSubscribed = !!sub && sub.subscriptionType === 'subscribed';
    const title = getBranchLocalizedTitle(br, state.lang);

    const brSkills = skillsByBranch.get(br.id) || [];
    const uniqueSkillIds = new Set(brSkills.map((s) => s.id));
    const totalUnique = uniqueSkillIds.size;

    const langsInBr = [...new Set([...Object.keys(br.translations || {}), ...brSkills.map((s) => s.lang)])];
    const langBadges = langsInBr
      .map((l) => {
        const meta = getLanguageMeta(l);
        const doneCount = new Set(brSkills.filter((s) => s.lang === l && s.shortDesc).map((s) => s.id)).size;
        const pct = totalUnique > 0 ? Math.round((doneCount / totalUnique) * 100) : 100;
        return `<span style="font-size:0.7rem; padding:1px 6px; border-radius:999px; background:var(--inner-bg); border:1px solid var(--inactive-border);">${meta.flag} ${pct}%</span>`;
      })
      .join(' ');

    const row = document.createElement('div');
    row.className = 'student-row';
    row.style.alignItems = 'flex-start';

    const statusBadge = isOwned
      ? `<span style="font-size:0.72rem; padding:1px 7px; border-radius:999px; background:var(--achieved-fill); color:var(--active-achieved); border:1px solid var(--active-achieved); font-weight:800;">${esc(t('ws_badge_owned'))}</span>`
      : isSubscribed
        ? `<span style="font-size:0.72rem; padding:1px 7px; border-radius:999px; background:var(--in-progress-fill); color:var(--in-progress-color); border:1px solid var(--in-progress-color); font-weight:800;">${esc(t('ws_badge_subscribed'))}</span>`
        : '';

    const forkedLine = br.forkedFromId && branchNameById.has(br.forkedFromId)
      ? ` • ${esc(tf('lib_forked_from', { ws: branchNameById.get(br.forkedFromId) }))}`
      : '';

    row.innerHTML = `
      <div style="flex:1; min-width:180px;">
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <strong>${esc(title)}</strong>
          ${statusBadge}
        </div>
        <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">
          ${esc(getDomainLabel(br.domain))} • ${esc(tf('lib_skills_count', { count: totalUnique }))} • ${esc(tf('lib_from_ws', { ws: br.workshopName }))}${forkedLine}
        </div>
        <div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:4px;">${langBadges}</div>
      </div>
    `;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; align-items:center;';

    if (sub && canEditWs) {
      const visLbl = document.createElement('label');
      visLbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; font-size:0.76rem; cursor:pointer; margin-right:4px;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.style.width = 'auto';
      cb.checked = sub.isActive;
      cb.addEventListener('change', async () => {
        try {
          await setWorkshopBranchActive(state.activeWorkshopId, br.id, cb.checked);
          await refreshWorkshopsState();
          cbs.onAppChanged();
        } catch (err) {
          alert(`${t('lib_err_sub')} ${err.message}`);
        }
      });
      visLbl.append(cb, document.createTextNode(t('lib_toggle_visible')));
      actions.appendChild(visLbl);
    }

    if (isOwned && canEditWs) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm btn-warning';
      editBtn.textContent = t('btn_edit');
      editBtn.addEventListener('click', () => {
        closeAdminModal();
        cbs.onOpenEditor(br.id);
      });
      actions.appendChild(editBtn);
    } else if (canEditWs) {
      const subBtn = document.createElement('button');
      subBtn.type = 'button';
      subBtn.className = `btn btn-sm ${isSubscribed ? 'btn-success' : 'btn-secondary'}`;
      subBtn.textContent = isSubscribed ? t('lib_btn_subscribed') : t('lib_btn_subscribe');
      subBtn.addEventListener('click', async () => {
        try {
          if (isSubscribed) {
            await unsubscribeWorkshopFromBranch(state.activeWorkshopId, br.id);
          } else {
            await subscribeWorkshopToBranch(state.activeWorkshopId, br.id, true);
          }
          await refreshWorkshopsState();
          renderBranchLibraryList();
          renderGlobalCategoryToggles();
          cbs.onAppChanged();
        } catch (err) {
          alert(`${t('lib_err_sub')} ${err.message}`);
        }
      });
      actions.appendChild(subBtn);

      const forkBtn = document.createElement('button');
      forkBtn.type = 'button';
      forkBtn.className = 'btn btn-sm';
      forkBtn.textContent = t('lib_btn_fork');
      forkBtn.addEventListener('click', async () => {
        forkBtn.disabled = true;
        forkBtn.textContent = t('lib_btn_forking');
        try {
          const newBranchId = await forkBranchToWorkshop(br.id, state.activeWorkshopId);
          const catalog = await fetchCatalog();
          state.allSkills = catalog.skills;
          state.levelThresholds = catalog.thresholds;
          state.skillConnections = catalog.connections;
          await refreshWorkshopsState();
          renderBranchLibraryList();
          renderGlobalCategoryToggles();
          cbs.onAppChanged();
          alert(tf('lib_forked_alert', { title }));
          closeAdminModal();
          cbs.onOpenEditor(newBranchId);
        } catch (err) {
          alert(`${t('lib_err_fork')} ${err.message}`);
        } finally {
          forkBtn.disabled = false;
          forkBtn.textContent = t('lib_btn_fork');
        }
      });
      actions.appendChild(forkBtn);
    }

    row.appendChild(actions);
    container.appendChild(row);
  });
}

function getActiveWorkshopSkills() {
  return resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);
}

function renderGlobalCategoryToggles() {
  const container = document.getElementById('adminCategoryList');
  container.innerHTML = '';
  const wsSkills = getActiveWorkshopSkills();
  const cats = sortCategoriesConsistently([...new Set(wsSkills.map((s) => s.cat))]);

  const byDom = {};
  cats.forEach((c) => {
    const sample = wsSkills.find((s) => s.cat === c);
    const dom = sample?.domain || DOMAIN_MAP[c] || '💻 Software';
    if (!byDom[dom]) byDom[dom] = [];
    byDom[dom].push(c);
  });

  Object.entries(byDom).forEach(([dom, domCats]) => {
    const box = document.createElement('div');
    box.className = 'domain-group-box';
    box.innerHTML = `<div class="domain-group-header"><span>${esc(getDomainLabel(dom))}</span></div>`;
    const list = document.createElement('div');
    list.className = 'domain-group-items';

    domCats.forEach((cat) => {
      const sample = wsSkills.find((s) => s.cat === cat);
      const branchId = sample?.branchId || null;
      const canonical = getCanonicalCategory(cat);
      const label = document.createElement('label');
      label.style.cssText = 'display:flex; gap:8px; align-items:center; font-size:0.86rem; cursor:pointer;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !matchesCategoryList(state.hiddenCats, cat) && !(branchId && state.hiddenBranchIds.includes(branchId));
      cb.addEventListener('change', () => {
        if (cb.checked) {
          state.hiddenCats = state.hiddenCats.filter((x) => getCanonicalCategory(x) !== canonical);
          if (branchId) state.hiddenBranchIds = state.hiddenBranchIds.filter((id) => id !== branchId);
        } else {
          if (!matchesCategoryList(state.hiddenCats, cat)) state.hiddenCats.push(canonical);
          if (branchId && !state.hiddenBranchIds.includes(branchId)) state.hiddenBranchIds.push(branchId);
        }
        localStorage.setItem('ms_hiddenCats', JSON.stringify(state.hiddenCats));
        localStorage.setItem('ms_hiddenBranchIds', JSON.stringify(state.hiddenBranchIds));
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
  const wsSkills = getActiveWorkshopSkills();
  const cats = [...new Set(wsSkills.map((s) => getCanonicalCategory(s.cat)))];
  const branchIds = [...new Set(wsSkills.map((s) => s.branchId).filter(Boolean))];
  state.hiddenCats = showAll ? [] : cats;
  state.hiddenBranchIds = showAll ? [] : branchIds;
  localStorage.setItem('ms_hiddenCats', JSON.stringify(state.hiddenCats));
  localStorage.setItem('ms_hiddenBranchIds', JSON.stringify(state.hiddenBranchIds));
  renderGlobalCategoryToggles();
  cbs.onAppChanged();
}

function renderCustomSkillsForStaff() {
  const container = document.getElementById('adminCustomSkillsList');
  const customSkills = state.allSkills.filter((s) => !s.isOfficial && !s.archivedAt && (s.lang || 'da') === state.lang);

  if (customSkills.length === 0) {
    container.innerHTML = `<span style="font-size:0.84rem; color:var(--text-muted);">${esc(t('admin_no_custom_skills'))}</span>`;
    return;
  }

  container.innerHTML = '';
  customSkills.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'student-row';
    row.innerHTML = `
      <div>
        <strong>★ ${esc(s.shortDesc)}</strong>
        <span style="font-size:0.78rem; color:var(--text-muted);">(${esc(s.cat)} • ${esc(t('lvl_prefix'))}${s.level} • ${s.points} pt)</span><br>
        <span style="font-size:0.8rem; color:var(--text-muted);">${esc(s.fullDesc)}</span>
      </div>
    `;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';

    if (roles.isAdmin()) {
      const promoteBtn = document.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.className = 'btn btn-sm btn-success';
      promoteBtn.textContent = t('admin_btn_promote_official');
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
      delBtn.textContent = t('admin_btn_delete');
      delBtn.addEventListener('click', async () => {
        if (!confirm(tf('ve_confirm_delete', { title: s.shortDesc }))) return;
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
    container.innerHTML = `<span style="font-size:0.84rem; color:var(--text-muted);">${esc(t('admin_no_classes'))}</span>`;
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
        <span style="font-size:0.78rem; color:var(--text-muted);">${esc(tf('admin_class_code_students', { code: cls.invite_code, count: cls.class_members?.[0]?.count || 0 }))}</span>
      </div>
    `;

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';

    const overviewBtn = document.createElement('button');
    overviewBtn.type = 'button';
    overviewBtn.className = 'btn btn-sm';
    overviewBtn.textContent = t('admin_btn_class_overview');
    overviewBtn.addEventListener('click', () => openClassOverviewModal(cls, 'tree'));

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'btn btn-sm btn-success';
    todayBtn.textContent = t('admin_btn_today_history');
    todayBtn.addEventListener('click', () => openClassOverviewModal(cls, 'history'));

    const valBtn = document.createElement('button');
    valBtn.type = 'button';
    valBtn.className = `btn btn-sm ${reqVal ? 'btn-pending' : 'btn-secondary'}`;
    valBtn.textContent = reqVal ? t('admin_val_on') : t('admin_val_off');
    valBtn.addEventListener('click', async () => {
      await supabaseClient.from('classes').update({ require_validation: !reqVal }).eq('id', cls.id);
      state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
      renderManagedClasses();
      cbs.onAppChanged();
    });

    const locSel = document.createElement('select');
    locSel.style.cssText = 'width:auto; min-height:36px; padding:4px 8px; font-size:0.78rem;';
    locSel.title = t('admin_loc_select_title');
    locSel.innerHTML = `<option value="">${esc(t('admin_loc_none_inline'))}</option>` +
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
    catBtn.textContent = t('admin_btn_branches');
    catBtn.addEventListener('click', () => openClassCategoriesPanel(cls));

    const stuBtn = document.createElement('button');
    stuBtn.type = 'button';
    stuBtn.className = 'btn btn-sm btn-secondary';
    stuBtn.textContent = t('admin_btn_show_students');
    stuBtn.addEventListener('click', () => viewClassProgress(cls));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = t('admin_btn_delete_plain');
    delBtn.addEventListener('click', async () => {
      if (!confirm(tf('admin_confirm_delete_class', { name: cls.name }))) return;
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
    workshop_id: state.activeWorkshopId || DEFAULT_WORKSHOP_ID,
    require_validation: reqVal,
    location_id: locId
  });
  if (error) return alert(`${t('admin_err_create_class')} ${error.message}`);

  nameInput.value = '';
  document.getElementById('newClassRequireValidation').checked = false;
  await renderManagedClasses();
}

function openClassCategoriesPanel(cls) {
  state.editingClassId = cls.id;
  document.getElementById('adminStudentProgressView').style.display = 'none';
  document.getElementById('classCategoriesTitle').textContent = tf('admin_branches_for_class', { name: cls.name });
  const container = document.getElementById('classCategoriesCheckboxes');
  container.innerHTML = '';

  const wsId = cls.workshop_id || state.activeWorkshopId || DEFAULT_WORKSHOP_ID;
  const wsSkills = resolveWorkshopSkills(wsId, state.lang, state.userProgress);
  const cats = sortCategoriesConsistently([...new Set(wsSkills.map((s) => s.cat))]);

  const hasBranchIds = Array.isArray(cls.active_branch_ids) && cls.active_branch_ids.length > 0;
  const hasCats = Array.isArray(cls.active_categories) && cls.active_categories.length > 0;
  const allSelected = !hasBranchIds && !hasCats;

  cats.forEach((cat) => {
    const sample = wsSkills.find((s) => s.cat === cat);
    const branchId = sample?.branchId || '';
    const lbl = document.createElement('label');
    lbl.style.cssText = 'display:flex; gap:8px; padding:4px 0; align-items:center; cursor:pointer;';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'class-cat-checkbox';
    cb.value = getCanonicalCategory(cat);
    cb.dataset.branchId = branchId;
    cb.checked =
      allSelected ||
      (hasBranchIds && branchId && cls.active_branch_ids.includes(branchId)) ||
      (hasCats && matchesCategoryList(cls.active_categories, cat));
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
  const allBoxes = Array.from(document.querySelectorAll('.class-cat-checkbox'));
  const checkedBoxes = allBoxes.filter((cb) => cb.checked);
  const isAll = checkedBoxes.length === allBoxes.length;

  const toSaveCats = isAll ? null : checkedBoxes.map((cb) => cb.value);
  const toSaveBranchIds = isAll ? null : checkedBoxes.map((cb) => cb.dataset.branchId).filter(Boolean);

  const { error } = await supabaseClient
    .from('classes')
    .update({
      active_categories: toSaveCats,
      active_branch_ids: toSaveBranchIds && toSaveBranchIds.length ? toSaveBranchIds : null
    })
    .eq('id', state.editingClassId);
  if (error) return alert(`${t('err_prefix')} ${error.message}`);

  document.getElementById('adminClassCategoriesView').style.display = 'none';
  state.editingClassId = null;
  state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
  await renderManagedClasses();
  cbs.onAppChanged();
}

function getSkillsForClass(cls) {
  const wsId = cls.workshop_id || state.activeWorkshopId || DEFAULT_WORKSHOP_ID;
  let classSkills = resolveWorkshopSkills(wsId, state.lang, state.userProgress);
  if (Array.isArray(cls.active_branch_ids) && cls.active_branch_ids.length > 0) {
    const allowed = new Set(cls.active_branch_ids);
    classSkills = classSkills.filter((s) => s.branchId && allowed.has(s.branchId));
  } else if (Array.isArray(cls.active_categories) && cls.active_categories.length > 0) {
    const allowedIds = new Set(
      state.allSkills.filter((s) => matchesCategoryList(cls.active_categories, s.cat)).map((s) => s.id)
    );
    classSkills = classSkills.filter((s) => allowedIds.has(s.id));
  }
  return classSkills;
}

async function viewClassProgress(cls) {
  document.getElementById('adminClassCategoriesView').style.display = 'none';
  document.getElementById('progressClassTitle').textContent = tf('admin_students_on_class_named', { name: cls.name });
  const list = document.getElementById('studentProgressList');
  list.textContent = t('admin_fetching_students');
  document.getElementById('adminStudentProgressView').style.display = 'block';

  try {
    const { students } = await fetchClassOverviewData(cls.id);
    if (!students.length) {
      list.innerHTML = `<span style="color:var(--text-muted);">${esc(t('admin_no_students_yet'))}</span>`;
      return;
    }

    const classSkills = getSkillsForClass(cls);
    const wsSkills = resolveWorkshopSkills(cls.workshop_id || state.activeWorkshopId, state.lang, state.userProgress);

    list.innerHTML = '';
    students.forEach((stu) => {
      const done = classSkills.filter((s) => isSkillAchieved(stu.progress, s.id)).length;
      const pending = classSkills.filter((s) => isSkillPending(stu.progress, s.id)).length;
      const todayCount = countTodayForStudent(stu, classSkills);
      const title = calculateGlobalTitle(wsSkills, stu.progress);

      const row = document.createElement('div');
      row.className = 'student-row';
      row.innerHTML = `
        <div>
          <strong>${esc(stu.name)}</strong>
          ${todayCount > 0 ? `<span class="today-pill-badge">✨ ${todayCount} ${esc(t('today_short'))}</span>` : ''}
          ${pending > 0 ? `<span style="margin-left:6px; background:var(--pending-btn-bg); color:#fff; padding:2px 8px; border-radius:999px; font-size:0.74rem;">${esc(tf('admin_pending_badge', { count: pending }))}</span>` : ''}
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
      histBtn.textContent = t('admin_btn_history');
      histBtn.addEventListener('click', () => openStu('history'));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-sm btn-danger';
      removeBtn.textContent = t('admin_btn_remove');
      removeBtn.title = tf('admin_remove_student_title', { name: stu.name });
      removeBtn.addEventListener('click', async () => {
        if (!confirm(tf('admin_confirm_remove_student', { student: stu.name, cls: cls.name }))) return;
        try {
          await removeStudentFromClass(cls.id, stu.id);
          if (state.user && stu.id === state.user.id) {
            state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
          }
          await renderManagedClasses();
          await viewClassProgress(cls);
          cbs.onAppChanged();
        } catch (err) {
          alert(`${t('admin_err_remove_student')} ${err.message}`);
        }
      });

      right.append(viewBtn, histBtn, removeBtn);
      row.appendChild(right);
      list.appendChild(row);
    });
  } catch (err) {
    list.innerHTML = `<span style="color:var(--exception-red);">${esc(t('admin_err_fetch_students'))} ${esc(err.message)}</span>`;
  }
}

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

export async function openClassOverviewModal(cls, initialTab = 'tree') {
  const modal = document.getElementById('classOverviewModal');
  const grid = document.getElementById('classOverviewGrid');
  const hist = document.getElementById('classHistoryView');
  const actView = document.getElementById('classActivitiesView');
  const qpBar = document.getElementById('classTreeQuickPushBar');
  document.getElementById('classOverviewTitle').textContent = cls.name;
  document.getElementById('classOverviewSubtitle').textContent = t('admin_fetching_class_data');
  grid.innerHTML = '';
  hist.innerHTML = '';
  if (actView) actView.innerHTML = '';
  if (qpBar) { qpBar.style.display = 'none'; qpBar.innerHTML = ''; }
  modal.style.display = 'flex';

  try {
    const [{ students }, activitiesRes, templates] = await Promise.all([
      fetchClassOverviewData(cls.id),
      fetchClassActivities(cls.id)
        .then((rows) => ({ rows, error: null }))
        .catch((err) => ({ rows: [], error: err.message })),
      fetchActivityTemplates().catch(() => [])
    ]);

    const enrollments = await fetchActivityEnrollments(activitiesRes.rows.map((a) => a.id)).catch(() => []);
    state.activityTemplates = templates;

    const classSkills = getSkillsForClass(cls);
    const stats = buildClassStats(classSkills, students);

    activeClassOverview = {
      cls,
      skills: classSkills,
      stats,
      activities: activitiesRes.rows,
      enrollments,
      templates,
      activitiesError: activitiesRes.error,

      // Forløbseditor & bibliotek i fanen "Forløb & Front Desk"
      activityFormOpen: false,
      libraryOpen: false,
      librarySearch: '',
      editingActivityId: null,
      draftTemplateId: null,
      draftTitle: '',
      draftDesc: '',
      draftSkillIds: new Set(),
      draftMode: 'all',
      draftTargetUserIds: new Set(),
      draftMaxParticipants: '8',
      draftSaveToLibrary: true,
      skillSearch: '',
      skillBranchFilter: '',

      // Markér & Push direkte i Holdtræ
      treeSelectionMode: false,
      treeSelectedSkillIds: new Set(),
      qpMode: 'selected',
      qpTargetUserIds: new Set(),
      qpMaxParticipants: '8',
      qpTitle: '',
      qpDesc: '',
      qpSaveToLibrary: false,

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
    document.getElementById('classOverviewSubtitle').textContent = `${t('err_prefix')} ${err.message}`;
  }
}

function renderClassOverviewContent() {
  if (!activeClassOverview) return;
  const { skills, stats, tab, activities, treeSelectionMode, treeSelectedSkillIds } = activeClassOverview;
  const grid = document.getElementById('classOverviewGrid');
  const hist = document.getElementById('classHistoryView');
  const actView = document.getElementById('classActivitiesView');
  const legend = document.getElementById('classOverviewLegend');
  const selectModeBtn = document.getElementById('btnClassSelectPushMode');
  const qpBar = document.getElementById('classTreeQuickPushBar');

  const allEntries = buildAchievedHistoryEntries(stats.students, skills);
  const todayKey = getTodayDateKey();
  const todayCount = allEntries.filter((e) => e.dateKey === todayKey).length;
  document.getElementById('classTodayCount').textContent = String(todayCount);

  const pushedActsCount = (activities || []).filter((a) => a.isPushed).length;
  const actCountEl = document.getElementById('classActiveActivitiesCount');
  if (actCountEl) actCountEl.textContent = String(pushedActsCount);

  document.getElementById('btnClassViewTree').setAttribute('aria-pressed', String(tab === 'tree'));
  document.getElementById('btnClassViewActivities')?.setAttribute('aria-pressed', String(tab === 'activities'));
  document.getElementById('btnClassViewHistory').setAttribute('aria-pressed', String(tab === 'history'));
  legend.style.display = tab === 'tree' ? 'flex' : 'none';

  if (selectModeBtn) {
    const showBtn = tab === 'tree' && roles.isStaff();
    selectModeBtn.style.display = showBtn ? 'inline-flex' : 'none';
    if (showBtn) {
      selectModeBtn.className = `btn btn-sm ${treeSelectionMode ? 'btn-success' : 'btn-warning'}`;
      selectModeBtn.textContent = treeSelectionMode
        ? tf('class_btn_select_push_active', { count: treeSelectedSkillIds.size })
        : t('class_btn_select_push');
    }
  }

  const allCompletedSkills = skills.filter(
    (s) => stats.totalStudents > 0 && (stats.bySkill[s.id]?.achieved.length || 0) === stats.totalStudents
  ).length;

  document.getElementById('classOverviewSubtitle').textContent = tf('admin_class_overview_sub', {
    students: stats.totalStudents,
    today: todayCount,
    done: allCompletedSkills,
    total: skills.length
  });

  if (tab === 'history') {
    grid.style.display = 'none';
    if (actView) actView.style.display = 'none';
    if (qpBar) qpBar.style.display = 'none';
    hist.style.display = 'flex';
    renderClassHistoryPanel(hist, allEntries);
  } else if (tab === 'activities' && actView) {
    grid.style.display = 'none';
    hist.style.display = 'none';
    if (qpBar) qpBar.style.display = 'none';
    actView.style.display = 'flex';
    renderClassActivitiesPanel(actView);
  } else {
    hist.style.display = 'none';
    if (actView) actView.style.display = 'none';
    grid.style.display = 'flex';
    renderClassTreeQuickPushBar();
    renderClassOverviewTree();
  }
}

function getMissingStudentIdsForSkillSet(ov, skillIdSet) {
  const missingIds = new Set();
  if (!ov || !skillIdSet || skillIdSet.size === 0) return missingIds;
  skillIdSet.forEach((sid) => {
    const stat = ov.stats.bySkill[sid];
    (stat?.missing || []).forEach((stu) => missingIds.add(stu.id));
  });
  return missingIds;
}

function renderClassTreeQuickPushBar() {
  const bar = document.getElementById('classTreeQuickPushBar');
  const ov = activeClassOverview;
  if (!bar || !ov || !ov.treeSelectionMode || !roles.isStaff()) {
    if (bar) { bar.style.display = 'none'; bar.innerHTML = ''; }
    return;
  }

  bar.style.display = 'flex';
  const skillMap = getSkillMetaMap(ov.skills);
  const selectedIds = Array.from(ov.treeSelectedSkillIds);
  const missingIds = getMissingStudentIdsForSkillSet(ov, ov.treeSelectedSkillIds);

  if (selectedIds.length === 0) {
    bar.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:10px; flex-wrap:wrap;">
        <span style="font-size:0.84rem; color:var(--text-main); font-weight:700;">🎯 ${esc(t('class_qp_hint'))}</span>
        <button type="button" class="btn btn-sm btn-secondary" id="btnQpExitMode">${esc(t('cancel'))}</button>
      </div>
    `;
    bar.querySelector('#btnQpExitMode')?.addEventListener('click', () => {
      ov.treeSelectionMode = false;
      renderClassOverviewContent();
    });
    return;
  }

  const chipsHtml = selectedIds
    .map((sid) => {
      const sk = skillMap.get(sid);
      return `<span class="activity-skill-chip selected"><strong>${esc(sk?.shortDesc || sid)}</strong> <button type="button" class="activity-chip-remove qp-rm-skill" data-sid="${esc(sid)}">✕</button></span>`;
    })
    .join('');

  const modeButtons = [
    ['all', t('act_mode_all')],
    ['selected', t('act_mode_selected')],
    ['signup', t('act_mode_signup')]
  ];

  const studentsHtml = ov.stats.students
    .map((stu) => {
      const checked = ov.qpTargetUserIds.has(stu.id);
      const isMissing = missingIds.has(stu.id);
      return `
        <label class="activity-picker-item ${checked ? 'checked' : ''}">
          <input type="checkbox" class="qp-stu-cb" value="${esc(stu.id)}" ${checked ? 'checked' : ''}>
          <span>${esc(stu.name)}${isMissing ? ' <small style="color:var(--in-progress-color);">(mangler)</small>' : ''}</span>
        </label>
      `;
    })
    .join('');

  bar.innerHTML = `
    <div class="qp-row-top">
      <strong style="color:var(--accent-primary); font-size:0.88rem;">🎯 ${esc(tf('class_qp_selected', { count: selectedIds.length }))}</strong>
      <div class="activity-skills-chips" style="flex:1;">${chipsHtml}</div>
      <button type="button" class="btn btn-sm btn-secondary" id="btnQpClear">${esc(t('class_qp_btn_clear'))}</button>
    </div>

    <div class="qp-row-controls">
      <div class="fb-pill-row" style="margin:0;">
        ${modeButtons.map(([val, lbl]) => `<button type="button" class="fb-pill-btn qp-mode-btn" data-mode="${val}" aria-pressed="${String(ov.qpMode === val)}">${esc(lbl)}</button>`).join('')}
      </div>
      <input type="text" id="qpTitleInput" value="${esc(ov.qpTitle)}" placeholder="${esc(t('class_qp_title_ph'))}" style="flex:1; min-width:170px;">
      <input type="text" id="qpDescInput" value="${esc(ov.qpDesc)}" placeholder="${esc(t('class_qp_desc_ph'))}" style="flex:1; min-width:170px;">
      ${ov.qpMode === 'signup' ? `
        <label style="display:inline-flex; align-items:center; gap:6px; font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">
          <span>Max:</span>
          <input type="number" id="qpMaxInput" min="1" max="200" value="${esc(ov.qpMaxParticipants)}" placeholder="${esc(t('act_ph_max_part'))}" style="width:68px; text-align:center;">
        </label>
      ` : ''}
      <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.78rem; color:var(--text-muted); cursor:pointer;">
        <input type="checkbox" id="qpSaveLibCb" style="width:auto;" ${ov.qpSaveToLibrary ? 'checked' : ''}>
        <span>${esc(t('act_btn_save_to_lib'))}</span>
      </label>
      <button type="button" class="btn btn-sm btn-success" id="btnQpPushNow">${esc(t('class_qp_btn_push'))}</button>
    </div>

    ${ov.qpMode === 'selected' ? `
      <div class="qp-students-box">
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
          <strong style="font-size:0.78rem; color:var(--text-main);">${esc(tf('act_lbl_targets', { count: ov.qpTargetUserIds.size }))}</strong>
          <button type="button" class="btn btn-sm btn-secondary" id="btnQpSelectMissing" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(tf('act_btn_select_missing', { count: missingIds.size }))}</button>
          <button type="button" class="btn btn-sm btn-secondary" id="btnQpSelectAllStu" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(t('act_btn_select_all'))}</button>
          <button type="button" class="btn btn-sm btn-secondary" id="btnQpSelectNoneStu" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(t('act_btn_select_none'))}</button>
        </div>
        <div class="activity-picker-items">${studentsHtml || `<span style="font-size:0.78rem; color:var(--text-muted);">${esc(t('no_students_enrolled'))}</span>`}</div>
      </div>
    ` : ''}
  `;

  bar.querySelectorAll('.qp-rm-skill').forEach((btn) => {
    btn.addEventListener('click', () => {
      ov.treeSelectedSkillIds.delete(btn.dataset.sid);
      renderClassOverviewContent();
    });
  });

  bar.querySelector('#btnQpClear')?.addEventListener('click', () => {
    ov.treeSelectedSkillIds.clear();
    renderClassOverviewContent();
  });

  bar.querySelectorAll('.qp-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ov.qpMode = btn.dataset.mode;
      renderClassTreeQuickPushBar();
    });
  });

  bar.querySelector('#qpTitleInput')?.addEventListener('input', (e) => { ov.qpTitle = e.target.value; });
  bar.querySelector('#qpDescInput')?.addEventListener('input', (e) => { ov.qpDesc = e.target.value; });
  bar.querySelector('#qpMaxInput')?.addEventListener('input', (e) => { ov.qpMaxParticipants = e.target.value; });
  bar.querySelector('#qpSaveLibCb')?.addEventListener('change', (e) => { ov.qpSaveToLibrary = !!e.target.checked; });

  bar.querySelectorAll('.qp-stu-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (cb.checked) ov.qpTargetUserIds.add(cb.value);
      else ov.qpTargetUserIds.delete(cb.value);
      renderClassTreeQuickPushBar();
    });
  });

  bar.querySelector('#btnQpSelectMissing')?.addEventListener('click', () => {
    ov.qpTargetUserIds = new Set(missingIds);
    renderClassTreeQuickPushBar();
  });
  bar.querySelector('#btnQpSelectAllStu')?.addEventListener('click', () => {
    ov.qpTargetUserIds = new Set(ov.stats.students.map((s) => s.id));
    renderClassTreeQuickPushBar();
  });
  bar.querySelector('#btnQpSelectNoneStu')?.addEventListener('click', () => {
    ov.qpTargetUserIds.clear();
    renderClassTreeQuickPushBar();
  });

  bar.querySelector('#btnQpPushNow')?.addEventListener('click', async () => {
    if (ov.treeSelectedSkillIds.size === 0) return;
    if (ov.qpMode === 'selected' && ov.qpTargetUserIds.size === 0) {
      return alert(t('act_alert_targets_req'));
    }

    const chosenSkills = Array.from(ov.treeSelectedSkillIds);
    const autoTitle = chosenSkills
      .slice(0, 3)
      .map((sid) => skillMap.get(sid)?.shortDesc || sid)
      .join(' + ') + (chosenSkills.length > 3 ? ` (+${chosenSkills.length - 3})` : '');
    const finalTitle = (ov.qpTitle || '').trim() || autoTitle;

    try {
      await saveClassActivity({
        classId: ov.cls.id,
        title: finalTitle,
        description: ov.qpDesc || '',
        skillIds: chosenSkills,
        assignmentMode: ov.qpMode,
        targetUserIds: ov.qpMode === 'selected' ? Array.from(ov.qpTargetUserIds) : [],
        maxParticipants: ov.qpMode === 'signup' ? ov.qpMaxParticipants : null,
        saveToLibrary: ov.qpSaveToLibrary,
        isPushed: true
      });
      ov.treeSelectedSkillIds.clear();
      ov.qpTargetUserIds.clear();
      ov.qpTitle = '';
      ov.qpDesc = '';
      ov.treeSelectionMode = false;
      await reloadActiveClassActivitiesAndNotify();
      alert(tf('class_qp_pushed_alert', { count: chosenSkills.length }));
    } catch (err) {
      alert(`${t('err_prefix')} ${err.message}`);
    }
  });
}

function renderClassOverviewTree() {
  if (!activeClassOverview) return;
  const ov = activeClassOverview;
  const { cls, skills, stats, expandedDomains, expandedCategories, treeSelectionMode, treeSelectedSkillIds } = ov;
  const grid = document.getElementById('classOverviewGrid');

  const handleTreeSkillClick = (skill) => {
    if (treeSelectionMode && roles.isStaff()) {
      if (treeSelectedSkillIds.has(skill.id)) {
        treeSelectedSkillIds.delete(skill.id);
      } else {
        treeSelectedSkillIds.add(skill.id);
        if (ov.qpMode === 'selected' && ov.qpTargetUserIds.size === 0) {
          // Hjælpsom standard: forvælg automatisk manglende elever første gang
          const missing = stats.bySkill[skill.id]?.missing || [];
          missing.forEach((stu) => ov.qpTargetUserIds.add(stu.id));
        }
      }
      renderClassOverviewContent();
      return;
    }
    openClassSkillMissingModal(skill);
  };

  if (state.treeStyle === 'hex') {
    renderClassHexViewIntoContainer(grid, skills, stats, {
      onSelectSkill: handleTreeSkillClick,
      onRequestRender: renderClassOverviewContent,
      selectionMode: treeSelectionMode,
      selectedSkillIds: treeSelectedSkillIds
    });
  } else {
    renderClassMolecularIntoContainer(grid, skills, stats, {
      className: cls.name,
      expandedDomains,
      expandedCategories,
      onSelectSkill: handleTreeSkillClick,
      onRequestRender: renderClassOverviewContent,
      selectionMode: treeSelectionMode,
      selectedSkillIds: treeSelectedSkillIds
    });
  }

  refreshIcons();
}

async function reloadActiveClassActivitiesAndNotify() {
  if (!activeClassOverview) return;
  try {
    const [acts, templates] = await Promise.all([
      fetchClassActivities(activeClassOverview.cls.id),
      fetchActivityTemplates().catch(() => activeClassOverview.templates || [])
    ]);
    const enrollments = await fetchActivityEnrollments(acts.map((a) => a.id)).catch(() => []);
    activeClassOverview.activities = acts;
    activeClassOverview.enrollments = enrollments;
    activeClassOverview.templates = templates;
    state.activityTemplates = templates;
    activeClassOverview.activitiesError = null;
  } catch (err) {
    activeClassOverview.activitiesError = err.message;
  }
  renderClassOverviewContent();
  if (typeof cbs.onActivitiesChanged === 'function') {
    await cbs.onActivitiesChanged();
  }
}

function renderClassActivitiesPanel(container) {
  const ov = activeClassOverview;
  if (!ov) return;

  const canManage = roles.isStaff();
  const activities = ov.activities || [];
  const enrollments = ov.enrollments || [];
  const pushedActs = activities.filter((a) => a.isPushed);
  const pushedUniqueSkills = new Set();
  pushedActs.forEach((a) => a.skillIds.forEach((id) => pushedUniqueSkills.add(id)));

  const skillMap = getSkillMetaMap(ov.skills);
  const fallbackMap = getLangSkillMetaMap();
  const resolveSkill = (id) => skillMap.get(id) || fallbackMap.get(id) || null;
  const studentNameMap = new Map(ov.stats.students.map((s) => [s.id, s.name]));
  const branches = sortCategoriesConsistently([...new Set(ov.skills.map((s) => s.cat))]);

  const statusText = pushedActs.length > 0
    ? tf('act_frontdesk_status_active', { count: pushedUniqueSkills.size, acts: pushedActs.length })
    : t('act_frontdesk_status_none');

  container.innerHTML = `
    <div class="history-toolbar">
      <div class="history-filter-row" style="align-items:center;">
        <div style="font-size:0.86rem; font-weight:700; color:${pushedActs.length > 0 ? 'var(--active-achieved)' : 'var(--text-muted)'};">
          ${esc(statusText)}
        </div>
        ${canManage ? `
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-secondary" id="btnToggleActivityLibrary">${esc(t('act_btn_library'))} (${(ov.templates || []).length})</button>
            ${pushedActs.length > 0 ? `<button type="button" class="btn btn-sm btn-danger" id="btnResetClassFrontDesk">${esc(t('act_btn_reset_frontdesk'))}</button>` : ''}
            <button type="button" class="btn btn-sm" id="btnToggleActivityForm">${esc(t('act_btn_new'))}</button>
          </div>
        ` : ''}
      </div>
      ${ov.activitiesError ? `<div style="margin-top:8px; padding:8px 10px; border-radius:6px; background:var(--exception-fill); color:var(--exception-red); font-size:0.82rem; font-weight:700;">${esc(ov.activitiesError)}</div>` : ''}
    </div>

    <div id="classActivityLibraryWrap" style="display:${ov.libraryOpen && canManage ? 'block' : 'none'};"></div>
    <div id="classActivityEditorWrap" style="display:${ov.activityFormOpen && canManage ? 'block' : 'none'};"></div>
    <div id="classActivitiesListWrap" class="activities-card-list"></div>
  `;

  container.querySelector('#btnResetClassFrontDesk')?.addEventListener('click', async () => {
    if (!confirm(t('act_confirm_reset_frontdesk'))) return;
    try {
      await resetClassFrontDesk(ov.cls.id);
      await reloadActiveClassActivitiesAndNotify();
    } catch (err) {
      alert(`${t('err_prefix')} ${err.message}`);
    }
  });

  container.querySelector('#btnToggleActivityLibrary')?.addEventListener('click', () => {
    ov.libraryOpen = !ov.libraryOpen;
    if (ov.libraryOpen) ov.activityFormOpen = false;
    renderClassActivitiesPanel(container);
  });

  container.querySelector('#btnToggleActivityForm')?.addEventListener('click', () => {
    if (ov.activityFormOpen && !ov.editingActivityId) {
      ov.activityFormOpen = false;
    } else {
      ov.activityFormOpen = true;
      ov.libraryOpen = false;
      ov.editingActivityId = null;
      ov.draftTemplateId = null;
      ov.draftTitle = '';
      ov.draftDesc = '';
      ov.draftSkillIds = new Set();
      ov.draftMode = 'all';
      ov.draftTargetUserIds = new Set();
      ov.draftMaxParticipants = '8';
      ov.draftSaveToLibrary = true;
      ov.skillSearch = '';
      ov.skillBranchFilter = '';
    }
    renderClassActivitiesPanel(container);
  });

  const libWrap = container.querySelector('#classActivityLibraryWrap');
  if (ov.libraryOpen && canManage && libWrap) {
    renderActivityLibraryBrowser(libWrap, ov, resolveSkill, () => renderClassActivitiesPanel(container));
  }

  const editorWrap = container.querySelector('#classActivityEditorWrap');
  if (ov.activityFormOpen && canManage && editorWrap) {
    renderActivityEditorForm(editorWrap, ov, branches, resolveSkill, () => renderClassActivitiesPanel(container));
  }

  const listWrap = container.querySelector('#classActivitiesListWrap');
  if (!activities.length) {
    listWrap.innerHTML = `<div class="history-empty">${esc(t('act_empty'))}</div>`;
    return;
  }

  listWrap.innerHTML = '';
  activities.forEach((act) => {
    const actEnrollments = enrollments.filter((e) => e.activityId === act.id);
    const activeEnr = actEnrollments.filter((e) => !e.completedAt);
    const doneEnr = actEnrollments.filter((e) => !!e.completedAt);

    let modeBadgeText = t('act_badge_mode_all');
    if (act.assignmentMode === 'selected') {
      modeBadgeText = tf('act_badge_mode_selected', { count: act.targetUserIds.length });
    } else if (act.assignmentMode === 'signup') {
      modeBadgeText = act.maxParticipants
        ? tf('act_badge_mode_signup', { active: activeEnr.length, max: act.maxParticipants })
        : tf('act_badge_mode_signup_unlimited', { active: activeEnr.length });
    }

    const card = document.createElement('section');
    card.className = `activity-card ${act.isPushed ? 'is-pushed' : ''}`;

    const header = document.createElement('div');
    header.className = 'activity-card-header';
    header.innerHTML = `
      <div>
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <strong style="font-size:0.98rem;">${esc(act.title)}</strong>
          <span class="activity-status-badge ${act.isPushed ? 'pushed' : 'draft'}">
            ${esc(act.isPushed ? t('act_badge_pushed') : t('act_badge_draft'))}
          </span>
          <span class="activity-mode-badge mode-${esc(act.assignmentMode)}">${esc(modeBadgeText)}</span>
          ${act.assignmentMode === 'signup' && doneEnr.length > 0 ? `<span class="activity-status-badge pushed">${esc(tf('act_completed_count', { count: doneEnr.length }))}</span>` : ''}
          ${act.templateId ? `<span class="activity-status-badge draft">${esc(t('act_lib_saved_badge'))}</span>` : ''}
        </div>
        ${act.description ? `<p class="activity-card-desc">${esc(act.description).replace(/\n/g, '<br>')}</p>` : ''}
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'activity-card-actions';

    if (canManage) {
      const pushBtn = document.createElement('button');
      pushBtn.type = 'button';
      pushBtn.className = `btn btn-sm ${act.isPushed ? 'btn-secondary' : 'btn-success'}`;
      pushBtn.textContent = act.isPushed ? t('act_btn_unpush') : t('act_btn_push');
      pushBtn.addEventListener('click', async () => {
        try {
          await setClassActivityPushed(act.id, !act.isPushed);
          await reloadActiveClassActivitiesAndNotify();
        } catch (err) {
          alert(`${t('err_prefix')} ${err.message}`);
        }
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm btn-secondary';
      editBtn.textContent = t('act_btn_edit');
      editBtn.addEventListener('click', () => {
        ov.activityFormOpen = true;
        ov.libraryOpen = false;
        ov.editingActivityId = act.id;
        ov.draftTemplateId = act.templateId || null;
        ov.draftTitle = act.title;
        ov.draftDesc = act.description;
        ov.draftSkillIds = new Set(act.skillIds);
        ov.draftMode = act.assignmentMode || 'all';
        ov.draftTargetUserIds = new Set(act.targetUserIds || []);
        ov.draftMaxParticipants = act.maxParticipants ? String(act.maxParticipants) : '';
        ov.draftSaveToLibrary = false;
        ov.skillSearch = '';
        ov.skillBranchFilter = '';
        renderClassActivitiesPanel(container);
      });

      actions.append(pushBtn, editBtn);

      if (!act.templateId) {
        const saveLibBtn = document.createElement('button');
        saveLibBtn.type = 'button';
        saveLibBtn.className = 'btn btn-sm btn-secondary';
        saveLibBtn.textContent = t('act_btn_save_to_lib');
        saveLibBtn.addEventListener('click', async () => {
          try {
            await saveClassActivity({
              id: act.id,
              classId: ov.cls.id,
              title: act.title,
              description: act.description,
              skillIds: act.skillIds,
              assignmentMode: act.assignmentMode,
              targetUserIds: act.targetUserIds,
              maxParticipants: act.maxParticipants,
              saveToLibrary: true,
              isPushed: act.isPushed
            });
            await reloadActiveClassActivitiesAndNotify();
            alert(tf('act_saved_to_lib_alert', { title: act.title }));
          } catch (err) {
            alert(`${t('err_prefix')} ${err.message}`);
          }
        });
        actions.appendChild(saveLibBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = t('act_btn_delete');
      delBtn.addEventListener('click', async () => {
        if (!confirm(tf('act_confirm_delete', { title: act.title }))) return;
        try {
          await deleteClassActivity(act.id);
          await reloadActiveClassActivitiesAndNotify();
        } catch (err) {
          alert(`${t('err_prefix')} ${err.message}`);
        }
      });
      actions.appendChild(delBtn);
    }

    header.appendChild(actions);
    card.appendChild(header);

    // Vis tildelte individer hvis assignmentMode === 'selected'
    if (act.assignmentMode === 'selected' && act.targetUserIds.length > 0) {
      const targetRow = document.createElement('div');
      targetRow.className = 'activity-targets-line';
      const names = act.targetUserIds.map((uid) => studentNameMap.get(uid) || uid.slice(0, 6)).join(', ');
      targetRow.innerHTML = `<span style="font-size:0.78rem; color:var(--text-muted);">🎯 ${esc(names)}</span>`;
      card.appendChild(targetRow);
    }

    // Vis tilmeldte elever hvis assignmentMode === 'signup'
    if (act.assignmentMode === 'signup') {
      const enrWrap = document.createElement('div');
      enrWrap.className = 'activity-enrolled-box';
      enrWrap.innerHTML = `<div style="font-size:0.76rem; font-weight:700; color:var(--text-muted); margin-bottom:5px;">${esc(t('act_enrolled_heading'))}</div>`;

      if (actEnrollments.length === 0) {
        enrWrap.innerHTML += `<span style="font-size:0.76rem; color:var(--text-muted); font-style:italic;">${esc(t('act_enrolled_none'))}</span>`;
      } else {
        const listDiv = document.createElement('div');
        listDiv.className = 'activity-skills-chips';
        actEnrollments.forEach((enr) => {
          const sName = studentNameMap.get(enr.userId) || enr.userId.slice(0, 6);
          const chip = document.createElement('div');
          chip.className = `activity-skill-chip ${enr.completedAt ? '' : 'selected'}`;
          chip.innerHTML = `<span>${esc(sName)}${enr.completedAt ? ` <strong style="color:var(--active-achieved);">${esc(t('act_enrolled_done_tag'))}</strong>` : ''}</span>`;
          if (canManage) {
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'activity-chip-remove';
            rm.textContent = '✕';
            rm.addEventListener('click', async () => {
              try {
                await staffRemoveActivityEnrollment(act.id, enr.userId);
                await reloadActiveClassActivitiesAndNotify();
              } catch (err) {
                alert(`${t('err_prefix')} ${err.message}`);
              }
            });
            chip.appendChild(rm);
          }
          listDiv.appendChild(chip);
        });
        enrWrap.appendChild(listDiv);
      }
      card.appendChild(enrWrap);
    }

    // Tilknyttede udfordringer
    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'activity-skills-chips';

    act.skillIds.forEach((sid) => {
      const sk = resolveSkill(sid);
      const stat = ov.stats.bySkill[sid];
      const doneCnt = stat?.achieved.length || 0;
      const totStu = ov.stats.totalStudents || 0;

      const chip = document.createElement('div');
      chip.className = 'activity-skill-chip';
      chip.innerHTML = `
        <span>
          <strong>${esc(sk?.shortDesc || sid)}</strong>
          <span class="activity-skill-sub">${sk ? `${esc(sk.cat)} • ${esc(t('lvl_prefix'))}${sk.level}` : ''}</span>
          ${totStu > 0 ? `<span class="activity-skill-prog">${esc(tf('act_students_done', { done: doneCnt, total: totStu }))}</span>` : ''}
        </span>
      `;

      if (canManage && act.skillIds.length > 1) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'activity-chip-remove';
        rmBtn.title = t('act_remove_skill_title');
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', async () => {
          const nextIds = act.skillIds.filter((x) => x !== sid);
          try {
            await saveClassActivity({
              id: act.id,
              classId: ov.cls.id,
              title: act.title,
              description: act.description,
              skillIds: nextIds,
              assignmentMode: act.assignmentMode,
              targetUserIds: act.targetUserIds,
              maxParticipants: act.maxParticipants,
              templateId: act.templateId,
              isPushed: act.isPushed
            });
            await reloadActiveClassActivitiesAndNotify();
          } catch (err) {
            alert(`${t('err_prefix')} ${err.message}`);
          }
        });
        chip.appendChild(rmBtn);
      }
      chipsWrap.appendChild(chip);
    });

    card.appendChild(chipsWrap);
    listWrap.appendChild(card);
  });
}

function renderActivityLibraryBrowser(wrap, ov, resolveSkill, rerenderPanel) {
  const templates = ov.templates || [];
  const q = (ov.librarySearch || '').trim().toLowerCase();
  const filtered = templates.filter((tpl) => {
    if (!q) return true;
    return (
      (tpl.title || '').toLowerCase().includes(q) ||
      (tpl.description || '').toLowerCase().includes(q) ||
      (tpl.creatorName || '').toLowerCase().includes(q)
    );
  });

  wrap.innerHTML = `
    <div class="activity-editor-card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
        <strong style="color:var(--accent-primary); font-size:0.95rem;">${esc(t('act_lib_heading'))}</strong>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="text" id="actLibSearchInput" value="${esc(ov.librarySearch)}" placeholder="${esc(t('act_lib_search_ph'))}" style="width:220px;">
          <button type="button" class="btn btn-sm btn-secondary" id="btnCloseActivityLib">✕</button>
        </div>
      </div>
      <div id="actLibList" class="activities-card-list" style="max-height:340px; overflow-y:auto;"></div>
    </div>
  `;

  wrap.querySelector('#btnCloseActivityLib')?.addEventListener('click', () => {
    ov.libraryOpen = false;
    rerenderPanel();
  });

  const searchIn = wrap.querySelector('#actLibSearchInput');
  searchIn?.addEventListener('input', (e) => {
    ov.librarySearch = e.target.value;
    renderActivityLibraryBrowser(wrap, ov, resolveSkill, rerenderPanel);
    const nextIn = wrap.querySelector('#actLibSearchInput');
    if (nextIn) {
      nextIn.focus();
      nextIn.setSelectionRange(nextIn.value.length, nextIn.value.length);
    }
  });

  const listEl = wrap.querySelector('#actLibList');
  if (!filtered.length) {
    listEl.innerHTML = `<div class="history-empty">${esc(t('act_lib_empty'))}</div>`;
    return;
  }

  filtered.forEach((tpl) => {
    const item = document.createElement('div');
    item.className = 'activity-card';
    const metaParts = [];
    if (tpl.creatorName) metaParts.push(tf('act_lib_by', { name: tpl.creatorName }));
    if (tpl.defaultMaxParticipants) metaParts.push(tf('act_lib_default_max', { max: tpl.defaultMaxParticipants }));

    const skillsHtml = tpl.skillIds
      .map((sid) => {
        const sk = resolveSkill(sid);
        return `<span class="activity-skill-chip"><strong>${esc(sk?.shortDesc || sid)}</strong>${sk ? ` <span class="activity-skill-sub">(${esc(sk.cat)})</span>` : ''}</span>`;
      })
      .join('');

    item.innerHTML = `
      <div class="activity-card-header">
        <div>
          <strong>${esc(tpl.title)}</strong>
          ${metaParts.length ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">${esc(metaParts.join(' • '))}</div>` : ''}
          ${tpl.description ? `<p class="activity-card-desc">${esc(tpl.description).replace(/\n/g, '<br>')}</p>` : ''}
        </div>
        <div class="activity-card-actions"></div>
      </div>
      <div class="activity-skills-chips">${skillsHtml}</div>
    `;

    const actsDiv = item.querySelector('.activity-card-actions');

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn btn-sm btn-secondary';
    useBtn.textContent = t('act_lib_btn_use');
    useBtn.addEventListener('click', () => {
      ov.libraryOpen = false;
      ov.activityFormOpen = true;
      ov.editingActivityId = null;
      ov.draftTemplateId = tpl.id;
      ov.draftTitle = tpl.title;
      ov.draftDesc = tpl.description;
      ov.draftSkillIds = new Set(tpl.skillIds);
      ov.draftMode = tpl.defaultMaxParticipants ? 'signup' : 'all';
      ov.draftTargetUserIds = new Set();
      ov.draftMaxParticipants = tpl.defaultMaxParticipants ? String(tpl.defaultMaxParticipants) : '8';
      ov.draftSaveToLibrary = false;
      rerenderPanel();
    });

    const usePushBtn = document.createElement('button');
    usePushBtn.type = 'button';
    usePushBtn.className = 'btn btn-sm btn-success';
    usePushBtn.textContent = t('act_lib_btn_use_push');
    usePushBtn.addEventListener('click', async () => {
      try {
        await saveClassActivity({
          classId: ov.cls.id,
          title: tpl.title,
          description: tpl.description,
          skillIds: tpl.skillIds,
          assignmentMode: tpl.defaultMaxParticipants ? 'signup' : 'all',
          maxParticipants: tpl.defaultMaxParticipants || null,
          templateId: tpl.id,
          saveToLibrary: false,
          isPushed: true
        });
        ov.libraryOpen = false;
        await reloadActiveClassActivitiesAndNotify();
      } catch (err) {
        alert(`${t('err_prefix')} ${err.message}`);
      }
    });

    actsDiv.append(useBtn, usePushBtn);

    if (roles.isAdmin() || (state.user && tpl.createdBy === state.user.id)) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = '🗑️';
      delBtn.addEventListener('click', async () => {
        if (!confirm(tf('act_confirm_delete_tpl', { title: tpl.title }))) return;
        try {
          await deleteActivityTemplate(tpl.id);
          await reloadActiveClassActivitiesAndNotify();
        } catch (err) {
          alert(`${t('err_prefix')} ${err.message}`);
        }
      });
      actsDiv.appendChild(delBtn);
    }

    listEl.appendChild(item);
  });
}

function renderActivityEditorForm(wrap, ov, branches, resolveSkill, rerenderPanel) {
  const isEdit = Boolean(ov.editingActivityId);
  const existingAct = isEdit ? (ov.activities || []).find((a) => a.id === ov.editingActivityId) : null;

  const modeChoices = [
    ['all', t('act_mode_all')],
    ['selected', t('act_mode_selected')],
    ['signup', t('act_mode_signup')]
  ];

  wrap.innerHTML = `
    <div class="activity-editor-card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <strong style="color:var(--accent-primary); font-size:0.95rem;">
          ${esc(isEdit ? t('act_form_edit_heading') : t('act_form_new_heading'))}
        </strong>
        <button type="button" class="btn btn-sm btn-secondary" id="btnCancelActivityForm">✕</button>
      </div>

      <div class="input-group" style="margin-top:0;">
        <div>
          <label for="actTitleInput" style="font-size:0.8rem; color:var(--text-muted); font-weight:700;">${esc(t('act_lbl_title'))}</label>
          <input type="text" id="actTitleInput" value="${esc(ov.draftTitle)}" placeholder="${esc(t('act_ph_title'))}">
        </div>
        <div>
          <label for="actDescInput" style="font-size:0.8rem; color:var(--text-muted); font-weight:700;">${esc(t('act_lbl_desc'))}</label>
          <textarea id="actDescInput" rows="3" placeholder="${esc(t('act_ph_desc'))}">${esc(ov.draftDesc)}</textarea>
        </div>

        <div>
          <strong style="font-size:0.8rem; color:var(--text-muted); display:block; margin-bottom:5px;">${esc(t('act_mode_lbl'))}</strong>
          <div class="fb-pill-row" style="margin:0 0 8px 0;">
            ${modeChoices.map(([val, lbl]) => `<button type="button" class="fb-pill-btn act-mode-btn" data-mode="${val}" aria-pressed="${String(ov.draftMode === val)}">${esc(lbl)}</button>`).join('')}
          </div>

          <div id="actTargetStudentsBox" style="display:${ov.draftMode === 'selected' ? 'block' : 'none'}; background:var(--inner-bg); border:1px solid var(--inactive-border); border-radius:var(--radius-sm); padding:10px;"></div>

          <div id="actSignupMaxBox" style="display:${ov.draftMode === 'signup' ? 'flex' : 'none'}; align-items:center; gap:8px; flex-wrap:wrap; background:var(--inner-bg); border:1px solid var(--inactive-border); border-radius:var(--radius-sm); padding:10px;">
            <label for="actMaxPartInput" style="font-size:0.8rem; color:var(--text-main); font-weight:700;">${esc(t('act_lbl_max_part'))}</label>
            <input type="number" id="actMaxPartInput" min="1" max="200" value="${esc(ov.draftMaxParticipants)}" placeholder="${esc(t('act_ph_max_part'))}" style="width:90px; text-align:center;">
          </div>
        </div>

        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <strong id="actSelectedCountLbl" style="font-size:0.82rem; color:var(--text-main);">
              ${esc(tf('act_lbl_skills', { count: ov.draftSkillIds.size }))}
            </strong>
          </div>
          <div id="actSelectedChips" class="activity-skills-chips" style="margin-bottom:8px;"></div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
            <input type="text" id="actSkillSearchInput" value="${esc(ov.skillSearch)}" placeholder="${esc(t('act_search_skills_ph'))}" style="flex:1; min-width:160px;">
            <select id="actSkillBranchSelect" style="width:auto; min-width:170px;">
              <option value="">${esc(t('act_all_branches'))}</option>
              ${branches.map((b) => `<option value="${esc(b)}" ${ov.skillBranchFilter === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
          </div>
          <div id="actSkillPickerList" class="activity-skill-picker"></div>
        </div>

        <label style="display:flex; align-items:center; gap:8px; font-size:0.82rem; color:var(--text-main); cursor:pointer;">
          <input type="checkbox" id="actSaveToLibraryCb" style="width:auto;" ${ov.draftSaveToLibrary ? 'checked' : ''}>
          <span>${esc(t('act_chk_save_library'))}</span>
        </label>
      </div>

      <div style="display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap; margin-top:12px;">
        <button type="button" class="btn btn-sm btn-secondary" id="btnCancelActivityFormBottom">${esc(t('cancel'))}</button>
        <button type="button" class="btn btn-sm btn-secondary" id="btnSaveActivityDraft">${esc(t('act_btn_save_draft'))}</button>
        <button type="button" class="btn btn-sm btn-success" id="btnSaveActivityPush">${esc(t('act_btn_save_push'))}</button>
      </div>
    </div>
  `;

  const renderTargetStudentsPicker = () => {
    const box = wrap.querySelector('#actTargetStudentsBox');
    if (!box) return;
    const missingSet = getMissingStudentIdsForSkillSet(ov, ov.draftSkillIds);
    box.innerHTML = `
      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
        <strong style="font-size:0.8rem;">${esc(tf('act_lbl_targets', { count: ov.draftTargetUserIds.size }))}</strong>
        <button type="button" class="btn btn-sm btn-secondary" id="btnActStuAll" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(t('act_btn_select_all'))}</button>
        <button type="button" class="btn btn-sm btn-secondary" id="btnActStuNone" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(t('act_btn_select_none'))}</button>
        ${missingSet.size > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="btnActStuMissing" style="min-height:26px; padding:2px 8px; font-size:0.74rem;">${esc(tf('act_btn_select_missing', { count: missingSet.size }))}</button>` : ''}
      </div>
      <div class="activity-picker-items" id="actTargetStudentsItems"></div>
    `;
    const itemsDiv = box.querySelector('#actTargetStudentsItems');
    if (!ov.stats.students.length) {
      itemsDiv.innerHTML = `<span style="font-size:0.78rem; color:var(--text-muted);">${esc(t('no_students_enrolled'))}</span>`;
      return;
    }
    ov.stats.students.forEach((stu) => {
      const checked = ov.draftTargetUserIds.has(stu.id);
      const lbl = document.createElement('label');
      lbl.className = `activity-picker-item ${checked ? 'checked' : ''}`;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.addEventListener('change', () => {
        if (cb.checked) ov.draftTargetUserIds.add(stu.id);
        else ov.draftTargetUserIds.delete(stu.id);
        renderTargetStudentsPicker();
      });
      const sp = document.createElement('span');
      sp.textContent = stu.name;
      lbl.append(cb, sp);
      itemsDiv.appendChild(lbl);
    });
    box.querySelector('#btnActStuAll')?.addEventListener('click', () => {
      ov.draftTargetUserIds = new Set(ov.stats.students.map((s) => s.id));
      renderTargetStudentsPicker();
    });
    box.querySelector('#btnActStuNone')?.addEventListener('click', () => {
      ov.draftTargetUserIds.clear();
      renderTargetStudentsPicker();
    });
    box.querySelector('#btnActStuMissing')?.addEventListener('click', () => {
      ov.draftTargetUserIds = new Set(missingSet);
      renderTargetStudentsPicker();
    });
  };

  const renderSelectedChipsAndPicker = () => {
    const countLbl = wrap.querySelector('#actSelectedCountLbl');
    if (countLbl) countLbl.textContent = tf('act_lbl_skills', { count: ov.draftSkillIds.size });

    const selWrap = wrap.querySelector('#actSelectedChips');
    if (selWrap) {
      selWrap.innerHTML = '';
      ov.draftSkillIds.forEach((sid) => {
        const sk = resolveSkill(sid);
        const chip = document.createElement('div');
        chip.className = 'activity-skill-chip selected';
        chip.innerHTML = `<span><strong>${esc(sk?.shortDesc || sid)}</strong>${sk ? ` <span class="activity-skill-sub">(${esc(sk.cat)} ${esc(t('lvl_prefix'))}${sk.level})</span>` : ''}</span>`;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'activity-chip-remove';
        rm.textContent = '✕';
        rm.addEventListener('click', () => {
          ov.draftSkillIds.delete(sid);
          renderSelectedChipsAndPicker();
          if (ov.draftMode === 'selected') renderTargetStudentsPicker();
        });
        chip.appendChild(rm);
        selWrap.appendChild(chip);
      });
    }

    const picker = wrap.querySelector('#actSkillPickerList');
    if (!picker) return;
    const q = (ov.skillSearch || '').trim().toLowerCase();
    const filtered = ov.skills
      .filter((s) => {
        if (ov.skillBranchFilter && s.cat !== ov.skillBranchFilter) return false;
        if (q && !(s.shortDesc || '').toLowerCase().includes(q) && !(s.cat || '').toLowerCase().includes(q) && !(s.id || '').toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.cat.localeCompare(b.cat, getDateLocale()) || (a.level || 1) - (b.level || 1));

    picker.innerHTML = '';
    const byCat = new Map();
    filtered.forEach((s) => {
      if (!byCat.has(s.cat)) byCat.set(s.cat, []);
      byCat.get(s.cat).push(s);
    });

    const sortedCats = sortCategoriesConsistently(Array.from(byCat.keys()));
    sortedCats.forEach((cat) => {
      const grp = document.createElement('div');
      grp.className = 'activity-picker-group';
      grp.innerHTML = `<div class="activity-picker-cat">${esc(cat)}</div>`;
      const itemsRow = document.createElement('div');
      itemsRow.className = 'activity-picker-items';

      byCat.get(cat).forEach((s) => {
        const checked = ov.draftSkillIds.has(s.id);
        const lbl = document.createElement('label');
        lbl.className = `activity-picker-item ${checked ? 'checked' : ''}`;
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', () => {
          if (cb.checked) ov.draftSkillIds.add(s.id);
          else ov.draftSkillIds.delete(s.id);
          renderSelectedChipsAndPicker();
          if (ov.draftMode === 'selected') renderTargetStudentsPicker();
        });
        const mach = s.machineId ? getMachineById(s.machineId) : null;
        lbl.append(cb);
        const txt = document.createElement('span');
        txt.innerHTML = `<strong>${esc(t('lvl_prefix'))}${s.level}</strong> ${esc(s.shortDesc)}${mach ? ` <span class="activity-skill-sub">⚙️ ${esc(mach.name)}</span>` : ''}`;
        lbl.append(txt);
        itemsRow.appendChild(lbl);
      });

      grp.appendChild(itemsRow);
      picker.appendChild(grp);
    });
  };

  renderTargetStudentsPicker();
  renderSelectedChipsAndPicker();

  wrap.querySelectorAll('.act-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ov.draftMode = btn.dataset.mode;
      wrap.querySelectorAll('.act-mode-btn').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.mode === ov.draftMode)));
      wrap.querySelector('#actTargetStudentsBox').style.display = ov.draftMode === 'selected' ? 'block' : 'none';
      wrap.querySelector('#actSignupMaxBox').style.display = ov.draftMode === 'signup' ? 'flex' : 'none';
      if (ov.draftMode === 'selected') renderTargetStudentsPicker();
    });
  });

  wrap.querySelector('#actTitleInput').addEventListener('input', (e) => { ov.draftTitle = e.target.value; });
  wrap.querySelector('#actDescInput').addEventListener('input', (e) => { ov.draftDesc = e.target.value; });
  wrap.querySelector('#actMaxPartInput')?.addEventListener('input', (e) => { ov.draftMaxParticipants = e.target.value; });
  wrap.querySelector('#actSaveToLibraryCb')?.addEventListener('change', (e) => { ov.draftSaveToLibrary = !!e.target.checked; });
  wrap.querySelector('#actSkillSearchInput').addEventListener('input', (e) => {
    ov.skillSearch = e.target.value;
    renderSelectedChipsAndPicker();
  });
  wrap.querySelector('#actSkillBranchSelect').addEventListener('change', (e) => {
    ov.skillBranchFilter = e.target.value;
    renderSelectedChipsAndPicker();
  });

  const cancelFn = () => {
    ov.activityFormOpen = false;
    ov.editingActivityId = null;
    rerenderPanel();
  };
  wrap.querySelector('#btnCancelActivityForm').addEventListener('click', cancelFn);
  wrap.querySelector('#btnCancelActivityFormBottom').addEventListener('click', cancelFn);

  const doSave = async (shouldPush) => {
    const title = (ov.draftTitle || '').trim();
    if (!title) return alert(t('act_alert_title_req'));
    const skillIds = Array.from(ov.draftSkillIds);
    if (skillIds.length === 0) return alert(t('act_alert_skills_req'));
    if (ov.draftMode === 'selected' && ov.draftTargetUserIds.size === 0) {
      return alert(t('act_alert_targets_req'));
    }

    try {
      await saveClassActivity({
        id: ov.editingActivityId || null,
        classId: ov.cls.id,
        title,
        description: ov.draftDesc || '',
        skillIds,
        assignmentMode: ov.draftMode,
        targetUserIds: ov.draftMode === 'selected' ? Array.from(ov.draftTargetUserIds) : [],
        maxParticipants: ov.draftMode === 'signup' ? ov.draftMaxParticipants : null,
        templateId: ov.draftTemplateId || null,
        saveToLibrary: ov.draftSaveToLibrary,
        isPushed: shouldPush ? true : (isEdit ? !!existingAct?.isPushed : false)
      });
      ov.activityFormOpen = false;
      ov.editingActivityId = null;
      await reloadActiveClassActivitiesAndNotify();
    } catch (err) {
      alert(`${t('err_prefix')} ${err.message}`);
    }
  };

  wrap.querySelector('#btnSaveActivityDraft').addEventListener('click', () => doSave(false));
  wrap.querySelector('#btnSaveActivityPush').addEventListener('click', () => doSave(true));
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
        <div class="history-filter-pills" role="group" aria-label="${esc(t('admin_range_aria'))}">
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

        <select id="classHistStudentSelect" aria-label="${esc(t('admin_filter_student_aria'))}">
          <option value="">${esc(t('all_students'))} (${ov.stats.totalStudents})</option>
          ${ov.stats.students
            .map(
              (stu) => `<option value="${esc(stu.id)}" ${ov.studentFilter === stu.id ? 'selected' : ''}>${esc(stu.name)}</option>`
            )
            .join('')}
        </select>

        <select id="classHistBranchSelect" aria-label="${esc(t('admin_filter_branch_aria'))}">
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
    if (!filtered.length) return alert(t('admin_no_history_export'));
    const headers = state.lang === 'en'
      ? ['Date', 'Time', 'Class', 'Student', 'Branch', 'Level', 'Challenge', 'Points', 'Verified']
      : ['Dato', 'Klokkeslaet', 'Hold', 'Elev', 'Gren', 'Trin', 'Udfordring', 'Point', 'Godkendt'];
    const rows = [headers];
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
        item.verified ? t('csv_yes') : t('csv_no')
      ]);
    });
    const safeName = ov.cls.name.toLowerCase().replace(/[^a-z0-9æøå_-]+/gi, '-');
    downloadCSV(`history-${safeName}-${getTodayDateKey()}.csv`, rows);
  });
}

function openClassSkillMissingModal(skill) {
  if (!activeClassOverview) return;
  const { stats } = activeClassOverview;
  const stat = stats.bySkill[skill.id] || { achieved: [], pending: [], inProgress: [], notStarted: [], missing: [] };

  document.getElementById('classSkillMissingMeta').textContent = tf('admin_skill_missing_meta', {
    cat: skill.cat,
    lvlLabel: t('level'),
    lvl: skill.level,
    done: stat.achieved.length,
    total: stats.totalStudents
  });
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
        approveBtn.textContent = t('admin_btn_approve_short');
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
            alert(`${t('admin_err_approve')} ${err.message}`);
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
        const datePart = ts ? `${formatDateHeading(toLocalDateKey(new Date(ts)))} ${t('admin_time_at')} ${formatClockTime(ts)}` : '';
        return `<div class="student-row"><span>✓ ${esc(stu.name)}</span><span style="font-size:0.78rem; color:var(--text-muted);">${esc(datePart)}</span></div>`;
      })
      .join('');
  }

  const staffActionsEl = document.getElementById('classSkillMissingStaffActions');
  if (staffActionsEl) {
    staffActionsEl.innerHTML = '';
    if (roles.isStaff()) {
      const markBtn = document.createElement('button');
      markBtn.type = 'button';
      markBtn.className = 'btn btn-sm btn-warning';
      markBtn.textContent = t('class_missing_btn_mark');
      markBtn.addEventListener('click', () => {
        activeClassOverview.treeSelectionMode = true;
        activeClassOverview.treeSelectedSkillIds.add(skill.id);
        activeClassOverview.qpMode = 'selected';
        stat.missing.forEach((stu) => activeClassOverview.qpTargetUserIds.add(stu.id));
        closeClassSkillMissingModal();
        renderClassOverviewContent();
      });
      staffActionsEl.appendChild(markBtn);

      if (stat.missing.length > 0) {
        const pushMissingBtn = document.createElement('button');
        pushMissingBtn.type = 'button';
        pushMissingBtn.className = 'btn btn-sm btn-success';
        pushMissingBtn.textContent = tf('class_missing_btn_push', { count: stat.missing.length });
        pushMissingBtn.addEventListener('click', async () => {
          try {
            await saveClassActivity({
              classId: activeClassOverview.cls.id,
              title: `${skill.cat}: ${skill.shortDesc}`,
              description: skill.fullDesc || '',
              skillIds: [skill.id],
              assignmentMode: 'selected',
              targetUserIds: stat.missing.map((stu) => stu.id),
              saveToLibrary: false,
              isPushed: true
            });
            closeClassSkillMissingModal();
            await reloadActiveClassActivitiesAndNotify();
            alert(tf('class_qp_pushed_alert', { count: 1 }));
          } catch (err) {
            alert(`${t('err_prefix')} ${err.message}`);
          }
        });
        staffActionsEl.appendChild(pushMissingBtn);
      }
    }
  }

  document.getElementById('classSkillMissingModal').style.display = 'flex';
}

export async function renderStudentTreeOverlay() {
  const stu = state.inspectedStudent;
  if (!stu) return;

  const inspectSkills = stu.cls
    ? getSkillsForClass(stu.cls)
    : resolveWorkshopSkills(state.activeWorkshopId, state.lang, stu.progress);
  const wsSkills = resolveWorkshopSkills(stu.cls?.workshop_id || state.activeWorkshopId, state.lang, stu.progress);

  document.getElementById('studentTreeName').textContent = stu.name;
  document.getElementById('studentTreeTitle').textContent = calculateGlobalTitle(wsSkills, stu.progress);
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
  document.getElementById('btnStudentViewGuides')?.setAttribute('aria-pressed', String(studentOverlayTab === 'guides'));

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
  } else if (studentOverlayTab === 'guides') {
    treeContainer.style.display = 'none';
    histContainer.style.display = 'flex';
    await renderStudentGuidesPanel(histContainer, stu);
  } else {
    histContainer.style.display = 'none';
    treeContainer.style.display = 'flex';
    if (state.treeStyle === 'hex') {
      await renderHexViewIntoContainer(treeContainer, inspectSkills, stu.progress, {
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
        <div class="history-filter-pills" role="group" aria-label="${esc(t('admin_range_aria'))}">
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
    if (!filtered.length) return alert(t('admin_no_history_export'));
    const headers = state.lang === 'en'
      ? ['Date', 'Time', 'Student', 'Branch', 'Level', 'Challenge', 'Points', 'Verified']
      : ['Dato', 'Klokkeslaet', 'Elev', 'Gren', 'Trin', 'Udfordring', 'Point', 'Godkendt'];
    const rows = [headers];
    filtered.forEach((item) => {
      rows.push([
        item.dateKey === 'UNKNOWN' ? '' : item.dateKey,
        formatClockTime(item.completedAt),
        stu.name,
        item.category,
        item.level,
        item.skillTitle,
        item.points,
        item.verified ? t('csv_yes') : t('csv_no')
      ]);
    });
    const safeName = stu.name.toLowerCase().replace(/[^a-z0-9æøå_-]+/gi, '-');
    downloadCSV(`student-history-${safeName}-${getTodayDateKey()}.csv`, rows);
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
  if (!file) return alert(t('admin_select_csv_first'));

  const text = await file.text();
  const parsed = parseCSV(text);
  if (parsed.length < 2) return;

  const h = parsed[0].map((x) => x.toLowerCase().trim());
  const idx = (names) => h.findIndex((col) => names.includes(col));

  const branchByTitle = new Map();
  state.branches.forEach((b) => {
    Object.values(b.translations || {}).forEach((tr) => {
      if (tr.title) branchByTitle.set(tr.title.toLowerCase().trim(), b);
    });
  });

  const rows = [];
  for (let i = 1; i < parsed.length; i++) {
    const v = parsed[i];
    const id = v[idx(['id'])]?.trim();
    const cat = v[idx(['kategori', 'category'])]?.trim();
    const rawLang = (v[idx(['sprog', 'lang', 'language'])] || 'da').toLowerCase().trim();
    if (!id || !cat || !rawLang) continue;

    const matchedBr = branchByTitle.get(cat.toLowerCase().trim()) || null;

    rows.push({
      lang: normalizeLang(rawLang),
      branch_id: matchedBr?.id || null,
      domain: matchedBr?.domain || DOMAIN_MAP[cat] || '💻 Software',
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
  if (error) return alert(`${t('admin_csv_err')} ${error.message}`);

  const catalog = await fetchCatalog();
  state.allSkills = catalog.skills;
  state.availableCatalogLangs = catalog.availableCatalogLangs;
  document.getElementById('csvFileInput').value = '';
  const csvLblAfter = document.getElementById('csvFileNameDisplay');
  if (csvLblAfter) csvLblAfter.textContent = t('admin_no_file_chosen');
  cbs.onAppChanged();
  alert(tf('admin_csv_synced', { count: rows.length }));
}

function handleExportSkillsCsv() {
  const rows = [
    ['Sprog', 'Kategori', 'Kategori_Titel', 'Underkategori', 'ID', 'Niveau', 'SVG_Ikon', 'Kort_Beskrivelse', 'Kompetence', 'Vejledning_URL', 'Vejledning_Tekst', 'Info_Tekst', 'Point', 'Officiel']
  ];
  [...state.allSkills]
    .filter((s) => !s.archivedAt)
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
    if (!summary.length) return alert(t('admin_no_feedback_yet'));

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
    alert(`${t('admin_err_fetch_feedback')} ${err.message}`);
  }
}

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
    `${userRow.email || t('admin_no_email')} • ${t(`role_${userRow.role || 'student'}`)}`;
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
    statusEl.textContent = t('admin_protected_role_msg');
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
    resultsEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_search_min_chars'))}</span>`;
    return;
  }

  resultsEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_searching'))}</span>`;
  try {
    const users = await adminSearchUsersByEmail(query);
    if (!users.length) {
      resultsEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_no_users_found'))}</span>`;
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
            ${esc(u.full_name || t('admin_no_name'))}${u.institution ? ` • ${esc(u.institution)}` : ''}
          </span>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = t('admin_btn_select');
      btn.addEventListener('click', () => openAdminUserEditForm(u));
      row.appendChild(btn);
      resultsEl.appendChild(row);
    });

    if (users.length === 1) {
      openAdminUserEditForm(users[0]);
    }
  } catch (err) {
    resultsEl.innerHTML = `<span style="font-size:0.82rem; color:var(--exception-red);">${esc(t('admin_search_failed'))} ${esc(err.message)}</span>`;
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
  statusEl.textContent = t('admin_saving');

  try {
    await adminUpdateUserRoleAndProfile({
      userId,
      fullName,
      institution,
      role: targetRole
    });
    statusEl.style.color = 'var(--active-achieved)';
    statusEl.textContent = tf('admin_saved_user', { name: fullName, role: t(`role_${targetRole}`) });
    await renderAdminStaffList();
    if ((document.getElementById('adminUserSearchEmail')?.value || '').trim().length >= 2) {
      await handleAdminSearchUsers();
    }
  } catch (err) {
    statusEl.style.color = 'var(--exception-red)';
    statusEl.textContent = `${t('err_prefix')} ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function renderAdminStaffList() {
  const container = document.getElementById('adminStaffList');
  if (!container || !roles.isAdmin()) return;

  container.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('loading_short'))}</span>`;
  try {
    const staff = await adminListStaffUsers();
    if (!staff.length) {
      container.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_no_staff_yet'))}</span>`;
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
      editBtn.textContent = t('admin_btn_edit_short');
      editBtn.addEventListener('click', () => openAdminUserEditForm(u));
      row.appendChild(editBtn);
      container.appendChild(row);
    });
  } catch (err) {
    container.innerHTML = `<span style="font-size:0.82rem; color:var(--exception-red);">${esc(t('admin_err_staff_list'))} ${esc(err.message)}</span>`;
  }
}

async function renderStudentMentorshipPanel(container, stu) {
  container.innerHTML = `<div class="history-empty">${esc(t('loading_short'))}</div>`;
  const rows = await fetchMentorshipHistory(stu.id);
  if (!rows.length) {
    container.innerHTML = `<div class="history-empty">${esc(t('bonus_history_student_empty'))}</div>`;
    return;
  }

  const totalPts = rows.reduce((sum, r) => sum + (parseInt(r.points_awarded, 10) || 0), 0);
  const skillMap = getLangSkillMetaMap();

  container.innerHTML = `
    <div class="history-summary-grid">
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('admin_mentorships_count'))}</span>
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

let draftWorkshopImages = [];

function renderLocationAdminPanel() {
  const sel = document.getElementById('adminLocationSelect');
  const newClassLocSel = document.getElementById('newClassLocationSelect');
  if (newClassLocSel) {
    const prev = newClassLocSel.value;
    newClassLocSel.innerHTML =
      `<option value="">${esc(t('admin_no_location_opt'))}</option>` +
      state.locations.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join('');
    if (prev) newClassLocSel.value = prev;
  }
  if (!sel) return;

  const prevSel = sel.value;
  sel.innerHTML =
    `<option value="">${esc(t('admin_select_location_opt'))}</option>` +
    state.locations.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join('');
  if (prevSel && state.locations.some((l) => l.id === prevSel)) {
    sel.value = prevSel;
  } else if (state.locations.length > 0 && !sel.value) {
    sel.value = state.locations[0].id;
  }

  const branchSel = document.getElementById('locBranchSelect');
  if (branchSel) {
    const wsSkills = getActiveWorkshopSkills();
    const cats = sortCategoriesConsistently([...new Set(wsSkills.map((s) => s.cat))]);
    branchSel.innerHTML = cats
      .map((c) => {
        const brId = wsSkills.find((s) => s.cat === c)?.branchId || '';
        return `<option value="${esc(c)}" data-branch-id="${esc(brId)}">${esc(c)}</option>`;
      })
      .join('');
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
    wrap.innerHTML = `<span style="font-size:0.78rem; color:var(--text-muted);">${esc(t('admin_no_workshop_photos'))}</span>`;
    return;
  }
  wrap.innerHTML = '';
  draftWorkshopImages.forEach((url, idx) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:relative;';
    box.innerHTML = `<img src="${esc(url)}" alt="${esc(t('admin_workshop_photo_alt'))}">`;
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
  const branchSel = document.getElementById('locBranchSelect');
  const cat = branchSel?.value;
  const branchId = branchSel?.selectedOptions?.[0]?.dataset?.branchId || null;
  const loc = state.locations.find((l) => l.id === locId);
  const item =
    (branchId && loc?.branchItemsById?.[branchId]) ||
    loc?.branchItems?.[cat] ||
    loc?.branchItems?.[getCanonicalCategory(cat)] ||
    loc?.branchItems?.[getPairedCategory(cat)] ||
    { title: '', description: '', imageUrl: '' };
  document.getElementById('locBranchEquipName').value = item.title || '';
  document.getElementById('locBranchEquipDesc').value = item.description || '';
  document.getElementById('locBranchEquipImgUrl').value = item.imageUrl || '';
  document.getElementById('locBranchStatus').textContent = '';
  renderLocationBranchMachinesUI();
}

async function handleNewLocation() {
  const name = prompt(t('admin_prompt_new_loc'));
  if (!name?.trim()) return;
  try {
    const created = await saveLocationProfile({
      workshopId: state.activeWorkshopId || DEFAULT_WORKSHOP_ID,
      name: name.trim(),
      description: '',
      workshopImages: []
    });
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    document.getElementById('adminLocationSelect').value = created.id;
    renderSelectedLocationEditor();
    await renderManagedClasses();
  } catch (err) {
    alert(`${t('admin_err_create_loc')} ${err.message}`);
  }
}

async function handleSaveLocation() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  if (!locId) return;
  const name = document.getElementById('locNameInput').value.trim();
  const description = document.getElementById('locDescInput').value.trim();
  if (!name) return alert(t('admin_alert_fill_loc_name'));
  try {
    await saveLocationProfile({
      id: locId,
      workshopId: state.activeWorkshopId || DEFAULT_WORKSHOP_ID,
      name,
      description,
      workshopImages: draftWorkshopImages
    });
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    await renderManagedClasses();
    alert(t('admin_loc_saved'));
  } catch (err) {
    alert(`${t('admin_err_save_loc')} ${err.message}`);
  }
}

async function handleDeleteLocation() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const loc = state.locations.find((l) => l.id === locId);
  if (!loc || !confirm(tf('admin_confirm_delete_loc', { name: loc.name }))) return;
  try {
    await deleteLocationProfile(locId);
    state.locations = await fetchLocations();
    renderLocationAdminPanel();
    await renderManagedClasses();
  } catch (err) {
    alert(`${t('admin_err_delete_loc')} ${err.message}`);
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
    alert(`${t('err_upload_img')} ${err.message}`);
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
    const url = await uploadLocationImage(locId, getCanonicalCategory(cat), blob);
    if (url) document.getElementById('locBranchEquipImgUrl').value = url;
  } catch (err) {
    alert(`${t('admin_err_upload_equip_img')} ${err.message}`);
  } finally {
    e.target.value = '';
  }
}

async function handleSaveLocationBranch() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const branchSel = document.getElementById('locBranchSelect');
  const cat = branchSel?.value;
  const branchId = branchSel?.selectedOptions?.[0]?.dataset?.branchId || null;
  if (!locId || !cat) return;
  const title = document.getElementById('locBranchEquipName').value.trim();
  const description = document.getElementById('locBranchEquipDesc').value.trim();
  const imageUrl = document.getElementById('locBranchEquipImgUrl').value.trim();
  const statusEl = document.getElementById('locBranchStatus');
  try {
    await saveLocationBranchItem({
      locationId: locId,
      branchId,
      category: getCanonicalCategory(cat),
      title,
      description,
      imageUrl
    });
    state.locations = await fetchLocations();
    statusEl.textContent = tf('admin_saved_for_cat', { cat });
  } catch (err) {
    statusEl.textContent = `${t('err_prefix')} ${err.message}`;
  }
}


// ============================================================================
// MASKINKATALOG, PRIMÆR/SEKUNDÆR MASKINE PR. LOKATION & VEJLEDNINGSEVALUERING
// ============================================================================
function getMachinesForCanonicalCategory(catName, branchId = null) {
  const canon = getCanonicalCategory(catName);
  const matching = state.machines.filter(
    (m) => (branchId && m.branchId === branchId) || getCanonicalCategory(m.category) === canon
  );
  return matching;
}

function renderLocationBranchMachinesUI() {
  const listEl = document.getElementById('locBranchMachinesList');
  const selEl = document.getElementById('locAddMachineSelect');
  const newBtn = document.getElementById('btnNewCatalogMachine');
  if (!listEl || !selEl) return;

  if (newBtn) newBtn.style.display = roles.canManageMachines() ? 'inline-flex' : 'none';

  const locId = document.getElementById('adminLocationSelect')?.value;
  const branchSel = document.getElementById('locBranchSelect');
  const cat = branchSel?.value || '';
  const branchId = branchSel?.selectedOptions?.[0]?.dataset?.branchId || null;
  const loc = state.locations.find((l) => l.id === locId);

  const catMachines = getMachinesForCanonicalCategory(cat, branchId);
  const pool = catMachines.length > 0 ? catMachines : state.machines;
  selEl.innerHTML =
    `<option value="">${esc(t('admin_select_machine_opt'))}</option>` +
    pool
      .map((m) => `<option value="${esc(m.id)}">⚙️ ${esc(m.name)}${getCanonicalCategory(m.category) !== getCanonicalCategory(cat) ? ` (${esc(m.category)})` : ''}</option>`)
      .join('');

  if (!loc || !cat) {
    listEl.innerHTML = '';
    return;
  }

  const { all } = getLocationBranchMachines(loc, cat, branchId);
  if (all.length === 0) {
    listEl.innerHTML = `<div style="font-size:0.78rem; color:var(--text-muted); font-style:italic; padding:4px 0;">${esc(t('admin_no_loc_machines'))}</div>`;
    return;
  }

  const rankChoices = [
    ['A', `A – ${t('rank_role_A')}`],
    ['B', `B – ${t('rank_role_B')}`],
    ['C', `C – ${t('rank_role_C')}`],
    ['D', tf('rank_role_other', { rank: 'D' })],
    ['E', tf('rank_role_other', { rank: 'E' })]
  ];
  const getRankRoleName = (rk) => {
    if (rk === 'A') return t('rank_role_A');
    if (rk === 'B') return t('rank_role_B');
    if (rk === 'C') return t('rank_role_C');
    return tf('rank_role_other', { rank: rk });
  };

  listEl.innerHTML = '';
  all.forEach((entry) => {
    const m = entry.machine;
    const rk = entry.rankLabel || (entry.isPrimary ? 'A' : 'B');
    const isPrim = rk === 'A' || entry.isPrimary;
    const row = document.createElement('div');
    row.className = 'student-row';
    row.style.marginBottom = '6px';

    const left = document.createElement('div');
    left.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
    left.innerHTML = `
      <span class="machine-rank-pill rank-${esc(rk.toLowerCase())}">${esc(rk)}</span>
      <strong>⚙️ ${esc(m.name)}</strong>
      <span class="machine-role-badge ${isPrim ? 'primary' : (rk === 'C' ? 'tertiary' : 'secondary')}">
        ${esc(isPrim ? `⭐ (${rk}) ${getRankRoleName(rk)}` : `(${rk}) ${getRankRoleName(rk)}`)}
      </span>
    `;

    const right = document.createElement('div');
    right.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';

    const rankLbl = document.createElement('label');
    rankLbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; font-size:0.76rem; color:var(--text-muted);';
    rankLbl.innerHTML = `<span>${esc(t('admin_lbl_rank'))}</span>`;
    const rankSel = document.createElement('select');
    rankSel.style.cssText = 'width:auto; min-height:32px; padding:3px 7px; font-size:0.78rem;';
    rankSel.innerHTML = rankChoices
      .map(([val, lblText]) => `<option value="${val}" ${rk === val ? 'selected' : ''}>${esc(lblText)}</option>`)
      .join('');
    rankSel.addEventListener('change', async () => {
      const nextRank = rankSel.value;
      const nextIsPrimary = nextRank === 'A';
      const nextUnlock = nextIsPrimary ? 0 : (entry.unlockAfterPrimaryLevel > 0 ? entry.unlockAfterPrimaryLevel : 2);
      try {
        await saveLocationBranchMachine({
          locationId: loc.id,
          branchId,
          category: cat,
          machineId: entry.machineId,
          rankLabel: nextRank,
          isPrimary: nextIsPrimary,
          unlockAfterPrimaryLevel: nextUnlock
        });
        state.locations = await fetchLocations();
        renderLocationBranchMachinesUI();
        cbs.onAppChanged();
      } catch (err) {
        alert(`${t('err_prefix')} ${err.message}`);
      }
    });
    rankLbl.appendChild(rankSel);
    right.appendChild(rankLbl);

    if (!isPrim) {
      const lbl = document.createElement('label');
      lbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; font-size:0.76rem; color:var(--text-muted);';
      lbl.innerHTML = `<span>${esc(t('admin_lbl_unlock_level'))}</span>`;
      const lvlIn = document.createElement('input');
      lvlIn.type = 'number';
      lvlIn.min = '0';
      lvlIn.max = '20';
      lvlIn.value = String(entry.unlockAfterPrimaryLevel ?? 2);
      lvlIn.style.cssText = 'width:58px; padding:4px 6px; font-size:0.8rem; text-align:center;';
      lvlIn.addEventListener('change', async () => {
        const parsed = parseInt(lvlIn.value, 10);
        const safeLvl = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
        try {
          await saveLocationBranchMachine({
            locationId: loc.id,
            branchId,
            category: cat,
            machineId: entry.machineId,
            rankLabel: rk,
            isPrimary: false,
            unlockAfterPrimaryLevel: safeLvl
          });
          state.locations = await fetchLocations();
          renderLocationBranchMachinesUI();
          cbs.onAppChanged();
        } catch (err) {
          alert(`${t('err_prefix')} ${err.message}`);
        }
      });
      lbl.appendChild(lvlIn);
      right.appendChild(lbl);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async () => {
      try {
        await removeLocationBranchMachine(entry.id);
        state.locations = await fetchLocations();
        renderLocationBranchMachinesUI();
        cbs.onAppChanged();
      } catch (err) {
        alert(`${t('err_prefix')} ${err.message}`);
      }
    });
    right.appendChild(delBtn);

    row.append(left, right);
    listEl.appendChild(row);
  });
}

async function handleCreateCatalogMachine() {
  if (!roles.canManageMachines()) return;
  const branchSel = document.getElementById('locBranchSelect');
  const cat = branchSel?.value || 'Folieskæring';
  const branchId = branchSel?.selectedOptions?.[0]?.dataset?.branchId || null;

  const name = prompt(t('admin_prompt_machine_name'));
  if (!name?.trim()) return;
  const desc = prompt(t('admin_prompt_machine_desc'), '') || '';

  try {
    const created = await saveMachine({
      name: name.trim(),
      category: cat,
      branchId,
      description: desc.trim()
    });
    const catalog = await fetchCatalog();
    state.machines = catalog.machines;
    renderLocationBranchMachinesUI();
    const sel = document.getElementById('locAddMachineSelect');
    if (sel) sel.value = created.id;
    alert(tf('admin_machine_created', { name: created.name }));
  } catch (err) {
    alert(`${t('err_prefix')} ${err.message}`);
  }
}

async function handleAddLocationBranchMachine() {
  const locId = document.getElementById('adminLocationSelect')?.value;
  const branchSel = document.getElementById('locBranchSelect');
  const cat = branchSel?.value;
  const branchId = branchSel?.selectedOptions?.[0]?.dataset?.branchId || null;
  const machineId = document.getElementById('locAddMachineSelect')?.value;
  if (!locId || !cat || !machineId) return;

  const loc = state.locations.find((l) => l.id === locId);
  const existing = getLocationBranchMachines(loc, cat, branchId).all;
  const usedRanks = new Set(existing.map((e) => e.rankLabel));
  const rankPool = ['A', 'B', 'C', 'D', 'E'];
  const nextRank = rankPool.find((r) => !usedRanks.has(r)) || 'B';
  const isFirst = nextRank === 'A';

  try {
    await saveLocationBranchMachine({
      locationId: locId,
      branchId,
      category: cat,
      machineId,
      rankLabel: nextRank,
      isPrimary: isFirst,
      unlockAfterPrimaryLevel: isFirst ? 0 : 2
    });
    state.locations = await fetchLocations();
    renderLocationBranchMachinesUI();
    cbs.onAppChanged();
  } catch (err) {
    alert(`${t('err_prefix')} ${err.message}`);
  }
}

let lastGuideEvalRows = [];
let guideEvalBranchFilter = '';
let guideEvalMachineFilter = '';
const GUIDE_EVAL_GENERAL_KEY = '__GENERAL__';

function ensureGuideEvalControls() {
  const listEl = document.getElementById('adminGuideEvalList');
  if (!listEl) return;

  if (!document.getElementById('adminGuideEvalFilters')) {
    const filterBar = document.createElement('div');
    filterBar.className = 'guide-eval-filters';
    filterBar.id = 'adminGuideEvalFilters';
    filterBar.innerHTML = `
      <select id="guideEvalBranchSelect" aria-label="${esc(t('admin_guide_eval_filter_branch_aria'))}">
        <option value="">${esc(t('admin_guide_eval_all_branches'))}</option>
      </select>
      <select id="guideEvalMachineSelect" aria-label="${esc(t('admin_guide_eval_filter_machine_aria'))}">
        <option value="">${esc(t('admin_guide_eval_all_machines'))}</option>
      </select>
      <button type="button" class="btn btn-sm btn-secondary" id="btnResetGuideEvalFilters" style="display:none;">${esc(t('reset_filters'))}</button>
    `;
    listEl.before(filterBar);
  }
  if (!document.getElementById('adminGuideEvalCount')) {
    const countEl = document.createElement('div');
    countEl.id = 'adminGuideEvalCount';
    countEl.className = 'guide-eval-count-line';
    listEl.before(countEl);
  }
  if (!document.getElementById('adminGuideEvalCompare')) {
    const cmpEl = document.createElement('div');
    cmpEl.id = 'adminGuideEvalCompare';
    cmpEl.className = 'guide-eval-compare-wrap';
    cmpEl.style.display = 'none';
    listEl.before(cmpEl);
  }
  wireGuideEvalFilterControls();
}

function wireGuideEvalFilterControls() {
  const brSel = document.getElementById('guideEvalBranchSelect');
  const machSel = document.getElementById('guideEvalMachineSelect');
  const resetBtn = document.getElementById('btnResetGuideEvalFilters');

  if (brSel && !brSel.dataset.wired) {
    brSel.dataset.wired = '1';
    brSel.addEventListener('change', (e) => {
      guideEvalBranchFilter = e.target.value;
      populateGuideEvalFilterOptions();
      renderFilteredGuideEvaluationUI();
    });
  }
  if (machSel && !machSel.dataset.wired) {
    machSel.dataset.wired = '1';
    machSel.addEventListener('change', (e) => {
      guideEvalMachineFilter = e.target.value;
      renderFilteredGuideEvaluationUI();
    });
  }
  if (resetBtn && !resetBtn.dataset.wired) {
    resetBtn.dataset.wired = '1';
    resetBtn.addEventListener('click', () => {
      guideEvalBranchFilter = '';
      guideEvalMachineFilter = '';
      populateGuideEvalFilterOptions();
      renderFilteredGuideEvaluationUI();
    });
  }
}

function getEvalRowContext(r, skillMap, activeLoc) {
  const sk = skillMap.get(r.skill_id) || null;
  const machObj = r.machine_id ? getMachineById(r.machine_id) : null;
  const displayCat = sk?.cat || machObj?.category || '';
  const canonicalCat = displayCat ? getCanonicalCategory(displayCat) : '';
  const branchId = sk?.branchId || machObj?.branchId || null;
  const rankLabel =
    r.machine_id && activeLoc
      ? getMachineRankInBranch(activeLoc, displayCat || canonicalCat, branchId, r.machine_id)
      : null;
  const machineName = r.machine_name || machObj?.name || '';
  return { sk, displayCat, canonicalCat, branchId, rankLabel, machineName };
}

function getGuideEvalFilteredRows(rows, { includeMachineFilter = true } = {}) {
  const skillMap = getLangSkillMetaMap();
  const activeLoc = getActiveLocation();

  return rows.filter((r) => {
    const ctx = getEvalRowContext(r, skillMap, activeLoc);
    if (guideEvalBranchFilter && ctx.canonicalCat !== guideEvalBranchFilter) {
      return false;
    }
    if (includeMachineFilter && guideEvalMachineFilter) {
      if (guideEvalMachineFilter === GUIDE_EVAL_GENERAL_KEY) {
        if (r.machine_id) return false;
      } else if (r.machine_id !== guideEvalMachineFilter) {
        return false;
      }
    }
    return true;
  });
}

function populateGuideEvalFilterOptions() {
  ensureGuideEvalControls();
  const brSel = document.getElementById('guideEvalBranchSelect');
  const machSel = document.getElementById('guideEvalMachineSelect');
  if (!brSel || !machSel) return;

  const skillMap = getLangSkillMetaMap();
  const activeLoc = getActiveLocation();

  // 1) Grene (kanonisk nøgle -> lokaliseret visningsnavn)
  const branchLabels = new Map();
  getActiveWorkshopSkills().forEach((s) => {
    const canon = getCanonicalCategory(s.cat);
    if (canon && !branchLabels.has(canon)) branchLabels.set(canon, s.cat);
  });
  lastGuideEvalRows.forEach((r) => {
    const ctx = getEvalRowContext(r, skillMap, activeLoc);
    if (ctx.canonicalCat && !branchLabels.has(ctx.canonicalCat)) {
      branchLabels.set(ctx.canonicalCat, ctx.displayCat || ctx.canonicalCat);
    }
  });

  const sortedCanonBranches = sortCategoriesConsistently(Array.from(branchLabels.keys()));
  if (guideEvalBranchFilter && !branchLabels.has(guideEvalBranchFilter)) {
    guideEvalBranchFilter = '';
  }

  brSel.innerHTML =
    `<option value="">${esc(t('admin_guide_eval_all_branches'))}</option>` +
    sortedCanonBranches
      .map((canon) => `<option value="${esc(canon)}" ${guideEvalBranchFilter === canon ? 'selected' : ''}>${esc(branchLabels.get(canon))}</option>`)
      .join('');
  brSel.value = guideEvalBranchFilter;

  // 2) Maskiner inden for valgt gren (eller alle grene)
  const branchRows = getGuideEvalFilteredRows(lastGuideEvalRows, { includeMachineFilter: false });
  const machineMap = new Map(); // machineId -> { id, name, rankLabel, sortWeight }
  const rankWeight = (rk) => {
    if (!rk) return 99;
    const c = String(rk).toUpperCase();
    return c.length === 1 && c >= 'A' && c <= 'Z' ? c.charCodeAt(0) - 65 : 50;
  };

  // Medtag maskiner fra aktiv lokation for den valgte gren (så også ubrugte kan sammenlignes)
  if (activeLoc && guideEvalBranchFilter) {
    const displayBranch = branchLabels.get(guideEvalBranchFilter) || guideEvalBranchFilter;
    const locMachines = getLocationBranchMachines(activeLoc, displayBranch, null);
    locMachines.all.forEach((entry, idx) => {
      machineMap.set(entry.machineId, {
        id: entry.machineId,
        name: entry.machine.name,
        rankLabel: entry.rankLabel,
        sortWeight: rankWeight(entry.rankLabel) * 100 + idx
      });
    });
  }

  // Medtag maskiner fra kataloget i den valgte gren (eller alle hvis ingen gren valgt)
  state.machines.forEach((m) => {
    if (guideEvalBranchFilter && getCanonicalCategory(m.category) !== guideEvalBranchFilter) return;
    if (!machineMap.has(m.id)) {
      const rk = activeLoc ? getMachineRankInBranch(activeLoc, m.category, m.branchId, m.id) : null;
      machineMap.set(m.id, {
        id: m.id,
        name: m.name,
        rankLabel: rk,
        sortWeight: rankWeight(rk) * 100 + 50
      });
    }
  });

  // Medtag eventuelle maskiner direkte fra evalueringsrækkerne
  branchRows.forEach((r) => {
    if (!r.machine_id) return;
    if (!machineMap.has(r.machine_id)) {
      const ctx = getEvalRowContext(r, skillMap, activeLoc);
      machineMap.set(r.machine_id, {
        id: r.machine_id,
        name: ctx.machineName || r.machine_id,
        rankLabel: ctx.rankLabel,
        sortWeight: rankWeight(ctx.rankLabel) * 100 + 80
      });
    }
  });

  const sortedMachines = Array.from(machineMap.values()).sort(
    (a, b) => a.sortWeight - b.sortWeight || (a.name || '').localeCompare(b.name || '', getDateLocale())
  );

  if (
    guideEvalMachineFilter &&
    guideEvalMachineFilter !== GUIDE_EVAL_GENERAL_KEY &&
    !machineMap.has(guideEvalMachineFilter)
  ) {
    guideEvalMachineFilter = '';
  }

  machSel.innerHTML =
    `<option value="">${esc(t('admin_guide_eval_all_machines'))}</option>` +
    `<option value="${GUIDE_EVAL_GENERAL_KEY}" ${guideEvalMachineFilter === GUIDE_EVAL_GENERAL_KEY ? 'selected' : ''}>${esc(t('admin_guide_eval_general_only'))}</option>` +
    sortedMachines
      .map((m) => {
        const lbl = m.rankLabel ? `(${m.rankLabel}) ${m.name}` : m.name;
        return `<option value="${esc(m.id)}" ${guideEvalMachineFilter === m.id ? 'selected' : ''}>⚙️ ${esc(lbl)}</option>`;
      })
      .join('');
  machSel.value = guideEvalMachineFilter;
}

function renderGuideEvalMachineComparison(branchRows, skillMap, activeLoc) {
  const wrap = document.getElementById('adminGuideEvalCompare');
  if (!wrap) return;

  const groups = new Map();
  branchRows.forEach((r) => {
    const key = r.machine_id || GUIDE_EVAL_GENERAL_KEY;
    const ctx = getEvalRowContext(r, skillMap, activeLoc);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: r.machine_id ? (ctx.machineName || r.machine_id) : t('admin_guide_eval_general_only'),
        isGeneral: !r.machine_id,
        rankLabel: ctx.rankLabel,
        guideCount: 0,
        totalViews: 0,
        totalSeconds: 0,
        feedbackCount: 0,
        weightedRatingSum: 0
      });
    }
    const g = groups.get(key);
    g.guideCount += 1;
    g.totalViews += parseInt(r.total_views, 10) || 0;
    g.totalSeconds += parseInt(r.total_seconds, 10) || 0;
    const fbCount = parseInt(r.feedback_count, 10) || 0;
    const avgRating = r.avg_guide_rating !== null && r.avg_guide_rating !== undefined ? Number(r.avg_guide_rating) : null;
    if (fbCount > 0 && avgRating !== null && Number.isFinite(avgRating)) {
      g.feedbackCount += fbCount;
      g.weightedRatingSum += avgRating * fbCount;
    }
  });

  // Vis sammenligningskort når der er mindst 2 maskin-/generel-grupper at sammenligne
  if (groups.size < 2) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    return;
  }

  const rankOrder = (g) => {
    if (g.isGeneral) return 200;
    if (g.rankLabel && g.rankLabel.length === 1 && g.rankLabel >= 'A' && g.rankLabel <= 'Z') {
      return g.rankLabel.charCodeAt(0) - 65;
    }
    return 100;
  };
  const sortedGroups = Array.from(groups.values()).sort(
    (a, b) => rankOrder(a) - rankOrder(b) || b.totalViews - a.totalViews
  );

  wrap.style.display = 'block';
  wrap.innerHTML = `<div class="guide-eval-compare-title">${esc(t('admin_guide_eval_compare_heading'))}</div>`;
  const grid = document.createElement('div');
  grid.className = 'guide-eval-compare-grid';

  sortedGroups.forEach((g) => {
    const isActive = guideEvalMachineFilter === g.key;
    const avgStr = g.feedbackCount > 0 ? (g.weightedRatingSum / g.feedbackCount).toFixed(2) : null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `guide-eval-compare-card ${isActive ? 'active' : ''}`;
    btn.setAttribute('aria-pressed', String(isActive));

    const rankPill = g.rankLabel
      ? `<span class="machine-rank-pill rank-${esc(g.rankLabel.toLowerCase())}">${esc(g.rankLabel)}</span>`
      : '';
    const titleLabel = g.isGeneral ? g.name : `⚙️ ${g.name}`;

    btn.innerHTML = `
      <div class="guide-eval-compare-head">
        ${rankPill}
        <span>${esc(titleLabel)}</span>
      </div>
      <div class="guide-eval-compare-stats">
        <span>${esc(tf('admin_guide_eval_guides_count', { count: g.guideCount }))}</span>
        <span>• ${g.totalViews}×</span>
        ${g.totalSeconds > 0 ? `<span>• ⏱ ${esc(formatDurationCompact(g.totalSeconds))}</span>` : ''}
      </div>
      <div>
        ${
          avgStr
            ? `<span class="guide-eval-pill good">${esc(tf('admin_guide_eval_rating', { avg: avgStr, count: g.feedbackCount }))}</span>`
            : `<span class="guide-eval-pill muted">${esc(t('admin_guide_eval_no_rating'))}</span>`
        }
      </div>
    `;
    btn.addEventListener('click', () => {
      guideEvalMachineFilter = guideEvalMachineFilter === g.key ? '' : g.key;
      const machSel = document.getElementById('guideEvalMachineSelect');
      if (machSel) machSel.value = guideEvalMachineFilter;
      renderFilteredGuideEvaluationUI();
    });
    grid.appendChild(btn);
  });

  wrap.appendChild(grid);
}

function renderFilteredGuideEvaluationUI() {
  const listEl = document.getElementById('adminGuideEvalList');
  const countEl = document.getElementById('adminGuideEvalCount');
  const resetBtn = document.getElementById('btnResetGuideEvalFilters');
  if (!listEl) return;

  const hasFilter = Boolean(guideEvalBranchFilter || guideEvalMachineFilter);
  if (resetBtn) resetBtn.style.display = hasFilter ? 'inline-flex' : 'none';

  if (!lastGuideEvalRows.length) {
    if (countEl) countEl.textContent = '';
    const cmpEl = document.getElementById('adminGuideEvalCompare');
    if (cmpEl) { cmpEl.style.display = 'none'; cmpEl.innerHTML = ''; }
    listEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_guide_eval_empty'))}</span>`;
    return;
  }

  const skillMap = getLangSkillMetaMap();
  const activeLoc = getActiveLocation();
  const branchRows = getGuideEvalFilteredRows(lastGuideEvalRows, { includeMachineFilter: false });
  const filteredRows = getGuideEvalFilteredRows(lastGuideEvalRows, { includeMachineFilter: true });

  if (countEl) {
    countEl.textContent = tf('admin_guide_eval_count_line', {
      shown: filteredRows.length,
      total: lastGuideEvalRows.length
    });
  }

  renderGuideEvalMachineComparison(branchRows, skillMap, activeLoc);

  if (!filteredRows.length) {
    listEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('admin_guide_eval_no_matches'))}</span>`;
    return;
  }

  listEl.innerHTML = filteredRows
    .map((r) => {
      const ctx = getEvalRowContext(r, skillMap, activeLoc);
      const sk = ctx.sk;
      const ratingBadge = r.feedback_count > 0 && r.avg_guide_rating !== null
        ? `<span class="guide-eval-pill good">${esc(tf('admin_guide_eval_rating', { avg: r.avg_guide_rating, count: r.feedback_count }))}</span>`
        : `<span class="guide-eval-pill muted">${esc(t('admin_guide_eval_no_rating'))}</span>`;
      const machLabel = ctx.machineName
        ? (ctx.rankLabel ? `(${ctx.rankLabel}) ${ctx.machineName}` : ctx.machineName)
        : '';
      const machTag = machLabel ? ` • ⚙️ ${esc(machLabel)}` : '';
      const totSec = parseInt(r.total_seconds, 10) || 0;
      const avgSec = Number(r.avg_seconds_per_user) || 0;
      const timeLine = totSec > 0
        ? `<span style="font-size:0.74rem; color:var(--accent-primary); font-weight:700;">${esc(tf('admin_guide_eval_time', { total: formatDurationCompact(totSec), avg: formatDurationCompact(avgSec) }))}</span>`
        : '';
      return `
        <div class="student-row" style="align-items:flex-start;">
          <div>
            <strong>${esc(r.title || r.url || r.guide_type)}</strong>
            <span style="font-size:0.74rem; color:var(--text-muted); margin-left:4px;">[${esc(r.guide_type)}]</span><br>
            <span style="font-size:0.76rem; color:var(--text-muted);">
              ${esc(sk?.shortDesc || r.skill_id)}${ctx.displayCat ? ` (${esc(ctx.displayCat)})` : ''}${machTag}
            </span>
          </div>
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:3px;">
            ${ratingBadge}
            <span style="font-size:0.74rem; color:var(--text-muted);">${esc(tf('admin_guide_eval_users', { users: r.unique_users_used, views: r.total_views }))}</span>
            ${timeLine}
          </div>
        </div>
      `;
    })
    .join('');
}

async function renderGuideEvaluationPanel() {
  const listEl = document.getElementById('adminGuideEvalList');
  if (!listEl || !roles.isStaff()) return;

  ensureGuideEvalControls();
  listEl.innerHTML = `<span style="font-size:0.82rem; color:var(--text-muted);">${esc(t('loading_short'))}</span>`;
  try {
    const rows = await fetchGuideEvaluationSummary();
    lastGuideEvalRows = rows;
    populateGuideEvalFilterOptions();
    renderFilteredGuideEvaluationUI();
  } catch (err) {
    lastGuideEvalRows = [];
    populateGuideEvalFilterOptions();
    listEl.innerHTML = `<span style="font-size:0.8rem; color:var(--text-muted);">${esc(t('admin_guide_eval_empty'))}</span>`;
  }
}

async function handleExportGuideEvaluationCsv() {
  try {
    const allRows = lastGuideEvalRows.length ? lastGuideEvalRows : await fetchGuideEvaluationSummary();
    lastGuideEvalRows = allRows;
    const rowsData = getGuideEvalFilteredRows(allRows, { includeMachineFilter: true });
    if (!rowsData.length) {
      return alert(allRows.length ? t('admin_guide_eval_no_matches') : t('admin_guide_eval_empty'));
    }

    const skillMap = getLangSkillMetaMap();
    const activeLoc = getActiveLocation();
    const csvRows = [
      ['guide_id', 'skill_id', 'skill_title', 'branch', 'lang', 'guide_title', 'guide_type', 'machine_rank', 'machine_name', 'url', 'unique_users_used', 'total_views', 'total_seconds', 'avg_seconds_per_user', 'feedback_count', 'avg_guide_rating', 'diff_too_easy', 'diff_just_right', 'diff_too_hard', 'last_used_at']
    ];
    rowsData.forEach((r) => {
      const ctx = getEvalRowContext(r, skillMap, activeLoc);
      csvRows.push([
        r.guide_id,
        r.skill_id,
        ctx.sk?.shortDesc || '',
        ctx.displayCat || '',
        r.lang,
        r.title,
        r.guide_type,
        ctx.rankLabel || '',
        ctx.machineName || '',
        r.url,
        r.unique_users_used,
        r.total_views,
        r.total_seconds ?? 0,
        r.avg_seconds_per_user ?? 0,
        r.feedback_count,
        r.avg_guide_rating ?? '',
        r.diff_too_easy,
        r.diff_just_right,
        r.diff_too_hard,
        r.last_used_at || ''
      ]);
    });

    const slugify = (val) => String(val || '').toLowerCase().replace(/[^a-z0-9æøå]+/gi, '-').replace(/^-+|-+$/g, '');
    const suffixParts = [];
    if (guideEvalBranchFilter) suffixParts.push(slugify(guideEvalBranchFilter));
    if (guideEvalMachineFilter === GUIDE_EVAL_GENERAL_KEY) {
      suffixParts.push('generel');
    } else if (guideEvalMachineFilter) {
      const m = getMachineById(guideEvalMachineFilter);
      if (m?.name) suffixParts.push(slugify(m.name));
    }
    const suffix = suffixParts.length ? `-${suffixParts.join('-')}` : '';
    downloadCSV(`makerskilltree-guide-evaluation${suffix}-${getTodayDateKey()}.csv`, csvRows);
  } catch (err) {
    alert(`${t('err_prefix')} ${err.message}`);
  }
}

async function renderStudentGuidesPanel(container, stu) {
  container.innerHTML = `<div class="history-empty">${esc(t('loading_short'))}</div>`;
  const rows = await fetchStudentGuideUsage(stu.id);
  if (!rows.length) {
    container.innerHTML = `<div class="history-empty">${esc(t('student_guides_empty'))}</div>`;
    return;
  }

  const totalViews = rows.reduce((sum, r) => sum + (parseInt(r.view_count, 10) || 1), 0);
  const totalSeconds = rows.reduce((sum, r) => sum + (parseInt(r.total_seconds, 10) || 0), 0);
  const skillMap = getLangSkillMetaMap();

  container.innerHTML = `
    <div class="history-summary-grid">
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('student_guides_tab'))}</span>
        <span class="history-stat-value">${rows.length}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('tab_guide'))} (×)</span>
        <span class="history-stat-value" style="color:var(--accent-primary);">${totalViews}</span>
      </div>
      <div class="history-stat-card">
        <span class="history-stat-label">${esc(t('student_guides_total_time'))}</span>
        <span class="history-stat-value" style="color:var(--in-progress-color);">${esc(formatDurationCompact(totalSeconds))}</span>
      </div>
    </div>
    <section class="history-day-group">
      <div class="history-day-header">
        <span>${esc(t('student_guides_tab'))}</span>
        <span>${rows.length} • ${totalViews}×${totalSeconds > 0 ? ` • ⏱ ${esc(formatDurationCompact(totalSeconds))}` : ''}</span>
      </div>
      <div class="history-day-list">
        ${rows
          .map((r) => {
            const sk = skillMap.get(r.skill_id);
            const dt = r.last_used_at ? formatDateHeading(toLocalDateKey(new Date(r.last_used_at))) : '';
            const tm = r.last_used_at ? formatClockTime(r.last_used_at) : '';
            const mach = r.machine_name ? ` • ⚙️ ${esc(r.machine_name)}` : '';
            const sec = parseInt(r.total_seconds, 10) || 0;
            const rightLabel = sec > 0
              ? tf('guide_used_count_time', { count: r.view_count, time: formatDurationCompact(sec) })
              : tf('guide_used_count', { count: r.view_count });
            return `
              <div class="history-entry-row">
                <div class="history-entry-main">
                  <span class="history-entry-time">${esc(tm)}</span>
                  <div>
                    <div><strong>${esc(r.guide_title)}</strong> <span style="font-size:0.75rem; color:var(--text-muted);">[${esc(r.guide_type)}]</span></div>
                    <div class="history-entry-meta">${esc(sk?.shortDesc || r.skill_id)}${sk?.cat ? ` • ${esc(sk.cat)}` : ''}${mach} • ${esc(dt)}</div>
                  </div>
                </div>
                <strong style="color:var(--active-achieved); white-space:nowrap;">${esc(rightLabel)}</strong>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}
