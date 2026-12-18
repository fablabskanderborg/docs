import {
  DEFAULT_POINTS,
  DEFAULT_WORKSHOP_ID,
  DOMAIN_MAP,
  PROOF_BUCKET,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  UI_LOCALE_CODES,
  getCanonicalCategory,
  normalizeLang
} from './config.js';
import { state, roles } from './state.js';
import { getDateLocale, t, tf } from './i18n.js';
import { compressImageToBlob, sanitizeIcon } from './utils.js';

export const supabaseClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

export function skillRowFromDb(s) {
  return {
    lang: normalizeLang(s.lang),
    branchId: s.branch_id || null,
    machineId: s.machine_id || null,
    domain: s.domain || DOMAIN_MAP[s.category] || '💻 Software',
    cat: s.category,
    catTitle: s.category_title || '#',
    subCat: s.subcategory || '',
    id: s.id,
    level: parseInt(s.level, 10) || 1,
    points: s.points !== null && s.points !== undefined ? parseInt(s.points, 10) : DEFAULT_POINTS,
    svg: sanitizeIcon(s.svg_icon),
    shortDesc: s.short_desc || '',
    fullDesc: s.full_desc || '',
    guideUrl: s.guide_url || '',
    guideText: s.guide_text || '',
    infoText: s.info_text || '',
    isOfficial: s.is_official !== false,
    requireProof: !!s.require_proof,
    archivedAt: s.archived_at || null,
    createdBy: s.created_by || null,
    visibility: s.visibility || 'public',
    version: parseInt(s.version, 10) || 1
  };
}

export function skillRowToDb(s) {
  const row = {
    id: s.id,
    lang: normalizeLang(s.lang),
    domain: s.domain || DOMAIN_MAP[s.cat] || '💻 Software',
    category: s.cat,
    category_title: s.catTitle || '#',
    subcategory: s.subCat || '',
    level: parseInt(s.level, 10) || 1,
    points: parseInt(s.points, 10) || DEFAULT_POINTS,
    svg_icon: sanitizeIcon(s.svg),
    short_desc: (s.shortDesc || '').trim(),
    full_desc: (s.fullDesc || '').trim(),
    guide_url: (s.guideUrl || '').trim(),
    guide_text: (s.guideText || '').trim(),
    info_text: (s.infoText || '').trim(),
    is_official: s.isOfficial !== false,
    require_proof: !!s.requireProof,
    machine_id: s.machineId || null,
    created_by: s.createdBy || null,
    visibility: s.visibility || 'public',
    version: parseInt(s.version, 10) || 1
  };
  if (s.branchId) row.branch_id = s.branchId;
  if (s.archivedAt !== undefined) row.archived_at = s.archivedAt;
  return row;
}

export function guideRowFromDb(g) {
  return {
    id: g.id,
    skillId: g.skill_id,
    lang: normalizeLang(g.lang),
    title: g.title || '',
    guideType: g.guide_type || 'url',
    url: g.url || '',
    content: g.content || '',
    machineId: g.machine_id || null,
    sortOrder: parseInt(g.sort_order, 10) || 100,
    isActive: g.is_active !== false
  };
}

export function machineRowFromDb(m) {
  return {
    id: m.id,
    slug: m.slug || '',
    name: m.name || '',
    category: m.category || '',
    branchId: m.branch_id || null,
    description: m.description || '',
    imageUrl: m.image_url || ''
  };
}

export async function getSession() {
  if (!supabaseClient) return null;
  const { data } = await supabaseClient.auth.getSession();
  return data?.session || null;
}

export async function fetchProfile(userId) {
  const { data, error } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function updateProfilePreferences(userId, patch) {
  if (!supabaseClient || !userId) return;
  await supabaseClient.from('profiles').update(patch).eq('id', userId);
}

export async function fetchWorkshopsAndBranches(userId = null) {
  const [wsRes, memRes, brRes, trRes, subRes] = await Promise.all([
    supabaseClient.from('workshops').select('*').order('is_default', { ascending: false }).order('name', { ascending: true }),
    userId
      ? supabaseClient.from('workshop_members').select('workshop_id, role').eq('user_id', userId)
      : Promise.resolve({ data: [], error: null }),
    supabaseClient.from('branches').select('*').is('archived_at', null).order('sort_order', { ascending: true }),
    supabaseClient.from('branch_translations').select('*'),
    supabaseClient.from('workshop_branch_subscriptions').select('*').order('sort_order', { ascending: true })
  ]);

  const workshops = wsRes.error
    ? [{ id: DEFAULT_WORKSHOP_ID, slug: 'maker-standard', code: 'MST', name: t('ws_default_name'), default_lang: 'da', is_default: true }]
    : (wsRes.data || []);

  const myWorkshopIds = new Set();
  if (userId) {
    workshops.forEach((w) => {
      if (w.owner_id === userId) myWorkshopIds.add(w.id);
    });
    (memRes.data || []).forEach((m) => {
      if (m.role === 'owner' || m.role === 'editor') myWorkshopIds.add(m.workshop_id);
    });
  }

  const wsNameMap = new Map(workshops.map((w) => [w.id, w.name]));
  const transByBranch = new Map();
  (trRes.data || []).forEach((tr) => {
    if (!transByBranch.has(tr.branch_id)) transByBranch.set(tr.branch_id, {});
    transByBranch.get(tr.branch_id)[normalizeLang(tr.lang)] = {
      title: tr.title || '',
      description: tr.description || ''
    };
  });

  const branches = (brRes.data || []).map((b) => ({
    id: b.id,
    slug: b.slug,
    workshopId: b.workshop_id,
    workshopName: wsNameMap.get(b.workshop_id) || '',
    domain: b.domain || '💻 Software',
    defaultLang: normalizeLang(b.default_lang),
    sortOrder: b.sort_order ?? 100,
    visibility: b.visibility || 'shared',
    forkedFromId: b.forked_from_id || null,
    translations: transByBranch.get(b.id) || {}
  }));

  const subscriptions = (subRes.data || []).map((sub) => ({
    workshopId: sub.workshop_id,
    branchId: sub.branch_id,
    subscriptionType: sub.subscription_type || 'subscribed',
    sortOrder: sub.sort_order ?? 100,
    isActive: sub.is_active !== false
  }));

  return { workshops, myWorkshopIds, branches, subscriptions };
}

export async function fetchCatalog() {
  const [skillsRes, thRes, connRes, guidesRes, machinesRes] = await Promise.all([
    supabaseClient.from('skills').select('*').order('level', { ascending: true }),
    supabaseClient.from('skill_level_thresholds').select('*'),
    supabaseClient.from('skill_connections').select('*'),
    supabaseClient.from('skill_guides').select('*').eq('is_active', true).order('sort_order', { ascending: true }).then((r) => r).catch(() => ({ data: [], error: null })),
    supabaseClient.from('machines').select('*').order('name', { ascending: true }).then((r) => r).catch(() => ({ data: [], error: null }))
  ]);

  if (skillsRes.error) throw skillsRes.error;

  const skills = (skillsRes.data || []).map(skillRowFromDb);
  const guides = guidesRes?.error ? [] : (guidesRes?.data || []).map(guideRowFromDb);
  const machines = machinesRes?.error ? [] : (machinesRes?.data || []).map(machineRowFromDb);

  const thresholds = {};
  (thRes.data || []).forEach((r) => {
    const lang = normalizeLang(r.lang);
    const val = parseInt(r.threshold, 10);
    if (r.branch_id) {
      thresholds[`${r.branch_id}::${lang}::${r.level}`] = val;
    }
    if (r.category) {
      thresholds[`${lang}::${r.category}::${r.level}`] = val;
    }
  });
  const connections = (connRes.data || []).map((c) => ({
    from_skill_id: c.from_skill_id,
    to_skill_id: c.to_skill_id,
    connection_type: c.connection_type || 'exception'
  }));

  const langSet = new Set(UI_LOCALE_CODES);
  skills.forEach((s) => langSet.add(s.lang));
  const availableCatalogLangs = Array.from(langSet);

  return { skills, guides, machines, thresholds, connections, availableCatalogLangs };
}

export async function fetchUserGuideUsage(userId) {
  if (!supabaseClient || !userId) return {};
  let { data, error } = await supabaseClient
    .from('skill_guide_usage')
    .select('guide_id, skill_id, view_count, total_seconds, last_used_at, machine_id')
    .eq('user_id', userId);

  if (error && /total_seconds/i.test(error.message || '')) {
    const retry = await supabaseClient
      .from('skill_guide_usage')
      .select('guide_id, skill_id, view_count, last_used_at, machine_id')
      .eq('user_id', userId);
    data = retry.data;
    error = retry.error;
  }
  if (error) return {};

  const map = {};
  (data || []).forEach((r) => {
    map[r.guide_id] = {
      guideId: r.guide_id,
      skillId: r.skill_id,
      viewCount: parseInt(r.view_count, 10) || 1,
      totalSeconds: parseInt(r.total_seconds, 10) || 0,
      lastUsedAt: r.last_used_at || null,
      machineId: r.machine_id || null
    };
  });
  return map;
}

export async function logSkillGuideUsage({
  skillId,
  guideId,
  locationId = null,
  machineId = null,
  secondsDelta = 0,
  incrementView = true
}) {
  if (!guideId || !skillId) return null;
  const cleanDelta = Math.max(0, Math.min(3600, Math.round(Number(secondsDelta) || 0)));
  const incView = !!incrementView;
  if (!incView && cleanDelta <= 0) return state.userGuideUsage[guideId] || null;

  const prev = state.userGuideUsage[guideId];
  const nextEntry = {
    guideId,
    skillId,
    viewCount: (prev?.viewCount || 0) + (incView ? 1 : 0),
    totalSeconds: (prev?.totalSeconds || 0) + cleanDelta,
    lastUsedAt: new Date().toISOString(),
    machineId: machineId || prev?.machineId || null
  };
  state.userGuideUsage[guideId] = nextEntry;

  if (!state.user || !supabaseClient || String(guideId).startsWith('legacy_')) {
    try {
      localStorage.setItem('ms_local_guide_usage', JSON.stringify(state.userGuideUsage));
    } catch {}
    return nextEntry;
  }

  let { data, error } = await supabaseClient.rpc('log_skill_guide_usage', {
    p_skill_id: skillId,
    p_guide_id: guideId,
    p_location_id: locationId || null,
    p_machine_id: machineId || null,
    p_seconds_delta: cleanDelta,
    p_increment_view: incView
  });

  // Bagudkompatibel fallback hvis den udvidede 6-argument RPC endnu ikke er kørt i Supabase
  if (error && incView) {
    const retry = await supabaseClient.rpc('log_skill_guide_usage', {
      p_skill_id: skillId,
      p_guide_id: guideId,
      p_location_id: locationId || null,
      p_machine_id: machineId || null
    });
    data = retry.data;
    error = retry.error;
  }

  if (!error && data) {
    state.userGuideUsage[guideId] = {
      guideId: data.guide_id,
      skillId: data.skill_id,
      viewCount: parseInt(data.view_count, 10) || nextEntry.viewCount,
      totalSeconds:
        data.total_seconds !== undefined && data.total_seconds !== null
          ? parseInt(data.total_seconds, 10) || 0
          : nextEntry.totalSeconds,
      lastUsedAt: data.last_used_at || nextEntry.lastUsedAt,
      machineId: data.machine_id || null
    };
  }
  return state.userGuideUsage[guideId];
}

export async function fetchStudentGuideUsage(targetUserId) {
  if (!supabaseClient || !targetUserId) return [];
  const { data, error } = await supabaseClient.rpc('get_student_guide_usage', {
    p_user_id: targetUserId
  });
  if (error) return [];
  return data || [];
}

export async function fetchGuideEvaluationSummary() {
  if (!supabaseClient) return [];
  const { data, error } = await supabaseClient.rpc('get_guide_evaluation_summary');
  if (error) throw error;
  return data || [];
}

export async function uploadGuideMedia(skillId, file) {
  if (!supabaseClient || !file) throw new Error(t('err_no_supabase'));
  const safeId = String(skillId || 'guide').replace(/[^a-zA-Z0-9_-]/g, '_');
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');

  let uploadBlob = file;
  let ext = 'jpg';
  let contentType = 'image/jpeg';

  if (isSvg) {
    ext = 'svg';
    contentType = 'image/svg+xml';
  } else {
    uploadBlob = await compressImageToBlob(file, 1600, 0.86);
    ext = 'jpg';
    contentType = 'image/jpeg';
  }

  const filePath = `${safeId}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabaseClient.storage
    .from('guide-media')
    .upload(filePath, uploadBlob, { contentType, upsert: true });
  if (error) throw error;

  const { data } = supabaseClient.storage.from('guide-media').getPublicUrl(filePath);
  return {
    url: data?.publicUrl || '',
    guideType: isSvg ? 'image_vector' : 'image_raster'
  };
}

export async function saveMachine({ id = null, name, category, branchId = null, description = '', imageUrl = '' }) {
  const cleanName = String(name || '').trim();
  const canonicalCat = getCanonicalCategory(category);
  const slugBase = cleanName
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'machine';

  const payload = {
    name: cleanName,
    category: canonicalCat,
    branch_id: branchId || null,
    description: String(description || '').trim(),
    image_url: String(imageUrl || '').trim(),
    updated_at: new Date().toISOString()
  };

  if (id) {
    const { data, error } = await supabaseClient
      .from('machines')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return machineRowFromDb(data);
  }

  const slug = `${slugBase}-${Date.now().toString(36)}`;
  const { data, error } = await supabaseClient
    .from('machines')
    .insert({ ...payload, slug, created_by: state.user?.id || null })
    .select()
    .single();
  if (error) throw error;
  return machineRowFromDb(data);
}

export async function deleteMachine(machineId) {
  const { error } = await supabaseClient.from('machines').delete().eq('id', machineId);
  if (error) throw error;
}

function rankToDefaultSortOrder(rankLabel) {
  const clean = String(rankLabel || 'A').trim().toUpperCase();
  if (clean.length === 1 && clean >= 'A' && clean <= 'Z') {
    return (clean.charCodeAt(0) - 64) * 10;
  }
  return 100;
}

export async function saveLocationBranchMachine({
  locationId,
  branchId = null,
  category,
  machineId,
  rankLabel = null,
  isPrimary = false,
  unlockAfterPrimaryLevel = null,
  sortOrder = null
}) {
  const canonicalCat = getCanonicalCategory(category);
  const cleanRank = String(rankLabel || (isPrimary ? 'A' : 'B')).trim().toUpperCase() || 'A';
  const effectivePrimary = cleanRank === 'A' || !!isPrimary;
  const parsedUnlock = parseInt(unlockAfterPrimaryLevel, 10);
  const effectiveUnlock = effectivePrimary
    ? 0
    : (Number.isFinite(parsedUnlock) ? Math.max(0, parsedUnlock) : 2);
  const parsedSort = parseInt(sortOrder, 10);
  const effectiveSort = Number.isFinite(parsedSort) ? parsedSort : rankToDefaultSortOrder(cleanRank);

  const payload = {
    location_id: locationId,
    branch_id: branchId || null,
    category: canonicalCat,
    machine_id: machineId,
    rank_label: cleanRank,
    is_primary: effectivePrimary,
    unlock_after_primary_level: effectiveUnlock,
    sort_order: effectiveSort,
    updated_at: new Date().toISOString()
  };

  let { data, error } = await supabaseClient
    .from('location_branch_machines')
    .upsert(payload, { onConflict: 'location_id, category, machine_id' })
    .select()
    .single();

  // Fallback hvis rank_label kolonnen ikke er oprettet endnu
  if (error && /rank_label/i.test(error.message || '')) {
    const fallbackPayload = { ...payload };
    delete fallbackPayload.rank_label;
    const retry = await supabaseClient
      .from('location_branch_machines')
      .upsert(fallbackPayload, { onConflict: 'location_id, category, machine_id' })
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  return data;
}

export async function removeLocationBranchMachine(rowId) {
  const { error } = await supabaseClient.from('location_branch_machines').delete().eq('id', rowId);
  if (error) throw error;
}

export async function createWorkshop({ name, code, description = '', defaultLang = 'da' }) {
  const { data, error } = await supabaseClient.rpc('create_workshop', {
    p_name: name,
    p_code: code,
    p_description: description,
    p_default_lang: normalizeLang(defaultLang)
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function subscribeWorkshopToBranch(workshopId, branchId, isActive = true) {
  const { error } = await supabaseClient
    .from('workshop_branch_subscriptions')
    .upsert(
      {
        workshop_id: workshopId,
        branch_id: branchId,
        subscription_type: 'subscribed',
        is_active: isActive
      },
      { onConflict: 'workshop_id, branch_id' }
    );
  if (error) throw error;
}

export async function setWorkshopBranchActive(workshopId, branchId, isActive) {
  const { error } = await supabaseClient
    .from('workshop_branch_subscriptions')
    .update({ is_active: isActive })
    .match({ workshop_id: workshopId, branch_id: branchId });
  if (error) throw error;
}

export async function unsubscribeWorkshopFromBranch(workshopId, branchId) {
  const { error } = await supabaseClient
    .from('workshop_branch_subscriptions')
    .delete()
    .match({ workshop_id: workshopId, branch_id: branchId, subscription_type: 'subscribed' });
  if (error) throw error;
}

export async function forkBranchToWorkshop(sourceBranchId, targetWorkshopId) {
  const { data, error } = await supabaseClient.rpc('fork_branch_to_workshop', {
    p_source_branch_id: sourceBranchId,
    p_target_workshop_id: targetWorkshopId
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function createBranchInWorkshop({
  workshopId,
  domain = '💻 Software',
  visibility = 'shared',
  lang = 'da',
  title,
  description = ''
}) {
  const cleanLang = normalizeLang(lang);
  const cleanTitle = String(title || '').trim();
  const slugBase = cleanTitle
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'branch';
  const slug = `${slugBase}-${Date.now().toString(36)}`;

  const { data: br, error: brErr } = await supabaseClient
    .from('branches')
    .insert({
      slug,
      workshop_id: workshopId,
      domain,
      default_lang: cleanLang,
      visibility,
      created_by: state.user?.id || null
    })
    .select()
    .single();
  if (brErr) throw brErr;

  const { error: trErr } = await supabaseClient
    .from('branch_translations')
    .insert({
      branch_id: br.id,
      lang: cleanLang,
      title: cleanTitle,
      description: String(description || '').trim()
    });
  if (trErr) throw trErr;

  const { error: subErr } = await supabaseClient
    .from('workshop_branch_subscriptions')
    .insert({
      workshop_id: workshopId,
      branch_id: br.id,
      subscription_type: 'owned',
      is_active: true
    });
  if (subErr) throw subErr;

  return br;
}

export async function updateBranchMetadata(branchId, { domain, visibility, translations }) {
  const patch = { updated_at: new Date().toISOString() };
  if (domain) patch.domain = domain;
  if (visibility) patch.visibility = visibility;

  const { error: brErr } = await supabaseClient
    .from('branches')
    .update(patch)
    .eq('id', branchId);
  if (brErr) throw brErr;

  if (translations && typeof translations === 'object') {
    const rows = Object.entries(translations)
      .filter(([, val]) => val && String(val.title || '').trim())
      .map(([lang, val]) => ({
        branch_id: branchId,
        lang: normalizeLang(lang),
        title: String(val.title || '').trim(),
        description: String(val.description || '').trim()
      }));
    if (rows.length) {
      const { error: trErr } = await supabaseClient
        .from('branch_translations')
        .upsert(rows, { onConflict: 'branch_id, lang' });
      if (trErr) throw trErr;
    }
  }
}

export async function createCustomSkill(skillObj) {
  const payload = skillRowToDb(skillObj);
  const { data, error } = await supabaseClient
    .from('skills')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return skillRowFromDb(data);
}

export async function deleteSkill(id, lang) {
  const { error } = await supabaseClient
    .from('skills')
    .delete()
    .match({ id, lang: normalizeLang(lang) });
  if (error) throw error;
}

export async function promoteSkillToOfficial(id, lang) {
  const { error } = await supabaseClient
    .from('skills')
    .update({ is_official: true, visibility: 'public' })
    .match({ id, lang: normalizeLang(lang) });
  if (error) throw error;
}

export async function fetchUserProgress(userId) {
  const { data, error } = await supabaseClient
    .from('user_skills')
    .select('*')
    .eq('user_id', userId);
  if (error) throw error;

  const progress = {};
  const verifiedBy = {};
  const proofPaths = {};
  const completedAt = {};

  (data || []).forEach((row) => {
    progress[row.skill_id] = row.status || 'achieved';
    if (row.verified_by) verifiedBy[row.skill_id] = row.verified_by;
    if (row.proof_image_url) proofPaths[row.skill_id] = row.proof_image_url;
    if (row.completed_at) completedAt[row.skill_id] = row.completed_at;
  });

  return { progress, verifiedBy, proofPaths, completedAt };
}

export async function saveUserSkillState(userId, skillId, statusVal, proofPath) {
  if (!statusVal && !proofPath) {
    const { error } = await supabaseClient
      .from('user_skills')
      .delete()
      .match({ user_id: userId, skill_id: skillId });
    if (error) throw error;
    return;
  }

  const payload = {
    user_id: userId,
    skill_id: skillId,
    status: statusVal || 'in_progress',
    proof_image_url: proofPath || ''
  };
  if (statusVal === 'achieved') {
    payload.completed_at = new Date().toISOString();
  }

  const { error } = await supabaseClient
    .from('user_skills')
    .upsert(payload, { onConflict: 'user_id, skill_id' });
  if (error) throw error;
}

export async function teacherSetStudentSkill(studentId, skillId, newStatus, verifierId) {
  if (!newStatus) {
    const { data: existing } = await supabaseClient
      .from('user_skills')
      .select('proof_image_url')
      .match({ user_id: studentId, skill_id: skillId })
      .maybeSingle();

    const { error } = await supabaseClient
      .from('user_skills')
      .delete()
      .match({ user_id: studentId, skill_id: skillId });
    if (error) throw error;

    if (existing?.proof_image_url) {
      await deleteProofImage(existing.proof_image_url).catch(() => {});
    }
    return;
  }

  const payload = {
    user_id: studentId,
    skill_id: skillId,
    status: newStatus,
    verified_by: newStatus === 'achieved' ? verifierId : null
  };
  if (newStatus === 'achieved') {
    payload.completed_at = new Date().toISOString();
  }

  const { error } = await supabaseClient
    .from('user_skills')
    .upsert(payload, { onConflict: 'user_id, skill_id' });
  if (error) throw error;
}

export async function uploadProofImage(userId, skillId, jpegBlob, suffix = '') {
  const safeId = skillId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = suffix ? `${userId}/${safeId}_${suffix}.jpg` : `${userId}/${safeId}.jpg`;
  const { error } = await supabaseClient.storage
    .from(PROOF_BUCKET)
    .upload(filePath, jpegBlob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  delete state.signedUrlCache[filePath];
  return filePath;
}

export async function deleteProofImage(filePath) {
  if (!filePath || filePath.startsWith('data:') || filePath.startsWith('http')) return;
  await supabaseClient.storage.from(PROOF_BUCKET).remove([filePath]);
  delete state.signedUrlCache[filePath];
}

export async function resolveProofDisplayUrl(pathOrDataUrl) {
  if (!pathOrDataUrl) return '';
  if (pathOrDataUrl.startsWith('data:') || pathOrDataUrl.startsWith('http')) {
    return pathOrDataUrl;
  }
  if (state.signedUrlCache[pathOrDataUrl]) {
    return state.signedUrlCache[pathOrDataUrl];
  }
  const { data, error } = await supabaseClient.storage
    .from(PROOF_BUCKET)
    .createSignedUrl(pathOrDataUrl, 3600);
  if (error || !data?.signedUrl) return '';
  state.signedUrlCache[pathOrDataUrl] = data.signedUrl;
  return data.signedUrl;
}

export async function fetchEnrolledClasses(userId) {
  const { data, error } = await supabaseClient
    .from('class_members')
    .select('class_id, classes(*)')
    .eq('user_id', userId);
  if (error) throw error;

  return (data || [])
    .filter((d) => d.classes?.id)
    .map((d) => ({
      id: d.classes.id,
      name: d.classes.name,
      code: d.classes.invite_code,
      workshopId: d.classes.workshop_id || DEFAULT_WORKSHOP_ID,
      categories: d.classes.active_categories || null,
      branchIds: d.classes.active_branch_ids || null,
      requireValidation: !!d.classes.require_validation,
      locationId: d.classes.location_id || null
    }));
}

export async function joinClassByCode(userId, code) {
  const { data, error } = await supabaseClient.rpc('join_class_by_code', {
    p_code: code
  });
  if (error) throw new Error(error.message);
  const cls = Array.isArray(data) ? data[0] : data;
  if (!cls) throw new Error(tf('err_class_not_found', { code }));
  return cls;
}

export async function removeStudentFromClass(classId, studentUserId) {
  const { error } = await supabaseClient
    .from('class_members')
    .delete()
    .match({ class_id: classId, user_id: studentUserId });
  if (error) throw error;
}

export async function fetchClassOverviewData(classId) {
  const { data: members, error: memErr } = await supabaseClient
    .from('class_members')
    .select('user_id')
    .eq('class_id', classId);
  if (memErr) throw memErr;

  if (!members || members.length === 0) {
    return { students: [] };
  }

  const ids = members.map((m) => m.user_id);
  const [profRes, skillsRes] = await Promise.all([
    supabaseClient.from('profiles').select('id, full_name, username').in('id', ids),
    supabaseClient.from('user_skills').select('*').in('user_id', ids)
  ]);

  const students = members
    .map((m) => {
      const prof = profRes.data?.find((p) => p.id === m.user_id);
      const name = prof?.full_name || prof?.username || `${t('student_fallback')} (${m.user_id.slice(0, 5)})`;
      const progress = {};
      const proofs = {};
      const completedAt = {};
      const verifiedBy = {};
      (skillsRes.data || [])
        .filter((r) => r.user_id === m.user_id)
        .forEach((r) => {
          progress[r.skill_id] = r.status || 'achieved';
          if (r.proof_image_url) proofs[r.skill_id] = r.proof_image_url;
          if (r.completed_at) completedAt[r.skill_id] = r.completed_at;
          if (r.verified_by) verifiedBy[r.skill_id] = r.verified_by;
        });
      return { id: m.user_id, name, progress, proofs, completedAt, verifiedBy };
    })
    .sort((a, b) => a.name.localeCompare(b.name, getDateLocale()));

  return { students };
}

export async function uploadUserAvatar(userId, jpegBlob) {
  const filePath = `${userId}/avatar.jpg`;
  const { error } = await supabaseClient.storage
    .from('avatars')
    .upload(filePath, jpegBlob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  delete state.signedUrlCache[`avatars:${filePath}`];
  return filePath;
}

export async function saveProfileAvatar(userId, avatarPath) {
  const { error } = await supabaseClient
    .from('profiles')
    .update({ avatar_url: avatarPath })
    .eq('id', userId);
  if (error) throw error;
}

export async function resolveAvatarDisplayUrl(avatarPath) {
  if (!avatarPath) return '';
  if (avatarPath.startsWith('data:') || avatarPath.startsWith('http')) return avatarPath;
  const cacheKey = `avatars:${avatarPath}`;
  if (state.signedUrlCache[cacheKey]) return state.signedUrlCache[cacheKey];

  const { data, error } = await supabaseClient.storage
    .from('avatars')
    .createSignedUrl(avatarPath, 3600);
  if (error || !data?.signedUrl) return '';
  state.signedUrlCache[cacheKey] = data.signedUrl;
  return data.signedUrl;
}

export async function fetchMyBonusBreakdown(userId) {
  const [mentorRes, fbRes] = await Promise.all([
    supabaseClient.from('skill_mentorships').select('points_awarded').eq('mentor_id', userId),
    supabaseClient
      .from('skill_feedback')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .not('scope_fit', 'is', null)
      .not('guide_rating', 'is', null)
  ]);

  const mentorPts = (mentorRes.data || []).reduce(
    (sum, r) => sum + (parseInt(r.points_awarded, 10) || 0),
    0
  );
  const feedbackPts = fbRes.count || 0;
  return { feedbackPts, mentorPts, total: feedbackPts + mentorPts };
}

export async function fetchMyMentorPoints(userId) {
  const res = await fetchMyBonusBreakdown(userId);
  return res.total;
}

export async function fetchMentorshipHistory(targetUserId) {
  const { data, error } = await supabaseClient.rpc('get_mentorship_history', {
    p_user_id: targetUserId
  });
  if (error) return [];
  return data || [];
}

export async function fetchAndClearUnseenMentorships() {
  const { data, error } = await supabaseClient.rpc('consume_unseen_mentorships');
  if (error) return [];
  return data || [];
}

export async function fetchEligibleMentors(skillId, classId = null) {
  const { data, error } = await supabaseClient.rpc('get_eligible_mentors', {
    p_skill_id: skillId,
    p_class_id: classId
  });
  if (error) return [];
  return data || [];
}

export async function fetchExistingMentorForSkill(learnerId, skillId) {
  const { data } = await supabaseClient
    .from('skill_mentorships')
    .select('mentor_id')
    .match({ learner_id: learnerId, skill_id: skillId })
    .maybeSingle();
  return data?.mentor_id || '';
}

export async function saveSkillMentorship(learnerId, skillId, mentorId, classId = null) {
  await supabaseClient
    .from('skill_mentorships')
    .delete()
    .match({ learner_id: learnerId, skill_id: skillId });

  if (!mentorId) return;

  const { error } = await supabaseClient.from('skill_mentorships').insert({
    skill_id: skillId,
    mentor_id: mentorId,
    learner_id: learnerId,
    class_id: classId || null,
    points_awarded: 2
  });
  if (error) throw error;
}

export async function fetchUserFeedbackForSkill(userId, skillId, lang, version = 1) {
  const { data } = await supabaseClient
    .from('skill_feedback')
    .select('*')
    .match({ user_id: userId, skill_id: skillId, lang: normalizeLang(lang), skill_version: version })
    .maybeSingle();
  return data || null;
}

export async function saveSkillFeedback(payload) {
  const { error } = await supabaseClient
    .from('skill_feedback')
    .upsert(payload, { onConflict: 'user_id, skill_id, lang, skill_version' });
  if (error) throw error;
}

export async function fetchFeedbackSummary() {
  const { data, error } = await supabaseClient
    .from('skill_feedback_summary')
    .select('*')
    .order('skill_id', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function sendPasswordResetEmail(email) {
  if (!supabaseClient) throw new Error(t('err_no_supabase'));
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

export async function updateUserPassword(newPassword) {
  if (!supabaseClient) throw new Error(t('err_no_supabase'));
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function adminSearchUsersByEmail(query) {
  const { data, error } = await supabaseClient.rpc('admin_search_users_by_email', {
    p_query: query
  });
  if (error) throw error;
  return data || [];
}

export async function adminListStaffUsers() {
  const { data, error } = await supabaseClient.rpc('admin_list_staff_users');
  if (error) throw error;
  return data || [];
}

export async function adminUpdateUserRoleAndProfile({ userId, fullName, institution, role }) {
  const { error } = await supabaseClient.rpc('admin_update_user_role_and_profile', {
    p_user_id: userId,
    p_full_name: fullName,
    p_institution: institution,
    p_role: role
  });
  if (error) throw error;
}

export async function fetchLocations() {
  if (!supabaseClient) return [];
  const [locRes, itemRes, lbmRes] = await Promise.all([
    supabaseClient.from('locations').select('*').order('name', { ascending: true }),
    supabaseClient.from('location_branches').select('*'),
    supabaseClient.from('location_branch_machines').select('*').order('is_primary', { ascending: false }).order('sort_order', { ascending: true }).then((r) => r).catch(() => ({ data: [], error: null }))
  ]);
  if (locRes.error) return [];

  const itemsByLoc = new Map();
  const byBranchIdMap = new Map();
  (itemRes.data || []).forEach((row) => {
    if (!itemsByLoc.has(row.location_id)) itemsByLoc.set(row.location_id, {});
    if (!byBranchIdMap.has(row.location_id)) byBranchIdMap.set(row.location_id, {});
    const entry = {
      title: row.equipment_name || '',
      description: row.description || '',
      imageUrl: row.image_url || ''
    };
    if (row.category) itemsByLoc.get(row.location_id)[row.category] = entry;
    if (row.branch_id) byBranchIdMap.get(row.location_id)[row.branch_id] = entry;
  });

  const machinesByLocCat = new Map();
  const machinesByLocBranch = new Map();
  if (!lbmRes?.error) {
    (lbmRes?.data || []).forEach((row) => {
      const rawRank = String(row.rank_label || '').trim().toUpperCase();
      const rankLabel = rawRank || (row.is_primary ? 'A' : 'B');
      const isPrimary = !!row.is_primary || rankLabel === 'A';
      const parsedUnlock = parseInt(row.unlock_after_primary_level, 10);
      const unlockAfterPrimaryLevel = isPrimary
        ? 0
        : (Number.isFinite(parsedUnlock) ? Math.max(0, parsedUnlock) : 1);
      const entry = {
        id: row.id,
        locationId: row.location_id,
        branchId: row.branch_id || null,
        category: getCanonicalCategory(row.category),
        machineId: row.machine_id,
        rankLabel,
        isPrimary,
        unlockAfterPrimaryLevel,
        sortOrder: parseInt(row.sort_order, 10) || 100
      };
      if (!machinesByLocCat.has(row.location_id)) machinesByLocCat.set(row.location_id, {});
      const catObj = machinesByLocCat.get(row.location_id);
      if (!catObj[entry.category]) catObj[entry.category] = [];
      catObj[entry.category].push(entry);

      if (entry.branchId) {
        if (!machinesByLocBranch.has(row.location_id)) machinesByLocBranch.set(row.location_id, {});
        const brObj = machinesByLocBranch.get(row.location_id);
        if (!brObj[entry.branchId]) brObj[entry.branchId] = [];
        brObj[entry.branchId].push(entry);
      }
    });
  }

  return (locRes.data || []).map((loc) => ({
    id: loc.id,
    workshopId: loc.workshop_id || DEFAULT_WORKSHOP_ID,
    name: loc.name || '',
    description: loc.description || '',
    workshopImages: Array.isArray(loc.workshop_images) ? loc.workshop_images.filter(Boolean) : [],
    branchItems: itemsByLoc.get(loc.id) || {},
    branchItemsById: byBranchIdMap.get(loc.id) || {},
    branchMachines: machinesByLocCat.get(loc.id) || {},
    branchMachinesById: machinesByLocBranch.get(loc.id) || {}
  }));
}

export async function saveLocationProfile({ id = null, workshopId = null, name, description, workshopImages = [] }) {
  const payload = {
    name: String(name || '').trim(),
    description: String(description || '').trim(),
    workshop_images: workshopImages
  };
  if (workshopId) payload.workshop_id = workshopId;
  if (id) {
    const { data, error } = await supabaseClient
      .from('locations')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabaseClient
    .from('locations')
    .insert({ ...payload, created_by: state.user?.id || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteLocationProfile(locationId) {
  const { error } = await supabaseClient.from('locations').delete().eq('id', locationId);
  if (error) throw error;
}

export async function saveLocationBranchItem({ locationId, branchId = null, category, title, description, imageUrl }) {
  const payload = {
    location_id: locationId,
    category,
    equipment_name: String(title || '').trim(),
    description: String(description || '').trim(),
    image_url: String(imageUrl || '').trim(),
    updated_at: new Date().toISOString()
  };
  if (branchId) payload.branch_id = branchId;

  const conflictCols = branchId ? 'location_id, branch_id' : 'location_id, category';
  const { error } = await supabaseClient
    .from('location_branches')
    .upsert(payload, { onConflict: conflictCols });
  if (error && branchId) {
    delete payload.branch_id;
    const { error: err2 } = await supabaseClient
      .from('location_branches')
      .upsert(payload, { onConflict: 'location_id, category' });
    if (err2) throw err2;
    return;
  }
  if (error) throw error;
}

export async function uploadLocationImage(locationId, slug, jpegBlob) {
  const safeSlug = String(slug || 'img').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = `${locationId}/${safeSlug}_${Date.now()}.jpg`;
  const { error } = await supabaseClient.storage
    .from('location-media')
    .upload(filePath, jpegBlob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  const { data } = supabaseClient.storage.from('location-media').getPublicUrl(filePath);
  return data?.publicUrl || '';
}


/* ============================================================================
   MANAGED CLASSES (STAFF), ACTIVITY TEMPLATES, ENROLLMENTS & FRONT DESK PUSH
   ============================================================================ */
function mapClassRow(row) {
  return {
    id: row.id,
    name: row.name,
    code: row.invite_code,
    invite_code: row.invite_code,
    workshopId: row.workshop_id || DEFAULT_WORKSHOP_ID,
    workshop_id: row.workshop_id || DEFAULT_WORKSHOP_ID,
    categories: row.active_categories || null,
    active_categories: row.active_categories || null,
    branchIds: row.active_branch_ids || null,
    active_branch_ids: row.active_branch_ids || null,
    requireValidation: !!row.require_validation,
    require_validation: !!row.require_validation,
    locationId: row.location_id || null,
    location_id: row.location_id || null,
    created_by: row.created_by || null
  };
}

function mapActivityRow(row) {
  const mode = ['all', 'selected', 'signup'].includes(row.assignment_mode)
    ? row.assignment_mode
    : 'all';
  const maxRaw = row.max_participants;
  const maxParsed = maxRaw !== null && maxRaw !== undefined && maxRaw !== '' ? parseInt(maxRaw, 10) : null;
  return {
    id: row.id,
    classId: row.class_id,
    title: row.title || '',
    description: row.description || '',
    skillIds: Array.isArray(row.skill_ids) ? row.skill_ids.filter(Boolean) : [],
    assignmentMode: mode,
    targetUserIds: Array.isArray(row.target_user_ids) ? row.target_user_ids.filter(Boolean) : [],
    maxParticipants: Number.isFinite(maxParsed) && maxParsed > 0 ? maxParsed : null,
    templateId: row.template_id || null,
    isPushed: !!row.is_pushed,
    pushedAt: row.pushed_at || null,
    pushedBy: row.pushed_by || null,
    sortOrder: parseInt(row.sort_order, 10) || 100,
    createdBy: row.created_by || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapTemplateRow(row) {
  const maxRaw = row.default_max_participants;
  const maxParsed = maxRaw !== null && maxRaw !== undefined && maxRaw !== '' ? parseInt(maxRaw, 10) : null;
  return {
    id: row.id,
    title: row.title || '',
    description: row.description || '',
    skillIds: Array.isArray(row.skill_ids) ? row.skill_ids.filter(Boolean) : [],
    defaultMaxParticipants: Number.isFinite(maxParsed) && maxParsed > 0 ? maxParsed : null,
    workshopId: row.workshop_id || null,
    visibility: row.visibility || 'shared',
    createdBy: row.created_by || null,
    creatorName: row.creator_name || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

function mapEnrollmentRow(row) {
  return {
    id: row.id,
    activityId: row.activity_id,
    userId: row.user_id,
    enrolledAt: row.enrolled_at || null,
    completedAt: row.completed_at || null
  };
}

export async function fetchManagedClasses(userId) {
  if (!supabaseClient || !userId || !roles.isStaff()) return [];
  let query = supabaseClient.from('classes').select('*').order('created_at', { ascending: false });
  if (!roles.isAdmin() && !roles.isSuperuser()) {
    query = query.eq('created_by', userId);
  }
  const { data, error } = await query;
  if (error) return [];
  return (data || []).map(mapClassRow);
}

export async function fetchActivityTemplates() {
  if (!supabaseClient || !roles.isStaff()) return [];
  const { data, error } = await supabaseClient
    .from('activity_templates')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(300);
  if (error) return [];
  return (data || []).map(mapTemplateRow);
}

export async function saveActivityTemplate({
  id = null,
  title,
  description = '',
  skillIds = [],
  defaultMaxParticipants = null,
  workshopId = null,
  visibility = 'shared'
}) {
  if (!supabaseClient) throw new Error(t('err_no_supabase'));
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  const cleanSkills = [...new Set((skillIds || []).map((s) => String(s || '').trim()).filter(Boolean))];
  const parsedMax = defaultMaxParticipants ? parseInt(defaultMaxParticipants, 10) : null;
  const cleanMax = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null;
  const nowIso = new Date().toISOString();

  if (id) {
    const { data, error } = await supabaseClient
      .from('activity_templates')
      .update({
        title: cleanTitle,
        description: cleanDesc,
        skill_ids: cleanSkills,
        default_max_participants: cleanMax,
        visibility,
        updated_at: nowIso
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return mapTemplateRow(data);
  }

  const { data, error } = await supabaseClient
    .from('activity_templates')
    .insert({
      title: cleanTitle,
      description: cleanDesc,
      skill_ids: cleanSkills,
      default_max_participants: cleanMax,
      workshop_id: workshopId || state.activeWorkshopId || null,
      visibility,
      created_by: state.user?.id || null,
      creator_name: state.userName || '',
      updated_at: nowIso
    })
    .select()
    .single();
  if (error) throw error;
  return mapTemplateRow(data);
}

export async function deleteActivityTemplate(templateId) {
  if (!supabaseClient || !templateId) return;
  const { error } = await supabaseClient
    .from('activity_templates')
    .delete()
    .eq('id', templateId);
  if (error) throw error;
}

export async function fetchClassActivities(classId) {
  if (!supabaseClient || !classId) return [];
  const { data, error } = await supabaseClient
    .from('class_activities')
    .select('*')
    .eq('class_id', classId)
    .order('is_pushed', { ascending: false })
    .order('pushed_at', { ascending: false, nullsFirst: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });
  if (error) {
    if (/class_activities/i.test(error.message || '')) {
      throw new Error(t('act_err_migration'));
    }
    throw error;
  }
  return (data || []).map(mapActivityRow);
}

export async function fetchPushedActivitiesForClasses(classIds = []) {
  if (!supabaseClient || !Array.isArray(classIds) || classIds.length === 0) return [];
  const cleanIds = [...new Set(classIds.filter(Boolean))];
  if (cleanIds.length === 0) return [];
  const { data, error } = await supabaseClient
    .from('class_activities')
    .select('*')
    .in('class_id', cleanIds)
    .eq('is_pushed', true)
    .order('pushed_at', { ascending: false, nullsFirst: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });
  if (error) return [];
  return (data || []).map(mapActivityRow);
}

export async function fetchActivityEnrollments(activityIds = []) {
  if (!supabaseClient || !Array.isArray(activityIds) || activityIds.length === 0) return [];
  const cleanIds = [...new Set(activityIds.filter(Boolean))];
  if (cleanIds.length === 0) return [];
  const { data, error } = await supabaseClient
    .from('activity_enrollments')
    .select('*')
    .in('activity_id', cleanIds)
    .order('enrolled_at', { ascending: true });
  if (error) return [];
  return (data || []).map(mapEnrollmentRow);
}

export async function enrollInActivity(activityId) {
  if (!supabaseClient || !activityId) throw new Error(t('err_no_supabase'));
  const { data, error } = await supabaseClient.rpc('enroll_in_activity', {
    p_activity_id: activityId
  });
  if (error) {
    const msg = error.message || '';
    if (msg.includes('ACTIVITY_FULL')) throw new Error(t('fd_err_full'));
    if (msg.includes('ALREADY_ENROLLED_OTHER_ACTIVITY')) throw new Error(t('fd_err_already_active'));
    throw error;
  }
  return data ? mapEnrollmentRow(data) : null;
}

export async function markActivityEnrollmentCompleted(activityId) {
  if (!supabaseClient || !activityId) return null;
  const { data, error } = await supabaseClient.rpc('mark_activity_enrollment_completed', {
    p_activity_id: activityId
  });
  if (error) return null;
  return data ? mapEnrollmentRow(data) : null;
}

export async function staffRemoveActivityEnrollment(activityId, userId) {
  if (!supabaseClient || !activityId || !userId) return false;
  const { data, error } = await supabaseClient.rpc('staff_remove_activity_enrollment', {
    p_activity_id: activityId,
    p_user_id: userId
  });
  if (error) {
    const fallback = await supabaseClient
      .from('activity_enrollments')
      .delete()
      .match({ activity_id: activityId, user_id: userId });
    if (fallback.error) throw fallback.error;
    return true;
  }
  return !!data;
}

export async function saveClassActivity({
  id = null,
  classId,
  title,
  description = '',
  skillIds = [],
  assignmentMode = 'all',
  targetUserIds = [],
  maxParticipants = null,
  templateId = null,
  saveToLibrary = false,
  isPushed = false
}) {
  if (!supabaseClient || !classId) throw new Error(t('err_no_supabase'));
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  const cleanSkills = [...new Set((skillIds || []).map((s) => String(s || '').trim()).filter(Boolean))];
  const cleanMode = ['all', 'selected', 'signup'].includes(assignmentMode) ? assignmentMode : 'all';
  const cleanTargets = cleanMode === 'selected'
    ? [...new Set((targetUserIds || []).filter(Boolean))]
    : [];
  const parsedMax = cleanMode === 'signup' && maxParticipants ? parseInt(maxParticipants, 10) : null;
  const cleanMax = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null;
  const nowIso = new Date().toISOString();

  let resolvedTemplateId = templateId || null;
  if (saveToLibrary && roles.isStaff()) {
    try {
      const savedTpl = await saveActivityTemplate({
        id: resolvedTemplateId,
        title: cleanTitle,
        description: cleanDesc,
        skillIds: cleanSkills,
        defaultMaxParticipants: cleanMax,
        workshopId: state.activeWorkshopId || null,
        visibility: 'shared'
      });
      if (savedTpl?.id) resolvedTemplateId = savedTpl.id;
    } catch {
      // Hvis activity_templates ikke er migreret endnu, gemmes selve holdaktiviteten stadig
    }
  }

  if (id) {
    const patch = {
      title: cleanTitle,
      description: cleanDesc,
      skill_ids: cleanSkills,
      assignment_mode: cleanMode,
      target_user_ids: cleanTargets,
      max_participants: cleanMax,
      template_id: resolvedTemplateId,
      is_pushed: !!isPushed,
      updated_at: nowIso
    };
    if (isPushed) {
      patch.pushed_at = nowIso;
      patch.pushed_by = state.user?.id || null;
    } else {
      patch.pushed_at = null;
    }
    let { data, error } = await supabaseClient
      .from('class_activities')
      .update(patch)
      .eq('id', id)
      .select()
      .single();

    if (error && /assignment_mode|target_user_ids|max_participants|template_id/i.test(error.message || '')) {
      const legacyPatch = { ...patch };
      delete legacyPatch.assignment_mode;
      delete legacyPatch.target_user_ids;
      delete legacyPatch.max_participants;
      delete legacyPatch.template_id;
      const retry = await supabaseClient
        .from('class_activities')
        .update(legacyPatch)
        .eq('id', id)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    return mapActivityRow(data);
  }

  const payload = {
    class_id: classId,
    title: cleanTitle,
    description: cleanDesc,
    skill_ids: cleanSkills,
    assignment_mode: cleanMode,
    target_user_ids: cleanTargets,
    max_participants: cleanMax,
    template_id: resolvedTemplateId,
    is_pushed: !!isPushed,
    pushed_at: isPushed ? nowIso : null,
    pushed_by: isPushed ? (state.user?.id || null) : null,
    created_by: state.user?.id || null,
    updated_at: nowIso
  };
  let { data, error } = await supabaseClient
    .from('class_activities')
    .insert(payload)
    .select()
    .single();

  if (error && /assignment_mode|target_user_ids|max_participants|template_id/i.test(error.message || '')) {
    const legacyPayload = { ...payload };
    delete legacyPayload.assignment_mode;
    delete legacyPayload.target_user_ids;
    delete legacyPayload.max_participants;
    delete legacyPayload.template_id;
    const retry = await supabaseClient
      .from('class_activities')
      .insert(legacyPayload)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  return mapActivityRow(data);
}

export async function setClassActivityPushed(activityId, isPushed) {
  if (!supabaseClient || !activityId) return null;
  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseClient
    .from('class_activities')
    .update({
      is_pushed: !!isPushed,
      pushed_at: isPushed ? nowIso : null,
      pushed_by: isPushed ? (state.user?.id || null) : null,
      updated_at: nowIso
    })
    .eq('id', activityId)
    .select()
    .single();
  if (error) throw error;
  return mapActivityRow(data);
}

export async function resetClassFrontDesk(classId) {
  if (!supabaseClient || !classId) return 0;
  const { data, error } = await supabaseClient.rpc('reset_class_front_desk', {
    p_class_id: classId
  });
  if (!error) return Number(data) || 0;

  const { error: updErr } = await supabaseClient
    .from('class_activities')
    .update({ is_pushed: false, pushed_at: null, updated_at: new Date().toISOString() })
    .eq('class_id', classId)
    .eq('is_pushed', true);
  if (updErr) throw updErr;
  return 1;
}

export async function deleteClassActivity(activityId) {
  if (!supabaseClient || !activityId) return;
  const { error } = await supabaseClient
    .from('class_activities')
    .delete()
    .eq('id', activityId);
  if (error) throw error;
}

let activeActivitiesChannel = null;
export function subscribeToClassActivities(classIds = [], onEvent = () => {}) {
  if (activeActivitiesChannel && supabaseClient) {
    try { supabaseClient.removeChannel(activeActivitiesChannel); } catch {}
    activeActivitiesChannel = null;
  }
  const cleanIds = [...new Set((classIds || []).filter(Boolean))];
  if (!supabaseClient || cleanIds.length === 0) return;

  const idSet = new Set(cleanIds);
  try {
    activeActivitiesChannel = supabaseClient
      .channel(`front_desk_live_${Date.now()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'class_activities' },
        (payload) => {
          const cid = payload?.new?.class_id || payload?.old?.class_id;
          if (cid && idSet.has(cid)) {
            onEvent({ source: 'activity', payload });
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_enrollments' },
        (payload) => {
          onEvent({ source: 'enrollment', payload });
        }
      )
      .subscribe();
  } catch {
    // Realtime er valgfri
  }
}
