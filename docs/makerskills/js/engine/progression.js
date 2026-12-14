import {
  DEFAULT_POINTS,
  DEFAULT_THRESHOLD,
  DOMAIN_MAP,
  getPairedCategory,
  matchesCategoryList,
  normalizeLang
} from '../config.js';
import { state, roles } from '../state.js';
import { t } from '../i18n.js';

export function isSkillAchieved(progressMap, skillId) {
  const val = progressMap?.[skillId];
  return val === true || val === 'achieved';
}

export function isSkillPending(progressMap, skillId) {
  return progressMap?.[skillId] === 'pending';
}

export function isSkillInProgress(progressMap, skillId) {
  return progressMap?.[skillId] === 'in_progress';
}

export function getBranchLocalizedTitle(branch, lang = state.lang) {
  if (!branch) return '';
  const norm = normalizeLang(lang);
  const tr = branch.translations || {};
  return (
    tr[norm]?.title ||
    tr.en?.title ||
    tr[branch.defaultLang]?.title ||
    tr.da?.title ||
    Object.values(tr)[0]?.title ||
    branch.slug ||
    ''
  );
}

export function resolveWorkshopSkills(
  workshopId = state.activeWorkshopId,
  lang = state.lang,
  progressMap = state.userProgress
) {
  const normLang = normalizeLang(lang);
  const hasBranchModel = state.branches.length > 0 && state.subscriptions.length > 0;

  if (!hasBranchModel) {
    const byId = new Map();
    state.allSkills.forEach((s) => {
      if (s.archivedAt && !isSkillAchieved(progressMap, s.id)) return;
      if (!byId.has(s.id)) byId.set(s.id, []);
      byId.get(s.id).push(s);
    });
    const out = [];
    byId.forEach((variants) => {
      const exact = variants.find((v) => v.lang === normLang && v.shortDesc);
      const enRow = variants.find((v) => v.lang === 'en' && v.shortDesc);
      const daRow = variants.find((v) => v.lang === 'da' && v.shortDesc);
      const chosen = exact || enRow || daRow || variants[0];
      if (!chosen) return;
      out.push({
        ...chosen,
        domain: chosen.domain || DOMAIN_MAP[chosen.cat] || '💻 Software',
        isFallbackLang: chosen.lang !== normLang,
        sourceLang: chosen.lang
      });
    });
    return out;
  }

  const branchMap = new Map(state.branches.map((b) => [b.id, b]));
  const activeSubs = state.subscriptions
    .filter((sub) => sub.workshopId === workshopId && sub.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const subBranchIds = new Set(activeSubs.map((s) => s.branchId));
  const skillsByBranch = new Map();
  state.allSkills.forEach((s) => {
    if (!s.branchId || !subBranchIds.has(s.branchId)) return;
    if (s.archivedAt && !isSkillAchieved(progressMap, s.id)) return;
    if (!skillsByBranch.has(s.branchId)) skillsByBranch.set(s.branchId, new Map());
    const idMap = skillsByBranch.get(s.branchId);
    if (!idMap.has(s.id)) idMap.set(s.id, []);
    idMap.get(s.id).push(s);
  });

  const resolved = [];
  activeSubs.forEach((sub) => {
    const branch = branchMap.get(sub.branchId);
    if (!branch) return;
    const branchTitle = getBranchLocalizedTitle(branch, normLang);
    const idMap = skillsByBranch.get(branch.id);
    if (!idMap) return;

    idMap.forEach((variants) => {
      const exact = variants.find((v) => v.lang === normLang && v.shortDesc);
      const enRow = variants.find((v) => v.lang === 'en' && v.shortDesc);
      const defRow = variants.find((v) => v.lang === branch.defaultLang && v.shortDesc);
      const daRow = variants.find((v) => v.lang === 'da' && v.shortDesc);
      const chosen = exact || enRow || defRow || daRow || variants[0];
      if (!chosen) return;

      resolved.push({
        ...chosen,
        branchId: branch.id,
        domain: branch.domain || chosen.domain || '💻 Software',
        cat: branchTitle || chosen.cat,
        subscriptionType: sub.subscriptionType,
        isFallbackLang: chosen.lang !== normLang,
        sourceLang: chosen.lang
      });
    });
  });

  return resolved;
}

export function getThreshold(lang, catOrBranch, level, sourceMap = state.levelThresholds, branchId = null) {
  const normLang = normalizeLang(lang);
  const resolvedBranchId =
    branchId ||
    state.branches.find((b) =>
      Object.values(b.translations || {}).some((tr) => tr.title === catOrBranch)
    )?.id ||
    null;

  if (resolvedBranchId) {
    const directBr = sourceMap[`${resolvedBranchId}::${normLang}::${level}`];
    if (typeof directBr === 'number' && !Number.isNaN(directBr)) return directBr;

    const fallbackCodes = ['en', 'da'];
    for (const fc of fallbackCodes) {
      const val = sourceMap[`${resolvedBranchId}::${fc}::${level}`];
      if (typeof val === 'number' && !Number.isNaN(val)) return val;
    }

    const prefix = `${resolvedBranchId}::`;
    for (const [k, v] of Object.entries(sourceMap)) {
      if (k.startsWith(prefix) && k.endsWith(`::${level}`) && typeof v === 'number') {
        return v;
      }
    }
  }

  const direct = sourceMap[`${normLang}::${catOrBranch}::${level}`];
  if (typeof direct === 'number' && !Number.isNaN(direct)) return direct;

  const otherLang = normLang === 'en' ? 'da' : 'en';
  const pairedCat = getPairedCategory(catOrBranch, otherLang);
  const fallback = sourceMap[`${otherLang}::${pairedCat}::${level}`];
  if (typeof fallback === 'number' && !Number.isNaN(fallback)) return fallback;

  return DEFAULT_THRESHOLD;
}

export function doesCurrentContextRequireValidation(skillCategory, branchId = null) {
  if (roles.isStaff()) return false;
  const selectedClass = state.enrolledClasses.find((c) => c.id === state.selectedViewFilter);
  if (selectedClass) return !!selectedClass.requireValidation;
  return state.enrolledClasses.some((c) => {
    if (!c.requireValidation) return false;
    const hasBranchFilter = Array.isArray(c.branchIds) && c.branchIds.length > 0;
    const hasCatFilter = Array.isArray(c.categories) && c.categories.length > 0;
    if (!hasBranchFilter && !hasCatFilter) return true;
    if (hasBranchFilter && branchId) return c.branchIds.includes(branchId);
    return matchesCategoryList(c.categories, skillCategory);
  });
}

export function isSkillLockedByTeacherValidation(skill, achieved) {
  if (roles.isStaff() || !achieved) return false;
  if (state.userVerifiedBy[skill.id]) return true;
  return doesCurrentContextRequireValidation(skill.cat, skill.branchId);
}

export function getMasteredBranches(langSkills = null, progressMap = state.userProgress) {
  const list = langSkills || resolveWorkshopSkills(state.activeWorkshopId, state.lang, progressMap);
  const byCat = new Map();
  list.forEach((s) => {
    if (!s.isOfficial) return;
    if (!byCat.has(s.cat)) byCat.set(s.cat, []);
    byCat.get(s.cat).push(s);
  });

  const mastered = [];
  byCat.forEach((skills, cat) => {
    if (skills.length > 0 && skills.every((s) => isSkillAchieved(progressMap, s.id))) {
      mastered.push(cat);
    }
  });
  return mastered;
}

export function computeBranchProgression(catName, catSkills, progressMap) {
  const uniqueLevels = [...new Set(catSkills.map((s) => parseInt(s.level, 10) || 1))].sort((a, b) => a - b);
  const exceptionUnlockedIds = new Set();
  const branchId = catSkills[0]?.branchId || null;

  state.skillConnections.forEach((c) => {
    if (isSkillAchieved(progressMap, c.from_skill_id)) {
      exceptionUnlockedIds.add(c.to_skill_id);
    }
  });

  const unlockedLevels = new Set();
  const thresholdMetLevels = new Set();
  const thresholdByLevel = {};
  if (uniqueLevels.length > 0) unlockedLevels.add(uniqueLevels[0]);
  let nextLockedInfo = null;

  for (let i = 0; i < uniqueLevels.length - 1; i++) {
    const lvl = uniqueLevels[i];
    const nextLvl = uniqueLevels[i + 1];
    if (!unlockedLevels.has(lvl)) break;

    const lvlSkills = catSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl && s.isOfficial);
    const totalPts = lvlSkills.reduce((sum, s) => sum + (s.points ?? DEFAULT_POINTS), 0);
    const earnedPts = lvlSkills.reduce(
      (sum, s) => sum + (isSkillAchieved(progressMap, s.id) ? (s.points ?? DEFAULT_POINTS) : 0),
      0
    );
    const configuredTh = getThreshold(state.lang, catName, lvl, state.levelThresholds, branchId);
    const effectiveTh = totalPts > 0 ? Math.min(configuredTh, totalPts) : 0;
    thresholdByLevel[lvl] = effectiveTh;

    if (earnedPts >= effectiveTh) {
      unlockedLevels.add(nextLvl);
      if (earnedPts > 0 || (effectiveTh === 0 && lvlSkills.some((s) => isSkillAchieved(progressMap, s.id)))) {
        thresholdMetLevels.add(lvl);
      }
    } else {
      nextLockedInfo = { level: lvl, earned: earnedPts, required: effectiveTh };
      break;
    }
  }

  const levelsData = uniqueLevels.map((lvl, idx) => {
    const lvlSkills = catSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
    const totalPts = lvlSkills.reduce((sum, s) => sum + (s.points ?? DEFAULT_POINTS), 0);
    const earnedPts = lvlSkills.reduce(
      (sum, s) => sum + (isSkillAchieved(progressMap, s.id) ? (s.points ?? DEFAULT_POINTS) : 0),
      0
    );
    const isUnlocked = unlockedLevels.has(lvl);
    const isAllAchieved = lvlSkills.length > 0 && lvlSkills.every((s) => isSkillAchieved(progressMap, s.id));
    const visibleSkills = lvlSkills.filter(
      (s) => isUnlocked || !s.isOfficial || exceptionUnlockedIds.has(s.id) || isSkillAchieved(progressMap, s.id)
    );
    const achievedSkills = visibleSkills.filter((s) => isSkillAchieved(progressMap, s.id));
    const remainingSkills = visibleSkills.filter((s) => !isSkillAchieved(progressMap, s.id));
    const isTopLevel = idx === uniqueLevels.length - 1;
    const isThresholdMet = isUnlocked && achievedSkills.length > 0 && (isTopLevel ? isAllAchieved : thresholdMetLevels.has(lvl));

    return {
      level: lvl,
      skills: lvlSkills,
      totalPts,
      earnedPts,
      threshold: thresholdByLevel[lvl] ?? totalPts,
      isUnlocked,
      isAllAchieved,
      isThresholdMet,
      visibleSkills,
      achievedSkills,
      remainingSkills
    };
  });

  return { levelsData, unlockedLevels, exceptionUnlockedIds, nextLockedInfo };
}

export function getUnlockedCategoryTitles(catName, skillsList, progress) {
  const catSkills = skillsList
    .filter((s) => s.cat === catName && s.isOfficial)
    .sort((a, b) => a.level - b.level);
  const unlocked = [];
  for (let i = 0; i < catSkills.length; i++) {
    const s = catSkills[i];
    const title = (s.catTitle || '').trim();
    if (title && title !== '#' && title !== '-' && title.toLowerCase() !== 'null') {
      const allPriorDone = catSkills.slice(0, i + 1).every((prev) => isSkillAchieved(progress, prev.id));
      if (allPriorDone) unlocked.push({ title, skillId: s.id, level: s.level });
    }
  }
  return unlocked;
}

export function getLatestCategoryTitle(catName, skillsList, progress) {
  const titles = getUnlockedCategoryTitles(catName, skillsList, progress);
  return titles.length ? titles[titles.length - 1].title : null;
}

export function calculateGlobalTitle(allSkillsList, progress) {
  const official = allSkillsList.filter((s) => s.isOfficial);
  if (official.length === 0) return t('participant');

  const totalCompleted = official.filter((s) => isSkillAchieved(progress, s.id)).length;
  const year = new Date().getFullYear();

  if (totalCompleted === official.length) return `Maker-Guru ${year}`;

  const allCats = [...new Set(official.map((s) => s.cat))];
  const allCatsHaveTitle = allCats.every((c) => getUnlockedCategoryTitles(c, official, progress).length > 0);
  const advancedCompleted = official.filter((s) => s.level >= 5 && isSkillAchieved(progress, s.id)).length;

  if (allCatsHaveTitle && advancedCompleted >= 8) {
    if (state.lang === 'en') return `Workshop Wizard ${year}`;
    return `Værksteds-Troldmand ${year}`;
  }

  let totalBadges = 0;
  allCats.forEach((c) => {
    totalBadges += getUnlockedCategoryTitles(c, official, progress).length;
  });

  return totalBadges > 0 ? `${totalBadges} ${t('titles_count')}` : t('participant');
}

export function findNextRelevantSkill(currentSkill, progressMap) {
  const langSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, progressMap).filter(
    (s) => !matchesCategoryList(state.hiddenCats, s.cat) && !(s.branchId && state.hiddenBranchIds.includes(s.branchId))
  );
  const sameCat = langSkills.filter((s) => s.cat === currentSkill.cat).sort((a, b) => a.level - b.level);

  const higherInCat = sameCat.find((s) => s.level > currentSkill.level && !isSkillAchieved(progressMap, s.id));
  if (higherInCat) return { skill: higherInCat, isSameCategory: true };

  const anyInCat = sameCat.find((s) => s.id !== currentSkill.id && !isSkillAchieved(progressMap, s.id));
  if (anyInCat) return { skill: anyInCat, isSameCategory: true };

  const currentDomain = currentSkill.domain || DOMAIN_MAP[currentSkill.cat] || '💻 Software';
  const sameDomain = langSkills
    .filter((s) => s.cat !== currentSkill.cat && (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === currentDomain && !isSkillAchieved(progressMap, s.id))
    .sort((a, b) => a.level - b.level);
  if (sameDomain.length > 0) return { skill: sameDomain[0], isSameCategory: false };

  const anyOther = langSkills
    .filter((s) => s.cat !== currentSkill.cat && !isSkillAchieved(progressMap, s.id))
    .sort((a, b) => a.level - b.level);
  return anyOther.length > 0 ? { skill: anyOther[0], isSameCategory: false } : null;
}
