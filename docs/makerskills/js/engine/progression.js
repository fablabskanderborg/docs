import {
  DEFAULT_POINTS,
  DEFAULT_THRESHOLD,
  DOMAIN_MAP,
  getCanonicalCategory,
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

export function getMachineById(machineId) {
  if (!machineId) return null;
  return state.machines.find((m) => m.id === machineId) || null;
}

export function getActiveLocation(overrideLocationId = null) {
  if (overrideLocationId) {
    return state.locations.find((l) => l.id === overrideLocationId) || null;
  }
  const selectedClass = state.enrolledClasses.find((c) => c.id === state.selectedViewFilter && c.locationId);
  if (selectedClass?.locationId) {
    return state.locations.find((l) => l.id === selectedClass.locationId) || null;
  }
  if (state.activeLocationId) {
    const manual = state.locations.find((l) => l.id === state.activeLocationId);
    if (manual) return manual;
  }
  const fallbackClass = state.enrolledClasses.find((c) => c.locationId);
  if (fallbackClass?.locationId) {
    return state.locations.find((l) => l.id === fallbackClass.locationId) || null;
  }
  const wsLocs = state.locations.filter((l) => l.workshopId === state.activeWorkshopId);
  if (wsLocs.length === 1) return wsLocs[0];
  return state.locations.length === 1 ? state.locations[0] : null;
}

function rankSortWeight(rankLabel, isPrimary) {
  const r = String(rankLabel || (isPrimary ? 'A' : 'B')).trim().toUpperCase();
  if (r.length === 1 && r >= 'A' && r <= 'Z') return r.charCodeAt(0) - 65;
  return isPrimary ? 0 : 99;
}

export function getLocationBranchMachines(location, catName, branchId = null) {
  if (!location) return { primaries: [], primary: null, secondaries: [], all: [] };
  const canonical = getCanonicalCategory(catName);
  const rawList =
    (branchId && location.branchMachinesById?.[branchId]) ||
    location.branchMachines?.[canonical] ||
    location.branchMachines?.[catName] ||
    location.branchMachines?.[getPairedCategory(catName)] ||
    [];

  if (!rawList || rawList.length === 0) {
    return { primaries: [], primary: null, secondaries: [], all: [] };
  }

  const enriched = rawList
    .map((entry) => {
      const rankLabel = String(entry.rankLabel || (entry.isPrimary ? 'A' : 'B')).trim().toUpperCase() || 'A';
      const isPrimary = !!entry.isPrimary || rankLabel === 'A';
      const parsedUnlock = parseInt(entry.unlockAfterPrimaryLevel, 10);
      const unlockAfterPrimaryLevel = isPrimary
        ? 0
        : (Number.isFinite(parsedUnlock) ? Math.max(0, parsedUnlock) : 1);
      return {
        ...entry,
        rankLabel,
        isPrimary,
        unlockAfterPrimaryLevel,
        machine: getMachineById(entry.machineId)
      };
    })
    .filter((entry) => entry.machine)
    .sort((a, b) => {
      const rw = rankSortWeight(a.rankLabel, a.isPrimary) - rankSortWeight(b.rankLabel, b.isPrimary);
      if (rw !== 0) return rw;
      const sw = (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
      if (sw !== 0) return sw;
      return (a.machine.name || '').localeCompare(b.machine.name || '');
    });

  if (enriched.length === 0) {
    return { primaries: [], primary: null, secondaries: [], all: [] };
  }

  let primaries = enriched.filter((e) => e.isPrimary || e.rankLabel === 'A');
  if (primaries.length === 0) primaries = [enriched[0]];
  const primaryIdSet = new Set(primaries.map((e) => e.machineId));
  const secondaries = enriched.filter((e) => !primaryIdSet.has(e.machineId));
  return {
    primaries,
    primary: primaries[0],
    secondaries,
    all: [...primaries, ...secondaries]
  };
}

export function getMachineRankInBranch(location, catName, branchId, machineId) {
  if (!location || !machineId) return null;
  const { all } = getLocationBranchMachines(location, catName, branchId);
  const found = all.find((e) => e.machineId === machineId);
  return found ? found.rankLabel : null;
}

// Beregn højeste gennemførte trin på rang A (generelle + alle rang A-enheders udfordringer)
export function getCompletedPrimaryLevel(catName, catSkills, progressMap, location = null) {
  const loc = location ?? getActiveLocation();
  const branchId = catSkills[0]?.branchId || null;
  const { primaries } = getLocationBranchMachines(loc, catName, branchId);
  const primaryIds = new Set(primaries.map((p) => p.machineId));

  const primaryScoped = catSkills.filter(
    (s) => s.isOfficial && (!s.machineId || primaryIds.has(s.machineId))
  );
  if (primaryScoped.length === 0) return 0;

  const uniqueLevels = [...new Set(primaryScoped.map((s) => parseInt(s.level, 10) || 1))].sort((a, b) => a - b);
  let highestCompleted = 0;

  for (let i = 0; i < uniqueLevels.length; i++) {
    const lvl = uniqueLevels[i];
    const lvlSkills = primaryScoped.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
    const totalPts = lvlSkills.reduce((sum, s) => sum + (s.points ?? DEFAULT_POINTS), 0);
    const earnedPts = lvlSkills.reduce(
      (sum, s) => sum + (isSkillAchieved(progressMap, s.id) ? (s.points ?? DEFAULT_POINTS) : 0),
      0
    );
    const configuredTh = getThreshold(state.lang, catName, lvl, state.levelThresholds, branchId);
    const effectiveTh = totalPts > 0 ? Math.min(configuredTh, totalPts) : 0;
    const isTopLevel = i === uniqueLevels.length - 1;
    const allAchieved = lvlSkills.length > 0 && lvlSkills.every((s) => isSkillAchieved(progressMap, s.id));

    const levelPassed = isTopLevel
      ? allAchieved
      : (earnedPts >= effectiveTh && (earnedPts > 0 || allAchieved));

    if (levelPassed) {
      highestCompleted = lvl;
    } else {
      break;
    }
  }

  return highestCompleted;
}

export function getUnlockedMachineIdsForBranch(catName, catSkills, progressMap, location = null) {
  const loc = location ?? getActiveLocation();
  const branchId = catSkills[0]?.branchId || null;
  const { primaries, secondaries, all } = getLocationBranchMachines(loc, catName, branchId);

  if (all.length === 0) {
    return { configured: false, primaryId: null, primaryIds: new Set(), unlockedIds: new Set(), completedPrimaryLevel: 0 };
  }

  const completedPrimaryLevel = getCompletedPrimaryLevel(catName, catSkills, progressMap, loc);
  const primaryIds = new Set(primaries.map((p) => p.machineId));
  const unlockedIds = new Set(primaryIds);

  secondaries.forEach((sec) => {
    const parsedLvl = parseInt(sec.unlockAfterPrimaryLevel, 10);
    const reqLvl = Number.isFinite(parsedLvl) ? Math.max(0, parsedLvl) : 1;
    if (reqLvl === 0 || completedPrimaryLevel >= reqLvl) {
      unlockedIds.add(sec.machineId);
    }
  });

  return {
    configured: true,
    primaryId: primaries[0]?.machineId || null,
    primaryIds,
    unlockedIds,
    completedPrimaryLevel
  };
}

export function applyLocationMachineFilter(skillsList, progressMap = state.userProgress, location = null) {
  const loc = location ?? getActiveLocation();
  if (!loc) return skillsList;

  const byCat = new Map();
  skillsList.forEach((s) => {
    if (!byCat.has(s.cat)) byCat.set(s.cat, []);
    byCat.get(s.cat).push(s);
  });

  const result = [];
  byCat.forEach((catSkills, catName) => {
    const info = getUnlockedMachineIdsForBranch(catName, catSkills, progressMap, loc);
    if (!info.configured) {
      catSkills.forEach((s) => result.push(s));
      return;
    }

    const locMachines = getLocationBranchMachines(loc, catName, catSkills[0]?.branchId || null);
    const configuredIds = new Set(locMachines.all.map((m) => m.machineId));

    catSkills.forEach((s) => {
      // Generel udfordring (ingen specifik maskine) -> altid med
      if (!s.machineId) {
        result.push(s);
        return;
      }
      // Allerede opnået af brugeren -> bevar altid historik
      if (isSkillAchieved(progressMap, s.id)) {
        result.push(s);
        return;
      }
      // Maskine findes ikke i denne lokations opsætning -> skjul
      if (!configuredIds.has(s.machineId)) {
        return;
      }
      // Primær maskine eller oplåst sekundær maskine -> vis
      if (info.unlockedIds.has(s.machineId)) {
        result.push(s);
      }
    });
  });

  return result;
}

function inferGuideTypeFromUrl(url, content) {
  const u = String(url || '').trim();
  if (!u && content) return 'text';
  if (/(youtube\.com|youtu\.be|vimeo\.com|\.(mp4|webm|ogg)(\?.*)?$)/i.test(u)) return 'video';
  if (/\.svg(\?.*)?$/i.test(u)) return 'image_vector';
  if (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(u)) return 'image_raster';
  return 'url';
}

export function getVisibleGuidesForSkill(skill, progressMap = state.userProgress, location = null) {
  if (!skill) return [];
  const normLang = normalizeLang(skill.lang || state.lang);
  const allForSkill = state.skillGuides.filter((g) => g.skillId === skill.id && g.isActive !== false);

  // Vælg på aktivt sprog med fallback til en / da / alle hvis ingen på aktivt sprog
  let langGuides = allForSkill.filter((g) => normalizeLang(g.lang) === normLang);
  if (langGuides.length === 0 && normLang !== 'en') {
    langGuides = allForSkill.filter((g) => normalizeLang(g.lang) === 'en');
  }
  if (langGuides.length === 0 && normLang !== 'da') {
    langGuides = allForSkill.filter((g) => normalizeLang(g.lang) === 'da');
  }
  if (langGuides.length === 0) {
    langGuides = allForSkill;
  }

  // Fallback til eksisterende legacy guideUrl / guideText hvis skill_guides er tom for denne udfordring
  if (langGuides.length === 0 && (skill.guideUrl || skill.guideText)) {
    langGuides = [
      {
        id: `legacy_${skill.id}_${normLang}`,
        skillId: skill.id,
        lang: normLang,
        title: skill.shortDesc || t('tab_guide'),
        guideType: inferGuideTypeFromUrl(skill.guideUrl, skill.guideText),
        url: skill.guideUrl || '',
        content: skill.guideText || '',
        machineId: skill.machineId || null,
        sortOrder: 10,
        isActive: true,
        isLegacy: true
      }
    ];
  }

  const loc = location ?? getActiveLocation();
  if (!loc) {
    return [...langGuides].sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100));
  }

  const rawWsSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, progressMap, {
    applyMachineFilter: false
  });
  const catSkills = rawWsSkills.filter((s) => s.cat === skill.cat);
  const branchInfo = getUnlockedMachineIdsForBranch(skill.cat, catSkills, progressMap, loc);

  if (!branchInfo.configured) {
    return [...langGuides].sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100));
  }

  // Hvis selve udfordringen er rettet mod en bestemt maskine, vis kun generelle + den maskines vejledninger
  const filtered = langGuides.filter((g) => {
    if (!g.machineId) return true;
    if (skill.machineId) return g.machineId === skill.machineId;
    return branchInfo.unlockedIds.has(g.machineId);
  });

  const branchMachines = getLocationBranchMachines(loc, skill.cat, skill.branchId || null);
  const rankOrderMap = new Map();
  branchMachines.all.forEach((e, idx) => rankOrderMap.set(e.machineId, idx));

  // Sortér så rang A-vejledninger vises først, derefter B, C og til sidst generelle
  return filtered.sort((a, b) => {
    const aRank = a.machineId ? (rankOrderMap.has(a.machineId) ? rankOrderMap.get(a.machineId) : 50) : 100;
    const bRank = b.machineId ? (rankOrderMap.has(b.machineId) ? rankOrderMap.get(b.machineId) : 50) : 100;
    if (aRank !== bRank) return aRank - bRank;
    return (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
  });
}

export function resolveWorkshopSkills(
  workshopId = state.activeWorkshopId,
  lang = state.lang,
  progressMap = state.userProgress,
  { applyMachineFilter = true, location = null } = {}
) {
  const normLang = normalizeLang(lang);
  const hasBranchModel = state.branches.length > 0 && state.subscriptions.length > 0;

  let resolved = [];

  if (!hasBranchModel) {
    const byId = new Map();
    state.allSkills.forEach((s) => {
      if (s.archivedAt && !isSkillAchieved(progressMap, s.id)) return;
      if (!byId.has(s.id)) byId.set(s.id, []);
      byId.get(s.id).push(s);
    });
    byId.forEach((variants) => {
      const exact = variants.find((v) => v.lang === normLang && v.shortDesc);
      const enRow = variants.find((v) => v.lang === 'en' && v.shortDesc);
      const daRow = variants.find((v) => v.lang === 'da' && v.shortDesc);
      const chosen = exact || enRow || daRow || variants[0];
      if (!chosen) return;
      resolved.push({
        ...chosen,
        domain: chosen.domain || DOMAIN_MAP[chosen.cat] || '💻 Software',
        isFallbackLang: chosen.lang !== normLang,
        sourceLang: chosen.lang
      });
    });
  } else {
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
  }

  if (applyMachineFilter) {
    return applyLocationMachineFilter(resolved, progressMap, location);
  }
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
