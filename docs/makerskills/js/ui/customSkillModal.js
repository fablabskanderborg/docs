import { state, roles } from '../state.js';
import { t } from '../i18n.js';
import { esc, sortCategoriesConsistently } from '../utils.js';
import { createCustomSkill } from '../api.js';
import { getMasteredBranches, resolveWorkshopSkills } from '../engine/progression.js';

let onCatalogChanged = () => {};

export function initCustomSkillModal(cbs) {
  onCatalogChanged = cbs.onCatalogChanged;

  document.getElementById('btnCloseCustomModal').addEventListener('click', closeCustomSkillModal);
  document.getElementById('btnCancelCustomModal').addEventListener('click', closeCustomSkillModal);
  document.getElementById('customSkillForm').addEventListener('submit', handleSubmitCustomSkill);
}

export function getAllowedCustomBranches() {
  const wsSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress).filter((s) => s.isOfficial);
  if (roles.canCreateAnyCustomSkill()) {
    return sortCategoriesConsistently([...new Set(wsSkills.map((s) => s.cat))]);
  }
  return sortCategoriesConsistently(getMasteredBranches(wsSkills, state.userProgress));
}

export function updateCustomSkillButtonVisibility() {
  const btn = document.getElementById('createCustomBtn');
  if (!btn) return;
  if (!state.user) {
    btn.style.display = 'none';
    return;
  }
  const allowed = getAllowedCustomBranches();
  btn.style.display = allowed.length > 0 ? 'inline-flex' : 'none';
}

export function openCustomSkillModal() {
  const allowed = getAllowedCustomBranches();
  if (allowed.length === 0) {
    alert(t('custom_no_mastered'));
    return;
  }

  document.getElementById('customModalDesc').textContent = roles.canCreateAnyCustomSkill()
    ? t('custom_modal_desc_superuser')
    : t('custom_modal_desc_student');

  const sel = document.getElementById('customBranchSelect');
  sel.innerHTML = allowed.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');

  document.getElementById('customShortDesc').value = '';
  document.getElementById('customFullDesc').value = '';
  document.getElementById('customGuideText').value = '';
  document.getElementById('customLevelInput').value = 5;
  document.getElementById('customPointsInput').value = 15;
  document.getElementById('customSkillModal').style.display = 'flex';
}

export function closeCustomSkillModal() {
  document.getElementById('customSkillModal').style.display = 'none';
}

async function handleSubmitCustomSkill(e) {
  e.preventDefault();
  if (!state.user) return;

  const cat = document.getElementById('customBranchSelect').value;
  const level = Math.max(1, parseInt(document.getElementById('customLevelInput').value, 10) || 5);
  const points = Math.max(5, parseInt(document.getElementById('customPointsInput').value, 10) || 15);
  const shortDesc = document.getElementById('customShortDesc').value.trim();
  const fullDesc = document.getElementById('customFullDesc').value.trim();
  const guideText = document.getElementById('customGuideText').value.trim();

  if (!cat || !shortDesc || !fullDesc) return;

  const wsSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);
  const sample = wsSkills.find((s) => s.cat === cat);
  const id = `CUSTOM_${cat.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X')}_${Date.now().toString(36).toUpperCase()}`;

  try {
    const created = await createCustomSkill({
      id,
      lang: state.lang,
      branchId: sample?.branchId || null,
      domain: sample?.domain || '💻 Software',
      cat,
      catTitle: '#',
      subCat: t('custom_badge'),
      level,
      points,
      svg: sample?.svg || 'sparkles',
      shortDesc,
      fullDesc,
      guideUrl: '',
      guideText,
      infoText: '',
      isOfficial: false,
      createdBy: state.user.id,
      visibility: roles.canCreateAnyCustomSkill() ? 'public' : 'staff_and_owner',
      version: 1
    });

    state.allSkills.push(created);
    closeCustomSkillModal();
    onCatalogChanged();
    alert(t('custom_created_alert'));
  } catch (err) {
    alert(`${t('err_create_custom')} ${err.message}`);
  }
}
