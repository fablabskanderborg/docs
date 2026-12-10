import { SUPABASE_URL, SUPABASE_ANON_KEY, PROOF_BUCKET, DEFAULT_POINTS, DOMAIN_MAP } from './config.js';
import { state } from './state.js';
import { sanitizeIcon } from './utils.js';

export const supabaseClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

export function skillRowFromDb(s) {
  return {
    lang: s.lang || 'da',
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
    createdBy: s.created_by || null,
    visibility: s.visibility || 'public',
    version: parseInt(s.version, 10) || 1
  };
}

export function skillRowToDb(s) {
  return {
    id: s.id,
    lang: s.lang || 'da',
    domain: DOMAIN_MAP[s.cat] || '💻 Software',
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
    created_by: s.createdBy || null,
    visibility: s.visibility || 'public',
    version: parseInt(s.version, 10) || 1
  };
}

// === AUTH & PROFIL ===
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

// === KATALOG (SKILLS, TÆRSKLER & FORBINDELSER) ===
export async function fetchCatalog() {
  const [skillsRes, thRes, connRes] = await Promise.all([
    supabaseClient.from('skills').select('*').order('level', { ascending: true }),
    supabaseClient.from('skill_level_thresholds').select('*'),
    supabaseClient.from('skill_connections').select('*')
  ]);

  if (skillsRes.error) throw skillsRes.error;

  const skills = (skillsRes.data || []).map(skillRowFromDb);
  const thresholds = {};
  (thRes.data || []).forEach((r) => {
    thresholds[`${r.lang || 'da'}::${r.category}::${r.level}`] = parseInt(r.threshold, 10);
  });
  const connections = (connRes.data || []).map((c) => ({
    from_skill_id: c.from_skill_id,
    to_skill_id: c.to_skill_id,
    connection_type: c.connection_type || 'exception'
  }));

  return { skills, thresholds, connections };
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
    .match({ id, lang: lang || 'da' });
  if (error) throw error;
}

export async function promoteSkillToOfficial(id, lang) {
  const { error } = await supabaseClient
    .from('skills')
    .update({ is_official: true, visibility: 'public' })
    .match({ id, lang: lang || 'da' });
  if (error) throw error;
}

// === BRUGERPROGRESSION & PRIVAT STORAGE ===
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

// === HOLD & MEDLEMMER ===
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
      categories: d.classes.active_categories || null,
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
  if (!cls) throw new Error(`Fandt intet hold med koden: ${code}`);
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
      const name = prof?.full_name || prof?.username || `Elev (${m.user_id.slice(0, 5)})`;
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
    .sort((a, b) => a.name.localeCompare(b.name, 'da'));

  return { students };
}

// === AVATAR (SEPARAT 'avatars'-BUCKET) ===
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

// === BONUSPOINT (FEEDBACK = 1 PT + GIV-DET-VIDERE = 2 PT) ===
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

// === BRUGERFEEDBACK ===
export async function fetchUserFeedbackForSkill(userId, skillId, lang, version = 1) {
  const { data } = await supabaseClient
    .from('skill_feedback')
    .select('*')
    .match({ user_id: userId, skill_id: skillId, lang, skill_version: version })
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

// === ADGANGSKODE-NULSTILLING ===
export async function sendPasswordResetEmail(email) {
  if (!supabaseClient) throw new Error('Ingen forbindelse til Supabase.');
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

export async function updateUserPassword(newPassword) {
  if (!supabaseClient) throw new Error('Ingen forbindelse til Supabase.');
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

// === ADMIN: BRUGER- & ROLLETILDELING ===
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

// === LOKATIONSPROFILER (VÆRKSTED, MASKINER & SOFTWARE) ===
export async function fetchLocations() {
  if (!supabaseClient) return [];
  const [locRes, itemRes] = await Promise.all([
    supabaseClient.from('locations').select('*').order('name', { ascending: true }),
    supabaseClient.from('location_branches').select('*')
  ]);
  if (locRes.error) return [];

  const itemsByLoc = new Map();
  (itemRes.data || []).forEach((row) => {
    if (!itemsByLoc.has(row.location_id)) itemsByLoc.set(row.location_id, {});
    itemsByLoc.get(row.location_id)[row.category] = {
      title: row.equipment_name || '',
      description: row.description || '',
      imageUrl: row.image_url || ''
    };
  });

  return (locRes.data || []).map((loc) => ({
    id: loc.id,
    name: loc.name || '',
    description: loc.description || '',
    workshopImages: Array.isArray(loc.workshop_images) ? loc.workshop_images.filter(Boolean) : [],
    branchItems: itemsByLoc.get(loc.id) || {}
  }));
}

export async function saveLocationProfile({ id = null, name, description, workshopImages = [] }) {
  const payload = {
    name: String(name || '').trim(),
    description: String(description || '').trim(),
    workshop_images: workshopImages
  };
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

export async function saveLocationBranchItem({ locationId, category, title, description, imageUrl }) {
  const payload = {
    location_id: locationId,
    category,
    equipment_name: String(title || '').trim(),
    description: String(description || '').trim(),
    image_url: String(imageUrl || '').trim(),
    updated_at: new Date().toISOString()
  };
  const { error } = await supabaseClient
    .from('location_branches')
    .upsert(payload, { onConflict: 'location_id, category' });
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
