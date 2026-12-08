import { DEFAULT_POINTS, DOMAIN_MAP } from '../config.js';
import { state, roles } from '../state.js';
import { t } from '../i18n.js';
import {
  downloadCSV,
  esc,
  generate5LetterCode,
  parseCSVLine,
  refreshIcons,
  sanitizeIcon,
  sortCategoriesConsistently
} from '../utils.js';
import {
  deleteSkill,
  fetchCatalog,
  fetchEnrolledClasses,
  fetchFeedbackSummary,
  promoteSkillToOfficial,
  supabaseClient,
  teacherSetStudentSkill
} from '../api.js';
import { calculateGlobalTitle, isSkillAchieved, isSkillPending } from '../engine/progression.js';
import { renderMolecularIntoContainer } from './molecularView.js';
import { renderHexViewIntoContainer } from './hexView.js';

let cbs = {};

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
      localStorage.clear();
      location.reload();
    }
  });

  document.getElementById('btnCloseStudentTree').addEventListener('click', closeStudentTreeModal);
  document.getElementById('btnApproveAllPending').addEventListener('click', approveAllPendingForInspected);
}

export async function openAdminModal() {
  if (!roles.canManageClasses()) return;
  document.getElementById('adminRoleSubtitle').textContent = `Logget ind som: ${t(`role_${state.role}`)}`;
  document.getElementById('adminOnlyEditorCard').style.display = roles.canEditOfficialTree() ? 'block' : 'none';
  document.getElementById('adminModal').style.display = 'flex';
  await renderAdminContent();
}

export function closeAdminModal() {
  document.getElementById('adminModal').style.display = 'none';
  cbs.onAppChanged();
}

async function renderAdminContent() {
  renderGlobalCategoryToggles();
  renderCustomSkillsForStaff();
  await renderManagedClasses();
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

    btns.append(valBtn, catBtn, stuBtn, delBtn);
    tag.appendChild(btns);
    container.appendChild(tag);
  });
}

async function handleCreateClass() {
  const nameInput = document.getElementById('newClassNameInput');
  const reqVal = document.getElementById('newClassRequireValidation').checked;
  const name = nameInput.value.trim();
  if (!name || !state.user) return;

  const { error } = await supabaseClient.from('classes').insert({
    name,
    invite_code: generate5LetterCode(),
    created_by: state.user.id,
    require_validation: reqVal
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

  const { data: members } = await supabaseClient.from('class_members').select('user_id').eq('class_id', cls.id);
  if (!members?.length) {
    list.innerHTML = '<span style="color:var(--text-muted);">Ingen elever tilmeldt endnu.</span>';
    return;
  }

  const ids = members.map((m) => m.user_id);
  const [profRes, skillsRes] = await Promise.all([
    supabaseClient.from('profiles').select('id, full_name, username').in('id', ids),
    supabaseClient.from('user_skills').select('*').in('user_id', ids)
  ]);

  let classSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
  if (cls.active_categories?.length) {
    const allowedIds = new Set(state.allSkills.filter((s) => cls.active_categories.includes(s.cat)).map((s) => s.id));
    classSkills = classSkills.filter((s) => allowedIds.has(s.id));
  }

  list.innerHTML = '';
  members.forEach((m) => {
    const prof = profRes.data?.find((p) => p.id === m.user_id);
    const name = prof?.full_name || prof?.username || `Elev (${m.user_id.slice(0, 5)})`;
    const prog = {};
    const proofs = {};
    (skillsRes.data || [])
      .filter((r) => r.user_id === m.user_id)
      .forEach((r) => {
        prog[r.skill_id] = r.status || 'achieved';
        if (r.proof_image_url) proofs[r.skill_id] = r.proof_image_url;
      });

    const done = classSkills.filter((s) => isSkillAchieved(prog, s.id)).length;
    const pending = classSkills.filter((s) => isSkillPending(prog, s.id)).length;
    const title = calculateGlobalTitle(state.allSkills.filter((s) => (s.lang || 'da') === state.lang), prog);

    const row = document.createElement('div');
    row.className = 'student-row';
    row.innerHTML = `
      <div>
        <strong>${esc(name)}</strong>
        ${pending > 0 ? `<span style="margin-left:6px; background:var(--pending-btn-bg); color:#fff; padding:2px 8px; border-radius:999px; font-size:0.74rem;">⏳ ${pending} afventer</span>` : ''}
        <br><span style="font-size:0.78rem; color:var(--accent-primary);">${esc(title)}</span>
      </div>
    `;

    const right = document.createElement('div');
    right.style.cssText = 'display:flex; align-items:center; gap:10px;';
    right.innerHTML = `<span><strong style="color:var(--active-achieved);">${done}</strong> / ${classSkills.length}</span>`;

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn btn-sm';
    viewBtn.textContent = `👁️ ${t('student_view')}`;
    viewBtn.addEventListener('click', () => {
      state.inspectedStudent = {
        id: m.user_id,
        name,
        progress: prog,
        proofs,
        cls
      };
      renderStudentTreeOverlay();
    });
    right.appendChild(viewBtn);
    row.appendChild(right);
    list.appendChild(row);
  });
}

export async function renderStudentTreeOverlay() {
  const stu = state.inspectedStudent;
  if (!stu) return;

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
  let inspectSkills = langSkills;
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

  const approveBtn = document.getElementById('btnApproveAllPending');
  approveBtn.style.display = pending.length > 0 ? 'inline-flex' : 'none';
  document.getElementById('pendingApproveCount').textContent = String(pending.length);

  const targetContainer = document.getElementById('studentHoneycombGrid');
  if (state.treeStyle === 'hex') {
    renderHexViewIntoContainer(targetContainer, inspectSkills, stu.progress, {
      isReadOnly: true,
      proofMap: stu.proofs,
      onOpenSkill: cbs.onOpenSkill,
      onRequestRender: renderStudentTreeOverlay
    });
  } else {
    await renderMolecularIntoContainer(targetContainer, inspectSkills, stu.progress, {
      isReadOnly: true,
      proofMap: stu.proofs,
      onOpenSkill: cbs.onOpenSkill,
      onRequestRender: renderStudentTreeOverlay
    });
  }

  document.getElementById('studentTreeModal').style.display = 'flex';
  refreshIcons();
}

async function approveAllPendingForInspected() {
  const stu = state.inspectedStudent;
  if (!stu || !state.user) return;
  const pendingIds = Object.keys(stu.progress).filter((id) => stu.progress[id] === 'pending');

  for (const skillId of pendingIds) {
    await teacherSetStudentSkill(stu.id, skillId, 'achieved', state.user.id);
    stu.progress[skillId] = 'achieved';
  }
  await renderStudentTreeOverlay();
  if (stu.cls) await viewClassProgress(stu.cls);
}

function closeStudentTreeModal() {
  document.getElementById('studentTreeModal').style.display = 'none';
  document.getElementById('studentHoneycombGrid').innerHTML = '';
  state.inspectedStudent = null;
  state.studentViewExpandedDomains.clear();
  state.studentViewExpandedCategories.clear();
}

async function handleCsvUpload() {
  if (!roles.canEditOfficialTree()) return;
  const file = document.getElementById('csvFileInput').files?.[0];
  if (!file) return alert('Vælg en CSV-fil først.');

  const text = await file.text();
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return;

  const h = parseCSVLine(lines[0]).map((x) => x.toLowerCase().trim());
  const idx = (names) => h.findIndex((col) => names.includes(col));

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const v = parseCSVLine(lines[i]);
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
