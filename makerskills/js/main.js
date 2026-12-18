import {
  DEFAULT_POINTS,
  DEFAULT_WORKSHOP_ID,
  DOMAIN_MAP,
  MAKER_DEFAULT_DOMAINS,
  getCanonicalCategory,
  getPairedCategory,
  matchesCategoryList,
  normalizeLang
} from './config.js';
import { state, roles } from './state.js';
import { applyTranslations, getDateLocale, getDomainLabel, loadTranslations, populateLanguageSelects, t, tf } from './i18n.js';
import { compressImageToBlob, esc, fireSideConfetti, refreshIcons, triggerScreenShake } from './utils.js';
import {
  fetchActivityEnrollments,
  fetchAndClearUnseenMentorships,
  fetchCatalog,
  fetchEnrolledClasses,
  fetchLocations,
  fetchManagedClasses,
  fetchPushedActivitiesForClasses,
  fetchMentorshipHistory,
  fetchMyBonusBreakdown,
  fetchProfile,
  fetchUserGuideUsage,
  fetchUserProgress,
  fetchWorkshopsAndBranches,
  getSession,
  joinClassByCode,
  saveProfileAvatar,
  sendPasswordResetEmail,
  subscribeToClassActivities,
  supabaseClient,
  updateProfilePreferences,
  updateUserPassword,
  uploadUserAvatar
} from './api.js';
import {
  calculateGlobalTitle,
  getActiveLocation,
  getLocationBranchMachines,
  getUnlockedMachineIdsForBranch,
  isSkillAchieved,
  resolveWorkshopSkills
} from './engine/progression.js';
import { renderMolecularIntoContainer } from './ui/molecularView.js';
import { renderHexViewIntoContainer } from './ui/hexView.js';
import { renderAccessibleListView, renderPrintSheet } from './ui/listAndPrintView.js';
import {
  closeEnlargedHexModal,
  closeGuideViewerModal,
  closeQuickFeedbackPopup,
  initSkillModal,
  openSkillEnlargedModal
} from './ui/skillModal.js';
import {
  closeFrontDesk,
  handleSkillCompletedForFrontDesk,
  initFrontDesk,
  openFrontDesk,
  refreshFrontDeskIfOpen,
  updateFrontDeskButtonBadge
} from './ui/frontDesk.js';
import { initModalFocusManagement } from './ui/modalFocus.js';
import {
  closeCustomSkillModal,
  initCustomSkillModal,
  openCustomSkillModal,
  updateCustomSkillButtonVisibility
} from './ui/customSkillModal.js';
import {
  attemptCloseVisualEditor,
  hasUnsavedEditorChanges,
  initVisualEditor,
  openVisualEditor,
  openVisualEditorForSkill
} from './ui/editorView.js';
import {
  closeAdminModal,
  closeClassOverviewModal,
  closeClassSkillMissingModal,
  closeStudentTreeModal,
  initAdminView,
  openAdminModal,
  openClassOverviewModal,
  renderStudentTreeOverlay
} from './ui/adminView.js';

let tutStep = 0;
let isPasswordRecoveryFlow =
  window.location.hash.includes('type=recovery') ||
  new URLSearchParams(window.location.search).get('type') === 'recovery';

function getInitialDeepLinkParams() {
  const params = new URLSearchParams(window.location.search);
  const skillId = (params.get('skill') || params.get('challenge') || '').trim();
  const langRaw = (params.get('lang') || '').trim();
  const tabRaw = (params.get('tab') || '').trim().toLowerCase();
  const workshopId = (params.get('workshop') || '').trim();
  const validTabs = ['desc', 'guide', 'info', 'proof', 'feedback'];
  return {
    skillId,
    lang: langRaw ? normalizeLang(langRaw) : null,
    tab: validTabs.includes(tabRaw) ? tabRaw : 'desc',
    workshopId: workshopId || null
  };
}

const initialDeepLink = getInitialDeepLinkParams();
const hasInitialSkillDeepLink = Boolean(initialDeepLink.skillId);

function closeResetPasswordModal() {
  isPasswordRecoveryFlow = false;
  const el = document.getElementById('resetPasswordModal');
  if (el) el.style.display = 'none';
}

function safeParseJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function applyTheme(themeName) {
  state.theme = themeName || 'green-dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('ms_theme', state.theme);
  document.querySelectorAll('[data-theme-choice]').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeChoice === state.theme);
  });
  const authSel = document.getElementById('authPrefTheme');
  if (authSel) authSel.value = state.theme;
}

function applyTreeStyle(styleName) {
  state.treeStyle = styleName === 'molecular' ? 'molecular' : 'hex';
  localStorage.setItem('ms_treeStyle', state.treeStyle);
  document.querySelectorAll('[data-tree-style]').forEach((btn) => {
    const active = btn.dataset.treeStyle === state.treeStyle;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

async function handleThemeChange(newTheme) {
  applyTheme(newTheme);
  if (state.user) await updateProfilePreferences(state.user.id, { theme: newTheme });
}

async function handleLanguageChange(newLang) {
  const norm = normalizeLang(newLang);
  await loadTranslations(norm);
  if (state.user) await updateProfilePreferences(state.user.id, { preferred_language: norm });
  updateViewFilterOptions();
  updateLocationSelectorOptions();
  renderApp();
}

export async function setActiveWorkshop(workshopId, persistProfile = true) {
  if (!workshopId) return;
  state.activeWorkshopId = workshopId;
  localStorage.setItem('ms_activeWorkshopId', workshopId);
  state.expandedDomains.clear();
  state.expandedCategories.clear();
  state.knownCollapsedBatches.clear();
  state.knownCollapsedBatchesReady = false;

  const wsSel = document.getElementById('workshopSelect');
  if (wsSel && Array.from(wsSel.options).some((o) => o.value === workshopId)) {
    wsSel.value = workshopId;
  }

  if (persistProfile && state.user) {
    await updateProfilePreferences(state.user.id, { active_workshop_id: workshopId }).catch(() => {});
  }

  updateRoleButtons();
  updateViewFilterOptions();
  updateLocationSelectorOptions();
  await renderApp();
}

function updateWorkshopSelectorOptions() {
  const wsSel = document.getElementById('workshopSelect');
  if (!wsSel) return;

  if (!state.workshops || state.workshops.length === 0) {
    wsSel.style.display = 'none';
    return;
  }

  if (!state.workshops.some((w) => w.id === state.activeWorkshopId)) {
    const defWs = state.workshops.find((w) => w.is_default) || state.workshops[0];
    state.activeWorkshopId = defWs?.id || DEFAULT_WORKSHOP_ID;
  }

  wsSel.innerHTML = state.workshops
    .map((w) => `<option value="${esc(w.id)}">🏛️ ${esc(w.name)}</option>`)
    .join('');
  wsSel.value = state.activeWorkshopId;
  wsSel.style.display = state.workshops.length > 1 || roles.isStaff() ? 'inline-block' : 'none';
}

function updateLocationSelectorOptions() {
  const locSel = document.getElementById('locationSelect');
  if (!locSel) return;

  const wsLocs = state.locations.filter((l) => l.workshopId === state.activeWorkshopId);
  const pool = wsLocs.length > 0 ? wsLocs : state.locations;

  if (pool.length <= 1) {
    locSel.style.display = 'none';
    return;
  }

  locSel.innerHTML =
    `<option value="">${esc(t('loc_auto_option'))}</option>` +
    pool.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join('');

  if (state.activeLocationId && pool.some((l) => l.id === state.activeLocationId)) {
    locSel.value = state.activeLocationId;
  } else {
    locSel.value = '';
  }
  locSel.style.display = 'inline-block';
}

function triggerAvatarUpload() {
  if (!state.user || !supabaseClient) {
    alert(t('alert_login_avatar'));
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const jpegBlob = await compressImageToBlob(file, 400, 0.85);
      const path = await uploadUserAvatar(state.user.id, jpegBlob);
      await saveProfileAvatar(state.user.id, path);
      state.avatarPath = path;
      renderApp();
    } catch (err) {
      alert(`${t('err_upload_avatar')} ${err.message}`);
    }
  };
  input.click();
}

function setViewMode(mode) {
  state.viewMode = mode === 'list' ? 'list' : 'tree';
  localStorage.setItem('ms_viewMode', state.viewMode);
  document.getElementById('btnModeTree').setAttribute('aria-pressed', String(state.viewMode === 'tree'));
  document.getElementById('btnModeList').setAttribute('aria-pressed', String(state.viewMode === 'list'));
  renderApp();
}

function getFilteredSkills() {
  const langSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);

  let available = langSkills.filter(
    (s) =>
      !matchesCategoryList(state.hiddenCats, s.cat) &&
      !(s.branchId && state.hiddenBranchIds.includes(s.branchId))
  );

  if (state.selectedViewFilter === 'MAKER_DEFAULT') {
    available = available.filter((s) => MAKER_DEFAULT_DOMAINS.includes(s.domain || DOMAIN_MAP[s.cat] || '💻 Software'));
  } else if (state.selectedViewFilter.startsWith('DOMAIN:')) {
    const dom = state.selectedViewFilter.replace('DOMAIN:', '');
    available = available.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === dom);
  } else if (state.selectedViewFilter !== 'ALL') {
    const cls = state.enrolledClasses.find((c) => c.id === state.selectedViewFilter);
    if (cls?.branchIds?.length) {
      const allowedBranches = new Set(cls.branchIds);
      available = available.filter((s) => s.branchId && allowedBranches.has(s.branchId));
    } else if (cls?.categories?.length) {
      const allowedIds = new Set(
        state.allSkills.filter((s) => matchesCategoryList(cls.categories, s.cat)).map((s) => s.id)
      );
      available = available.filter((s) => allowedIds.has(s.id));
    }
  }
  return { langSkills, available };
}

function updateViewFilterOptions() {
  const select = document.getElementById('userViewFilterSelect');
  select.innerHTML = `
    <option value="MAKER_DEFAULT">${esc(t('maker_default'))}</option>
    <option value="ALL">${esc(t('show_all'))}</option>
  `;

  if (state.enrolledClasses.length > 0) {
    const grp = document.createElement('optgroup');
    grp.label = `— ${t('lbl_class')} —`;
    state.enrolledClasses.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `👥 ${c.name}${c.requireValidation ? ' 🔒' : ''}`;
      grp.appendChild(opt);
    });
    select.appendChild(grp);
  }

  const wsSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);
  const doms = [...new Set(wsSkills.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
  if (doms.length > 1) {
    const grp = document.createElement('optgroup');
    grp.label = t('opt_domains_group');
    doms.forEach((d) => {
      const opt = document.createElement('option');
      opt.value = `DOMAIN:${d}`;
      opt.textContent = `📂 ${getDomainLabel(d)}`;
      grp.appendChild(opt);
    });
    select.appendChild(grp);
  }

  if (Array.from(select.options).some((o) => o.value === state.selectedViewFilter)) {
    select.value = state.selectedViewFilter;
  } else {
    state.selectedViewFilter = 'MAKER_DEFAULT';
    select.value = 'MAKER_DEFAULT';
  }
}

async function renderApp() {
  const treeEl = document.getElementById('honeycombGrid');
  const listEl = document.getElementById('accessibleListView');
  const emptyEl = document.getElementById('emptyState');

  const { langSkills, available } = getFilteredSkills();
  updateCustomSkillButtonVisibility();
  updateRoleButtons();
  updateLocationSelectorOptions();

  if (langSkills.length === 0) {
    emptyEl.style.display = 'block';
    treeEl.innerHTML = '';
    listEl.innerHTML = '';
    return;
  }
  emptyEl.style.display = 'none';

  const achievedCount = available.filter((s) => isSkillAchieved(state.userProgress, s.id)).length;
  const earnedPts = available
    .filter((s) => isSkillAchieved(state.userProgress, s.id))
    .reduce((sum, s) => sum + (s.points ?? DEFAULT_POINTS), 0);

  document.getElementById('footerUserName').textContent = state.userName;
  document.getElementById('footerUserRole').textContent = t(`role_${state.role}`);
  document.getElementById('footerUserClass').textContent = state.userClassLabel;
  document.getElementById('footerUserTitle').textContent = calculateGlobalTitle(langSkills, state.userProgress);
  document.getElementById('footerScore').textContent = `${achievedCount} / ${available.length}`;
  document.getElementById('footerPoints').textContent = `${earnedPts} pt`;
  document.getElementById('footerMentorPoints').textContent =
    `💬 ${state.feedbackPointsEarned} + 🤝 ${state.mentorPointsOnly} = ${state.mentorPointsEarned} pt`;

  if (state.viewMode === 'list') {
    treeEl.style.display = 'none';
    listEl.style.display = 'flex';
    renderAccessibleListView(listEl, available, state.userProgress, { onOpenSkill: openSkillEnlargedModal });
  } else {
    listEl.style.display = 'none';
    treeEl.style.display = 'flex';

    if (state.treeStyle === 'hex') {
      await renderHexViewIntoContainer(treeEl, available, state.userProgress, {
        isReadOnly: false,
        proofMap: state.userProofPaths,
        onOpenSkill: openSkillEnlargedModal,
        onOpenBranchInfo: openBranchInfoModal,
        onOpenAvatarUpload: triggerAvatarUpload,
        onRequestRender: renderApp
      });
    } else {
      await renderMolecularIntoContainer(treeEl, available, state.userProgress, {
        isReadOnly: false,
        proofMap: state.userProofPaths,
        onOpenSkill: openSkillEnlargedModal,
        onOpenAvatarUpload: triggerAvatarUpload,
        onRequestRender: renderApp
      });
    }
  }

  refreshFrontDeskIfOpen();
  refreshIcons();
}

function updateRoleButtons() {
  document.getElementById('adminBtn').style.display = roles.canManageClasses() ? 'inline-flex' : 'none';
  document.getElementById('adminLiveEditBtn').style.display = roles.canEditOfficialTree() ? 'inline-flex' : 'none';
  const authBtn = document.getElementById('authBtn');
  authBtn.textContent = state.user ? t('btn_logout') : t('btn_login');
  authBtn.className = state.user ? 'btn btn-secondary' : 'btn';
  updateCustomSkillButtonVisibility();
}


async function refreshUserClassActivities({ autoOpenOnPush = false } = {}) {
  if (!state.user || !supabaseClient) {
    state.activeClassActivities = [];
  state.activeClassEnrollments = [];
  state.activityTemplates = [];
    state.activeClassEnrollments = [];
    updateFrontDeskButtonBadge();
    return;
  }
  const classIds = state.enrolledClasses.map((c) => c.id);
  const acts = await fetchPushedActivitiesForClasses(classIds);
  state.activeClassActivities = acts;
  state.activeClassEnrollments = await fetchActivityEnrollments(acts.map((a) => a.id));

  if (autoOpenOnPush) {
    const anyBlockingModal = ['visualEditorModal', 'guideViewerModal', 'adminModal', 'classOverviewModal', 'enlargedHexModal']
      .some((id) => {
        const el = document.getElementById(id);
        return el && el.style.display === 'flex';
      });
    if (!anyBlockingModal) {
      openFrontDesk({ force: false, autoTriggered: true });
      return;
    }
  }
  refreshFrontDeskIfOpen();
}

function setupRealtimeFrontDeskPush() {
  const classIds = state.enrolledClasses.map((c) => c.id);
  subscribeToClassActivities(classIds, (evt) => {
    if (evt?.source === 'activity') {
      const rec = evt.payload?.new;
      const isForMe =
        rec?.is_pushed &&
        (rec.assignment_mode !== 'selected' ||
          (Array.isArray(rec.target_user_ids) && rec.target_user_ids.includes(state.user?.id)));
      refreshUserClassActivities({ autoOpenOnPush: Boolean(isForMe) });
    } else if (evt?.source === 'enrollment') {
      refreshUserClassActivities({ autoOpenOnPush: false });
    }
  });
}

function maybeAutoOpenFrontDeskOnEntry() {
  if (!state.user || isPasswordRecoveryFlow) return;
  const blockingIds = ['resetPasswordModal', 'enlargedHexModal', 'visualEditorModal', 'adminModal', 'classOverviewModal'];
  const blocked = blockingIds.some((id) => {
    const el = document.getElementById(id);
    return el && el.style.display === 'flex';
  });
  if (blocked) return;
  openFrontDesk({ force: false, autoTriggered: true });
}

async function hydrateLoggedInUser(user) {
  state.user = user;
  const prof = await fetchProfile(user.id);

  state.role = prof?.role || 'student';
  state.userName = prof?.full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || t('participant');
  state.avatarPath = prof?.avatar_url || '';
  if (prof?.active_workshop_id) {
    state.activeWorkshopId = prof.active_workshop_id;
    localStorage.setItem('ms_activeWorkshopId', prof.active_workshop_id);
  }
  if (prof?.theme) applyTheme(prof.theme);
  if (prof?.preferred_language) {
    const normPref = normalizeLang(prof.preferred_language);
    if (normPref !== state.lang) {
      await loadTranslations(normPref);
    }
  }

  const [progRes, classes, managedClasses, bonusRes, unseenMentorships, guideUsage] = await Promise.all([
    fetchUserProgress(user.id),
    fetchEnrolledClasses(user.id),
    roles.isStaff() ? fetchManagedClasses(user.id) : Promise.resolve([]),
    fetchMyBonusBreakdown(user.id),
    fetchAndClearUnseenMentorships(),
    fetchUserGuideUsage(user.id)
  ]);

  state.userProgress = progRes.progress;
  state.userVerifiedBy = progRes.verifiedBy;
  state.userProofPaths = progRes.proofPaths;
  state.userGuideUsage = guideUsage || {};
  state.enrolledClasses = classes;
  state.managedClasses = managedClasses || [];
  state.userClassLabel = classes.length ? classes.map((c) => c.name).join(', ') : t('no_class');
  state.activeClassActivities = await fetchPushedActivitiesForClasses(classes.map((c) => c.id));
  state.activeClassEnrollments = await fetchActivityEnrollments(state.activeClassActivities.map((a) => a.id));
  setupRealtimeFrontDeskPush();
  state.feedbackPointsEarned = bonusRes.feedbackPts;
  state.mentorPointsOnly = bonusRes.mentorPts;
  state.mentorPointsEarned = bonusRes.total;

  if (!prof?.active_workshop_id && classes.length > 0 && classes[0].workshopId) {
    state.activeWorkshopId = classes[0].workshopId;
  }

  if (unseenMentorships.length > 0) {
    const totalNewPts = unseenMentorships.reduce((s, r) => s + (parseInt(r.points_awarded, 10) || 2), 0);
    const names = [...new Set(unseenMentorships.map((r) => r.learner_name).filter(Boolean))].join(', ');
    setTimeout(() => {
      showSpecialSplash(
        '🤝',
        t('bonus_received_splash_title'),
        `${t('bonus_received_splash_sub')} ${names}`,
        `+${totalNewPts} ${t('lbl_bonus_points').replace(':', '')}`
      );
    }, 600);
  }

  updateRoleButtons();
  updateViewFilterOptions();
  if (
    classes.length === 0 &&
    !localStorage.getItem('ms_hide_join_prompt') &&
    !isPasswordRecoveryFlow &&
    !hasInitialSkillDeepLink
  ) {
    setTimeout(() => {
      const resetModal = document.getElementById('resetPasswordModal');
      const resetOpen = resetModal && resetModal.style.display === 'flex';
      const skillModal = document.getElementById('enlargedHexModal');
      const skillOpen = skillModal && skillModal.style.display === 'flex';
      if (!isPasswordRecoveryFlow && !resetOpen && !skillOpen) {
        document.getElementById('joinPromptModal').style.display = 'flex';
      }
    }, 700);
  }
}

export async function reloadCatalogAndWorkshops() {
  const [catalog, wsData, locations] = await Promise.all([
    fetchCatalog(),
    fetchWorkshopsAndBranches(state.user?.id || null),
    fetchLocations()
  ]);
  state.allSkills = catalog.skills;
  state.skillGuides = catalog.guides || [];
  state.machines = catalog.machines || [];
  state.levelThresholds = catalog.thresholds;
  state.skillConnections = catalog.connections;
  state.availableCatalogLangs = catalog.availableCatalogLangs;
  state.workshops = wsData.workshops;
  state.myWorkshopIds = wsData.myWorkshopIds;
  state.branches = wsData.branches;
  state.subscriptions = wsData.subscriptions;
  state.locations = locations;
  localStorage.setItem('ms_allSkills', JSON.stringify(state.allSkills));
  populateLanguageSelects();
  updateWorkshopSelectorOptions();
  updateLocationSelectorOptions();
}

async function initData() {
  applyTheme(state.theme);
  applyTreeStyle(state.treeStyle);
  await loadTranslations(state.lang);
  setViewMode(state.viewMode);

  if (!supabaseClient) {
    state.userProgress = safeParseJson('ms_local_progress', {});
    state.userProofPaths = safeParseJson('ms_local_proofs', {});
    state.userGuideUsage = safeParseJson('ms_local_guide_usage', {});
    await renderApp();
    return;
  }

  try {
    const session = await getSession();
    if (session?.user) {
      await hydrateLoggedInUser(session.user);
    } else {
      state.user = null;
      state.role = 'student';
      state.userName = t('guest');
      state.avatarPath = '';
      state.userClassLabel = t('no_class');
      state.myWorkshopIds = new Set();
      state.userProgress = safeParseJson('ms_local_progress', {});
      state.userProofPaths = safeParseJson('ms_local_proofs', {});
      state.userGuideUsage = safeParseJson('ms_local_guide_usage', {});
      updateRoleButtons();
    }

    await reloadCatalogAndWorkshops();
  } catch (err) {
    console.error('Init error:', err);
    state.allSkills = safeParseJson('ms_allSkills', []);
    if (state.allSkills.length === 0) {
      const emptyTitle = document.getElementById('emptyTitle');
      const emptyDesc = document.getElementById('emptyDesc');
      if (emptyTitle) emptyTitle.textContent = t('offline_title');
      if (emptyDesc) emptyDesc.textContent = t('offline_desc');
    }
  }

  updateViewFilterOptions();
  await renderApp();
}

async function openSkillFromDeepLink(deepLink) {
  if (!deepLink?.skillId || isPasswordRecoveryFlow) return false;

  let needsRender = false;

  if (
    deepLink.workshopId &&
    state.workshops.some((w) => w.id === deepLink.workshopId) &&
    state.activeWorkshopId !== deepLink.workshopId
  ) {
    state.activeWorkshopId = deepLink.workshopId;
    updateWorkshopSelectorOptions();
    needsRender = true;
  }

  if (deepLink.lang && state.lang !== deepLink.lang) {
    await loadTranslations(deepLink.lang);
    updateViewFilterOptions();
    needsRender = true;
  }

  const targetLower = deepLink.skillId.toLowerCase();
  let foundSkill = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress, {
    applyMachineFilter: false
  }).find((s) => s.id.toLowerCase() === targetLower);

  if (!foundSkill && state.workshops.length > 0) {
    const orderedWorkshops = [
      ...state.workshops.filter((w) => w.is_default || w.id === DEFAULT_WORKSHOP_ID),
      ...state.workshops.filter((w) => !w.is_default && w.id !== DEFAULT_WORKSHOP_ID)
    ];
    for (const ws of orderedWorkshops) {
      if (ws.id === state.activeWorkshopId) continue;
      const match = resolveWorkshopSkills(ws.id, state.lang, state.userProgress, {
        applyMachineFilter: false
      }).find((s) => s.id.toLowerCase() === targetLower);
      if (match) {
        state.activeWorkshopId = ws.id;
        updateWorkshopSelectorOptions();
        foundSkill = match;
        needsRender = true;
        break;
      }
    }
  }

  if (!foundSkill) {
    const variants = state.allSkills.filter((s) => s.id.toLowerCase() === targetLower);
    if (variants.length > 0) {
      foundSkill =
        variants.find((v) => normalizeLang(v.lang) === state.lang && v.shortDesc) ||
        variants.find((v) => normalizeLang(v.lang) === 'en' && v.shortDesc) ||
        variants.find((v) => normalizeLang(v.lang) === 'da' && v.shortDesc) ||
        variants[0];
    }
  }

  if (!foundSkill) {
    if (needsRender) await renderApp();
    return false;
  }

  const { available } = getFilteredSkills();
  if (!available.some((s) => s.id.toLowerCase() === targetLower) && state.selectedViewFilter !== 'ALL') {
    state.selectedViewFilter = 'ALL';
    updateViewFilterOptions();
    needsRender = true;
  }

  const dom = foundSkill.domain || DOMAIN_MAP[foundSkill.cat] || '💻 Software';
  state.expandedDomains.add(dom);
  state.expandedCategories.add(foundSkill.cat);

  await renderApp();
  await openSkillEnlargedModal(
    foundSkill,
    null,
    false,
    state.userProgress,
    state.userProofPaths,
    deepLink.tab
  );
  return true;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value.trim();
  const fullName = document.getElementById('authName').value.trim();
  const prefLang = normalizeLang(document.getElementById('authPrefLang').value);
  const prefTheme = document.getElementById('authPrefTheme').value;

  try {
    let user;
    if (state.isSignUpMode) {
      if (!fullName) return alert(t('alert_fill_fullname'));
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName, preferred_language: prefLang, theme: prefTheme } }
      });
      if (error) throw error;
      user = data.user;
      alert(t('alert_user_created'));
    } else {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      user = data.user;
    }

    document.getElementById('authModal').style.display = 'none';
    if (user) {
      await hydrateLoggedInUser(user);
      await reloadCatalogAndWorkshops();
    }
    updateViewFilterOptions();
    await renderApp();
    if (user) {
      maybeAutoOpenFrontDeskOnEntry();
    }
  } catch (err) {
    alert(`${t('err_login')} ${err.message}`);
  }
}

async function handleSignOut() {
  if (hasUnsavedEditorChanges() && !confirm(t('confirm_logout_unsaved'))) return;
  await supabaseClient.auth.signOut();
  state.user = null;
  state.role = 'student';
  state.userName = t('guest');
  state.avatarPath = '';
  state.userClassLabel = t('no_class');
  state.enrolledClasses = [];
  state.managedClasses = [];
  state.activeClassActivities = [];
  state.frontDeskAutoShown = false;
  closeFrontDesk();
  subscribeToClassActivities([], () => {});
  state.myWorkshopIds = new Set();
  state.activeWorkshopId = DEFAULT_WORKSHOP_ID;
  localStorage.setItem('ms_activeWorkshopId', DEFAULT_WORKSHOP_ID);
  state.feedbackPointsEarned = 0;
  state.mentorPointsOnly = 0;
  state.mentorPointsEarned = 0;
  state.selectedViewFilter = 'MAKER_DEFAULT';
  state.userProgress = safeParseJson('ms_local_progress', {});
  state.userProofPaths = safeParseJson('ms_local_proofs', {});
  state.userGuideUsage = safeParseJson('ms_local_guide_usage', {});
  updateRoleButtons();
  await reloadCatalogAndWorkshops();
  updateViewFilterOptions();
  await renderApp();
}

async function renderTeamModal() {
  const staffSec = document.getElementById('teamStaffOverviewSection');
  const staffBody = document.getElementById('teamStaffOverviewBody');

  if (staffSec && staffBody) {
    if (state.user && roles.isStaff()) {
      staffSec.style.display = 'block';
      if (state.managedClasses.length === 0 && supabaseClient) {
        state.managedClasses = await fetchManagedClasses(state.user.id);
      }

      const combinedMap = new Map();
      state.managedClasses.forEach((c) => combinedMap.set(c.id, c));
      state.enrolledClasses.forEach((c) => {
        if (!combinedMap.has(c.id)) combinedMap.set(c.id, c);
      });
      const staffClasses = Array.from(combinedMap.values());

      if (staffClasses.length === 0) {
        staffBody.innerHTML = `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
            <span style="font-size:0.84rem; color:var(--text-muted);">${esc(t('team_no_managed_classes'))}</span>
            <button type="button" class="btn btn-sm" id="btnTeamOpenAdminFallback">${esc(t('team_btn_open_admin'))}</button>
          </div>
        `;
        staffBody.querySelector('#btnTeamOpenAdminFallback')?.addEventListener('click', () => {
          document.getElementById('teamModal').style.display = 'none';
          openAdminModal();
        });
      } else {
        const defaultClsId = staffClasses.some((c) => c.id === state.selectedViewFilter)
          ? state.selectedViewFilter
          : staffClasses[0].id;

        staffBody.innerHTML = `
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <select id="teamOverviewClassSelect" style="flex:1; min-width:170px;">
              ${staffClasses.map((c) => `<option value="${esc(c.id)}" ${c.id === defaultClsId ? 'selected' : ''}>👥 ${esc(c.name)} (${esc(c.code || '-')})</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm" id="btnTeamOpenClassOverview">${esc(t('team_btn_open_overview'))}</button>
            <button type="button" class="btn btn-sm btn-success" id="btnTeamOpenClassActivities">${esc(t('team_btn_open_activities'))}</button>
          </div>
        `;

        const openSelected = (tab) => {
          const cid = staffBody.querySelector('#teamOverviewClassSelect')?.value;
          const cls = staffClasses.find((c) => c.id === cid) || staffClasses[0];
          if (!cls) return;
          document.getElementById('teamModal').style.display = 'none';
          openClassOverviewModal(cls, tab);
        };
        staffBody.querySelector('#btnTeamOpenClassOverview')?.addEventListener('click', () => openSelected('tree'));
        staffBody.querySelector('#btnTeamOpenClassActivities')?.addEventListener('click', () => openSelected('activities'));
      }
    } else {
      staffSec.style.display = 'none';
      staffBody.innerHTML = '';
    }
  }

  const container = document.getElementById('userClassList');
  if (!state.user || state.enrolledClasses.length === 0) {
    container.innerHTML = `<span style="font-size:0.85rem; color:var(--text-muted);">${esc(t('no_class'))}</span>`;
    return;
  }

  container.innerHTML = '';
  state.enrolledClasses.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'class-tag';
    row.innerHTML = `
      <span><strong>${esc(c.name)}</strong> (${esc(t('lbl_code'))} <code style="color:var(--accent-primary);">${esc(c.code || '-')}</code>)</span>
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
        <span style="font-size:0.78rem;">${esc(c.requireValidation ? t('validation_required_badge') : t('validation_free_badge'))}</span>
      </div>
    `;
    if (roles.isStaff()) {
      const ovBtn = document.createElement('button');
      ovBtn.type = 'button';
      ovBtn.className = 'btn btn-sm btn-secondary';
      ovBtn.textContent = t('team_btn_open_overview');
      ovBtn.addEventListener('click', () => {
        document.getElementById('teamModal').style.display = 'none';
        openClassOverviewModal(c, 'tree');
      });
      row.querySelector('div').appendChild(ovBtn);
    }
    container.appendChild(row);
  });
}

async function handleJoinCode(inputId, closeModalId) {
  if (!state.user) return alert(t('alert_login_join'));
  const input = document.getElementById(inputId);
  const code = input.value.trim().toUpperCase();
  if (code.length !== 5) return alert(t('join_code_desc'));

  try {
    const cls = await joinClassByCode(state.user.id, code);
    input.value = '';
    if (closeModalId) document.getElementById(closeModalId).style.display = 'none';
    state.enrolledClasses = await fetchEnrolledClasses(state.user.id);
    state.userClassLabel = state.enrolledClasses.map((c) => c.name).join(', ');
    if (cls.workshop_id) {
      state.activeWorkshopId = cls.workshop_id;
      localStorage.setItem('ms_activeWorkshopId', cls.workshop_id);
      updateWorkshopSelectorOptions();
    }
    state.selectedViewFilter = cls.id;
    updateViewFilterOptions();
    await refreshUserClassActivities({ autoOpenOnPush: false });
    setupRealtimeFrontDeskPush();
    renderTeamModal();
    await renderApp();
    alert(tf('alert_joined_class', { name: cls.name }));
    maybeAutoOpenFrontDeskOnEntry();
  } catch (err) {
    alert(err.message);
  }
}

function showSpecialSplash(icon, header, sub, title) {
  document.getElementById('splashIcon').textContent = icon;
  document.getElementById('splashHeader').textContent = header;
  document.getElementById('splashSub').textContent = sub;
  document.getElementById('splashTitleText').textContent = title;
  document.getElementById('titleSplash').style.display = 'flex';
  triggerScreenShake();
  fireSideConfetti();
}

function getTutSteps() {
  return [
    { targetId: 'authBtn', title: t('tut_1_title'), text: t('tut_1_text'), pos: { top: '76px', right: '20px' } },
    { targetId: 'teamBtn', title: t('tut_2_title'), text: t('tut_2_text'), pos: { top: '76px', right: '110px' } },
    { targetId: 'adminBtn', title: t('tut_3_title'), text: t('tut_3_text'), pos: { top: '76px', right: '200px' } },
    { targetId: 'honeycombGrid', title: t('tut_4_title'), text: t('tut_4_text'), pos: { top: '42%', left: '50%', transform: 'translate(-50%,-50%)' } },
    { targetId: 'targetUser', title: t('tut_5_title'), text: t('tut_5_text'), pos: { bottom: '66px', left: '20px' } }
  ];
}

function showTutStep() {
  document.querySelectorAll('.highlight-target').forEach((el) => el.classList.remove('highlight-target'));
  const steps = getTutSteps();
  const step = steps[tutStep];
  document.getElementById('tutTitle').textContent = step.title;
  document.getElementById('tutText').textContent = step.text;
  document.getElementById('tutStepCount').textContent = `${t('tut_step')} ${tutStep + 1} / ${steps.length}`;

  const box = document.getElementById('tutorialBox');
  box.style.top = step.pos.top || 'auto';
  box.style.bottom = step.pos.bottom || 'auto';
  box.style.left = step.pos.left || 'auto';
  box.style.right = step.pos.right || 'auto';
  box.style.transform = step.pos.transform || 'none';

  document.getElementById(step.targetId)?.classList.add('highlight-target');
  document.getElementById('tutNextBtn').textContent = tutStep === steps.length - 1 ? t('tut_finish') : t('tut_next');
}

function startTutorial() {
  tutStep = 0;
  document.getElementById('tutorialOverlay').style.display = 'block';
  document.getElementById('tutorialBox').style.display = 'block';
  showTutStep();
}

function closeTutorial() {
  document.querySelectorAll('.highlight-target').forEach((el) => el.classList.remove('highlight-target'));
  document.getElementById('tutorialOverlay').style.display = 'none';
  document.getElementById('tutorialBox').style.display = 'none';
  localStorage.setItem('ms_hasSeenTutorial', 'true');
}

function wireEvents() {
  document.getElementById('workshopSelect')?.addEventListener('change', (e) => setActiveWorkshop(e.target.value, true));
  document.getElementById('locationSelect')?.addEventListener('change', (e) => {
    state.activeLocationId = e.target.value || '';
    localStorage.setItem('ms_activeLocationId', state.activeLocationId);
    renderApp();
  });
  document.getElementById('userLangSelect').addEventListener('change', (e) => handleLanguageChange(e.target.value));
  document.getElementById('settingsLangSelect').addEventListener('change', (e) => handleLanguageChange(e.target.value));
  document.getElementById('userViewFilterSelect').addEventListener('change', (e) => {
    state.selectedViewFilter = e.target.value;
    localStorage.setItem('ms_selectedViewFilter', e.target.value);
    const cls = state.enrolledClasses.find((c) => c.id === e.target.value);
    if (cls?.workshopId && cls.workshopId !== state.activeWorkshopId) {
      setActiveWorkshop(cls.workshopId, true);
      return;
    }
    state.expandedDomains.clear();
    state.expandedCategories.clear();
    renderApp();
  });

  document.getElementById('btnModeTree').addEventListener('click', () => setViewMode('tree'));
  document.getElementById('btnModeList').addEventListener('click', () => setViewMode('list'));

  document.getElementById('printBtn').addEventListener('click', () => {
    const { available } = getFilteredSkills();
    renderPrintSheet(document.getElementById('printOnlyContainer'), available, state.userProgress);
    window.print();
  });

  document.getElementById('settingsBtn').addEventListener('click', () => {
    applyTheme(state.theme);
    applyTreeStyle(state.treeStyle);
    document.getElementById('settingsModal').style.display = 'flex';
  });
  document.getElementById('btnCloseSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').style.display = 'none';
  });
  document.getElementById('btnDoneSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').style.display = 'none';
  });

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => handleThemeChange(btn.dataset.themeChoice));
  });
  document.querySelectorAll('[data-tree-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTreeStyle(btn.dataset.treeStyle);
      if (state.viewMode !== 'tree') setViewMode('tree');
      else renderApp();
    });
  });
  document.getElementById('authPrefTheme').addEventListener('change', (e) => handleThemeChange(e.target.value));

  document.getElementById('frontDeskBtn')?.addEventListener('click', () => {
    openFrontDesk({ force: true, autoTriggered: false });
  });
  document.getElementById('teamBtn').addEventListener('click', () => {
    renderTeamModal();
    document.getElementById('teamModal').style.display = 'flex';
  });
  document.getElementById('btnCloseTeamTop').addEventListener('click', () => { document.getElementById('teamModal').style.display = 'none'; });
  document.getElementById('btnCloseTeamBottom').addEventListener('click', () => { document.getElementById('teamModal').style.display = 'none'; });
  document.getElementById('btnJoinClass').addEventListener('click', () => handleJoinCode('joinCodeInput', null));

  document.getElementById('btnPromptJoin').addEventListener('click', () => handleJoinCode('promptJoinCodeInput', 'joinPromptModal'));
  document.getElementById('btnCloseJoinPrompt').addEventListener('click', () => {
    if (document.getElementById('dontShowJoinPromptAgain').checked) localStorage.setItem('ms_hide_join_prompt', 'true');
    document.getElementById('joinPromptModal').style.display = 'none';
  });

  document.getElementById('authBtn').addEventListener('click', () => {
    if (state.user) handleSignOut();
    else document.getElementById('authModal').style.display = 'flex';
  });
  document.getElementById('btnCancelAuth').addEventListener('click', () => { document.getElementById('authModal').style.display = 'none'; });
  document.getElementById('authForm').addEventListener('submit', handleAuthSubmit);
  document.getElementById('authToggleLink').addEventListener('click', () => {
    state.isSignUpMode = !state.isSignUpMode;
    document.getElementById('nameInputWrapper').style.display = state.isSignUpMode ? 'block' : 'none';
    const forgotBtn = document.getElementById('btnForgotPassword');
    if (forgotBtn) forgotBtn.style.display = state.isSignUpMode ? 'none' : 'inline-flex';
    applyTranslations();
  });

  document.getElementById('btnForgotPassword')?.addEventListener('click', async () => {
    let email = document.getElementById('authEmail').value.trim();
    if (!email) {
      email = (prompt(t('prompt_reset_email')) || '').trim();
    }
    if (!email) return;
    try {
      await sendPasswordResetEmail(email);
      alert(t('forgot_password_sent'));
    } catch (err) {
      alert(`${t('err_send_reset')} ${err.message}`);
    }
  });

  document.getElementById('btnCancelResetPwd')?.addEventListener('click', closeResetPasswordModal);

  document.getElementById('resetPasswordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pwd = document.getElementById('newPasswordInput').value.trim();
    if (pwd.length < 6) return alert(t('alert_pwd_min'));
    try {
      await updateUserPassword(pwd);
      document.getElementById('newPasswordInput').value = '';
      closeResetPasswordModal();
      alert(t('alert_pwd_updated'));
    } catch (err) {
      alert(`${t('err_update_pwd')} ${err.message}`);
    }
  });

  document.getElementById('createCustomBtn').addEventListener('click', openCustomSkillModal);
  document.getElementById('adminBtn').addEventListener('click', openAdminModal);
  document.getElementById('adminLiveEditBtn').addEventListener('click', () => openVisualEditor());
  document.getElementById('btnCloseSplash').addEventListener('click', () => { document.getElementById('titleSplash').style.display = 'none'; });

  document.getElementById('footerBonusBtn')?.addEventListener('click', openMyBonusHistoryModal);
  document.getElementById('btnCloseBonusHistory')?.addEventListener('click', () => {
    document.getElementById('bonusHistoryModal').style.display = 'none';
  });
  document.getElementById('btnDoneBonusHistory')?.addEventListener('click', () => {
    document.getElementById('bonusHistoryModal').style.display = 'none';
  });
  document.getElementById('btnCloseBranchInfo')?.addEventListener('click', () => {
    document.getElementById('branchInfoModal').style.display = 'none';
  });
  document.getElementById('btnDoneBranchInfo')?.addEventListener('click', () => {
    document.getElementById('branchInfoModal').style.display = 'none';
  });

  const backdropCloseMap = [
    ['adminModal', closeAdminModal],
    ['customSkillModal', closeCustomSkillModal],
    ['studentTreeModal', closeStudentTreeModal],
    ['classOverviewModal', closeClassOverviewModal],
    ['settingsModal', () => { document.getElementById('settingsModal').style.display = 'none'; }],
    ['teamModal', () => { document.getElementById('teamModal').style.display = 'none'; }],
    ['authModal', () => { document.getElementById('authModal').style.display = 'none'; }],
    ['resetPasswordModal', closeResetPasswordModal],
    ['joinPromptModal', () => { document.getElementById('joinPromptModal').style.display = 'none'; }],
    ['bonusHistoryModal', () => { document.getElementById('bonusHistoryModal').style.display = 'none'; }],
    ['branchInfoModal', () => { document.getElementById('branchInfoModal').style.display = 'none'; }],
    ['titleSplash', () => { document.getElementById('titleSplash').style.display = 'none'; }]
  ];
  backdropCloseMap.forEach(([id, closeFn]) => {
    document.getElementById(id)?.addEventListener('click', (e) => {
      if (e.target.id === id) closeFn();
    });
  });

  document.getElementById('guideBtn').addEventListener('click', startTutorial);
  document.getElementById('btnTutSkip').addEventListener('click', closeTutorial);
  document.getElementById('tutNextBtn').addEventListener('click', () => {
    if (tutStep < getTutSteps().length - 1) { tutStep++; showTutStep(); }
    else closeTutorial();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const guideViewer = document.getElementById('guideViewerModal');
    if (guideViewer && guideViewer.style.display === 'flex') { closeGuideViewerModal(); return; }
    const quickFb = document.getElementById('quickFeedbackModal');
    if (quickFb && quickFb.style.display === 'flex') { closeQuickFeedbackPopup(); return; }
    if (document.getElementById('classSkillMissingModal').style.display === 'flex') return closeClassSkillMissingModal();
    if (document.getElementById('classOverviewModal').style.display === 'flex') return closeClassOverviewModal();
    if (document.getElementById('enlargedHexModal').style.display === 'flex') return closeEnlargedHexModal();
    if (document.getElementById('studentTreeModal').style.display === 'flex') return closeStudentTreeModal();
    if (document.getElementById('customSkillModal').style.display === 'flex') return closeCustomSkillModal();
    if (document.getElementById('visualEditorModal').style.display === 'flex') return attemptCloseVisualEditor();
    if (document.getElementById('adminModal').style.display === 'flex') return closeAdminModal();
    if (state.frontDeskOpen) return closeFrontDesk();
    closeResetPasswordModal();
    ['settingsModal', 'teamModal', 'authModal', 'joinPromptModal', 'bonusHistoryModal', 'branchInfoModal', 'titleSplash'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  });
}

window.addEventListener('DOMContentLoaded', async () => {
  initFrontDesk({
    getAvailableSkills: () => getFilteredSkills().available,
    onOpenSkill: openSkillEnlargedModal,
    onEnrollmentsChanged: () => refreshUserClassActivities({ autoOpenOnPush: false })
  });
  initSkillModal({
    onStateChanged: renderApp,
    onOpenEditorForSkill: openVisualEditorForSkill,
    onStudentTreeChanged: renderStudentTreeOverlay,
    onShowSplash: showSpecialSplash,
    onSkillCompleted: () => handleSkillCompletedForFrontDesk()
  });
  initCustomSkillModal({ onCatalogChanged: () => { updateViewFilterOptions(); renderApp(); } });
  initVisualEditor({
    onCatalogChanged: async () => {
      await reloadCatalogAndWorkshops();
      updateViewFilterOptions();
      renderApp();
    }
  });
  initAdminView({
    onAppChanged: () => { updateViewFilterOptions(); renderApp(); },
    onActivitiesChanged: () => refreshUserClassActivities({ autoOpenOnPush: false }),
    onOpenSkill: openSkillEnlargedModal,
    onOpenEditor: openVisualEditor,
    onReloadAll: initData,
    onWorkshopChanged: (wsId) => setActiveWorkshop(wsId, true)
  });

  initModalFocusManagement();
  wireEvents();
  if (supabaseClient) {
    supabaseClient.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        isPasswordRecoveryFlow = true;
        const joinEl = document.getElementById('joinPromptModal');
        if (joinEl) joinEl.style.display = 'none';
        document.getElementById('resetPasswordModal').style.display = 'flex';
      }
    });
  }
  await initData();
  const openedDeepLink = await openSkillFromDeepLink(initialDeepLink);
  if (!openedDeepLink && state.user && !isPasswordRecoveryFlow) {
    maybeAutoOpenFrontDeskOnEntry();
  }

  if (!localStorage.getItem('ms_hasSeenTutorial') && !isPasswordRecoveryFlow && !openedDeepLink) {
    setTimeout(() => {
      const resetModal = document.getElementById('resetPasswordModal');
      const resetOpen = resetModal && resetModal.style.display === 'flex';
      const skillModal = document.getElementById('enlargedHexModal');
      const skillOpen = skillModal && skillModal.style.display === 'flex';
      if (!isPasswordRecoveryFlow && !resetOpen && !skillOpen) startTutorial();
    }, 500);
  }
});

async function openMyBonusHistoryModal() {
  const modal = document.getElementById('bonusHistoryModal');
  const summaryEl = document.getElementById('bonusHistorySummary');
  const listEl = document.getElementById('bonusHistoryList');
  if (!modal) return;

  summaryEl.textContent = tf('bonus_summary_line', {
    fb: state.feedbackPointsEarned,
    mentor: state.mentorPointsOnly,
    total: state.mentorPointsEarned
  });
  if (!state.user || !supabaseClient) {
    listEl.innerHTML = `<div class="history-empty">${esc(t('fb_login_required'))}</div>`;
    modal.style.display = 'flex';
    return;
  }

  listEl.innerHTML = `<div class="history-empty">${esc(t('loading_short'))}</div>`;
  modal.style.display = 'flex';

  const rows = await fetchMentorshipHistory(state.user.id);
  if (!rows.length) {
    listEl.innerHTML = `<div class="history-empty">${esc(t('bonus_history_empty'))}</div>`;
    return;
  }

  const langSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);
  const skillMap = new Map(state.allSkills.map((s) => [s.id, s]));
  langSkills.forEach((s) => skillMap.set(s.id, s));

  listEl.innerHTML = rows
    .map((r) => {
      const sk = skillMap.get(r.skill_id);
      const dt = r.created_at
        ? new Date(r.created_at).toLocaleDateString(getDateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
        : '';
      return `
        <div class="history-entry-row" style="margin-bottom:8px;">
          <div>
            <strong>${esc(r.learner_name)}</strong> — ${esc(sk?.shortDesc || r.skill_id)}<br>
            <span class="history-entry-meta">${esc(dt)}${sk?.cat ? ` • ${esc(sk.cat)}` : ''}</span>
          </div>
          <strong style="color:var(--active-achieved); white-space:nowrap;">+${r.points_awarded} pt</strong>
        </div>
      `;
    })
    .join('');
}

function openBranchInfoModal(catName, branchId = null) {
  const modal = document.getElementById('branchInfoModal');
  const badgeEl = document.getElementById('branchInfoLocationBadge');
  const titleEl = document.getElementById('branchInfoTitle');
  const bodyEl = document.getElementById('branchInfoBody');
  if (!modal) return;

  const loc = getActiveLocation();
  titleEl.textContent = catName;
  badgeEl.textContent = loc ? `📍 ${loc.name}` : t('branch_info_title');

  if (!loc) {
    bodyEl.innerHTML = `<p style="color:var(--text-muted); font-size:0.9rem;">${esc(t('branch_info_no_location'))}</p>`;
    modal.style.display = 'flex';
    return;
  }

  const branchMachines = getLocationBranchMachines(loc, catName, branchId);
  const rawSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress, {
    applyMachineFilter: false
  }).filter((s) => s.cat === catName);
  const unlockInfo = getUnlockedMachineIdsForBranch(catName, rawSkills, state.userProgress, loc);

  const item =
    (branchId && loc.branchItemsById?.[branchId]) ||
    loc.branchItems?.[catName] ||
    loc.branchItems?.[getCanonicalCategory(catName)] ||
    loc.branchItems?.[getPairedCategory(catName)] ||
    null;

  let html = '';

  if (branchMachines.all.length > 0) {
    const getRankRoleName = (rk) => {
      if (rk === 'A') return t('rank_role_A');
      if (rk === 'B') return t('rank_role_B');
      if (rk === 'C') return t('rank_role_C');
      return tf('rank_role_other', { rank: rk });
    };
    html += `<div style="display:flex; flex-direction:column; gap:8px; margin:8px 0 12px 0;">`;
    branchMachines.all.forEach((entry) => {
      const m = entry.machine;
      const rk = entry.rankLabel || (entry.isPrimary ? 'A' : 'B');
      const roleName = getRankRoleName(rk);
      const isUnlocked = entry.isPrimary || unlockInfo.unlockedIds.has(entry.machineId);
      const roleText = entry.isPrimary
        ? tf('branch_rank_primary', { rank: rk, role: roleName })
        : (isUnlocked
            ? tf('branch_rank_unlocked', { rank: rk, role: roleName })
            : tf('branch_rank_locked', { rank: rk, role: roleName, lvl: entry.unlockAfterPrimaryLevel }));
      const badgeCls = entry.isPrimary
        ? 'primary'
        : (isUnlocked ? 'unlocked' : (rk === 'C' ? 'tertiary' : 'secondary'));
      html += `
        <div style="background:var(--inner-bg); border:1.5px solid ${entry.isPrimary ? 'var(--accent-primary)' : 'var(--inactive-border)'}; border-radius:8px; padding:10px 12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="color:var(--text-main); display:inline-flex; align-items:center; gap:6px;">
              <span class="machine-rank-pill rank-${esc(rk.toLowerCase())}">${esc(rk)}</span>
              <span>⚙️ ${esc(m.name)}</span>
            </strong>
            <span class="machine-role-badge ${badgeCls}">${esc(roleText)}</span>
          </div>
          ${m.imageUrl && /^https?:\/\//i.test(m.imageUrl) ? `<img src="${esc(m.imageUrl)}" alt="${esc(m.name)}" class="branch-info-hero" style="max-height:160px;">` : ''}
          ${m.description ? `<p style="font-size:0.84rem; color:var(--text-muted); margin:6px 0 0 0;">${esc(m.description)}</p>` : ''}
        </div>
      `;
    });
    html += `</div>`;
  }

  if (item && (item.title || item.description || item.imageUrl)) {
    if (item.title) {
      html += `<h3 style="margin:6px 0 4px 0; color:var(--accent-primary); font-size:1.05rem;">${esc(item.title)}</h3>`;
    }
    if (item.imageUrl && /^https?:\/\//i.test(item.imageUrl)) {
      html += `<img src="${esc(item.imageUrl)}" alt="${esc(item.title || catName)}" class="branch-info-hero">`;
    }
    if (item.description) {
      html += `<p style="font-size:0.9rem; line-height:1.5; margin:6px 0 12px 0;">${esc(item.description)}</p>`;
    }
  } else if (branchMachines.all.length === 0) {
    html += `<p style="color:var(--text-muted); font-size:0.88rem; font-style:italic;">${esc(t('branch_info_no_equipment'))}</p>`;
  }

  if (loc.description || (loc.workshopImages && loc.workshopImages.length > 0)) {
    html += `<hr style="border:none; border-top:1px solid var(--inactive-border); margin:12px 0;">`;
    html += `<strong style="font-size:0.86rem; color:var(--accent-primary);">📍 ${esc(loc.name)}</strong>`;
    if (loc.description) {
      html += `<p style="font-size:0.84rem; color:var(--text-muted); margin:4px 0 8px 0;">${esc(loc.description)}</p>`;
    }
    if (loc.workshopImages?.length) {
      html += `<div style="font-size:0.8rem; font-weight:700; color:var(--text-muted);">${esc(t('branch_info_workshop_photos'))}</div>`;
      html += `<div class="branch-workshop-gallery">${loc.workshopImages
        .filter((u) => /^https?:\/\//i.test(u))
        .map((u) => `<img src="${esc(u)}" alt="${esc(loc.name)}" onclick="window.open('${esc(u)}','_blank','noopener')">`)
        .join('')}</div>`;
    }
  }

  bodyEl.innerHTML = html;
  modal.style.display = 'flex';
}
