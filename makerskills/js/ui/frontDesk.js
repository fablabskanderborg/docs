import { DEFAULT_POINTS, DOMAIN_MAP, getBranchColorStyle } from '../config.js';
import { state } from '../state.js';
import { t, tf } from '../i18n.js';
import { esc, refreshIcons } from '../utils.js';
import { enrollInActivity, markActivityEnrollmentCompleted } from '../api.js';
import {
  computeBranchProgression,
  getActiveLocation,
  getMachineById,
  getMachineRankInBranch,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending,
  resolveWorkshopSkills
} from '../engine/progression.js';

const FD_HEX_SVG = `
  <svg class="fd-hex-svg" viewBox="0 0 100 86.6" aria-hidden="true">
    <polygon class="fd-hex-outer" points="25,2 75,2 98,43.3 75,84.6 25,84.6 2,43.3" />
    <polygon class="fd-hex-inner" points="28,9 72,9 90,43.3 72,77.6 28,77.6 10,43.3" />
  </svg>
`;

let fdCallbacks = {
  getAvailableSkills: () => [],
  onOpenSkill: () => {},
  onEnrollmentsChanged: async () => {}
};

let lastComputedCount = 3;
let lastHasTaskCard = false;
let justCompletedSignupActivity = false;

export function initFrontDesk(callbacks) {
  fdCallbacks = { ...fdCallbacks, ...callbacks };

  const overlay = document.getElementById('frontDeskOverlay');
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      const insideInteractive = e.target.closest('.fd-node-btn, .fd-task-box, .fd-signup-card, .fd-close-btn');
      if (!insideInteractive) {
        closeFrontDesk();
      }
    });
  }

  document.getElementById('btnCloseFrontDesk')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeFrontDesk();
  });

  window.addEventListener('resize', () => {
    if (state.frontDeskOpen) {
      applyResponsiveFrontDeskSizing(lastComputedCount, lastHasTaskCard);
    }
  });
}

function getRelevantPushedActivities() {
  const allPushed = (state.activeClassActivities || []).filter((a) => a.isPushed && a.skillIds.length > 0);
  if (allPushed.length === 0) return [];

  const isClassFilter = state.enrolledClasses.some((c) => c.id === state.selectedViewFilter);
  if (isClassFilter) {
    return allPushed.filter((a) => a.classId === state.selectedViewFilter);
  }
  const enrolledIds = new Set(state.enrolledClasses.map((c) => c.id));
  return allPushed.filter((a) => enrolledIds.has(a.classId));
}

function buildSkillLookup(availableSkills) {
  const map = new Map();
  state.allSkills.forEach((s) => {
    if (!s.archivedAt && !map.has(s.id)) map.set(s.id, s);
  });
  resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress).forEach((s) => {
    map.set(s.id, s);
  });
  (availableSkills || []).forEach((s) => {
    map.set(s.id, s);
  });
  return map;
}

function getEnrollmentsForActivity(activityId) {
  return (state.activeClassEnrollments || []).filter((e) => e.activityId === activityId);
}

function isSkillDoneForActivity(progressMap, skillId) {
  return isSkillAchieved(progressMap, skillId) || isSkillPending(progressMap, skillId);
}

function computeTop3SuggestedChallenges(availableSkills, progressMap) {
  if (!availableSkills || availableSkills.length === 0) return [];

  const byCat = new Map();
  availableSkills.forEach((s) => {
    if (!byCat.has(s.cat)) byCat.set(s.cat, []);
    byCat.get(s.cat).push(s);
  });

  const activeBranches = new Set();
  const activeMachineBranches = new Set();
  const activeDomains = new Set();

  byCat.forEach((catSkills, catName) => {
    const hasProgress = catSkills.some(
      (s) => isSkillAchieved(progressMap, s.id) || isSkillInProgress(progressMap, s.id) || isSkillPending(progressMap, s.id)
    );
    if (hasProgress) {
      activeBranches.add(catName);
      const dom = catSkills[0]?.domain || DOMAIN_MAP[catName] || '💻 Software';
      activeDomains.add(dom);
      if (dom === '⚙️ Maskiner') activeMachineBranches.add(catName);
    }
  });

  const relatedSkillIds = new Set();
  state.skillConnections.forEach((c) => {
    if (isSkillAchieved(progressMap, c.from_skill_id)) {
      relatedSkillIds.add(c.to_skill_id);
    }
  });

  const candidates = [];
  byCat.forEach((catSkills, catName) => {
    const prog = computeBranchProgression(catName, catSkills, progressMap);
    const unlockedVisible = prog.levelsData.flatMap((l) => l.visibleSkills);
    const seenInCat = new Set();

    unlockedVisible.forEach((s) => {
      if (seenInCat.has(s.id)) return;
      seenInCat.add(s.id);
      if (isSkillAchieved(progressMap, s.id) || isSkillPending(progressMap, s.id)) return;

      const dom = s.domain || DOMAIN_MAP[s.cat] || '💻 Software';
      const inProg = isSkillInProgress(progressMap, s.id);
      const isRelated = relatedSkillIds.has(s.id);
      const isActiveMachine = activeMachineBranches.has(s.cat);
      const isActiveBranch = activeBranches.has(s.cat);
      const isMachineDomain = dom === '⚙️ Maskiner';
      const lvl = parseInt(s.level, 10) || 1;

      let score = 0;
      let reasonKey = 'fd_reason_next';

      if (inProg) {
        score += 1000;
        reasonKey = 'fd_reason_in_progress';
      } else if (isActiveMachine) {
        score += 620;
        reasonKey = 'fd_reason_machine';
      } else if (isRelated) {
        score += 540;
        reasonKey = 'fd_reason_related';
      } else if (isActiveBranch) {
        score += 460;
        reasonKey = 'fd_reason_branch';
      } else if (activeDomains.has(dom)) {
        score += 240;
        reasonKey = 'fd_reason_related';
      } else if (isMachineDomain) {
        score += 180;
        reasonKey = 'fd_reason_next';
      } else {
        score += 100;
      }

      if (!inProg && isRelated && isActiveBranch) score += 90;
      score -= lvl * 12;

      candidates.push({ skill: s, score, reasonKey, isInProgress: inProg });
    });
  });

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.skill.level || 1) - (b.skill.level || 1) || (a.skill.shortDesc || '').localeCompare(b.skill.shortDesc || '');
  });

  const picked = [];
  const usedIds = new Set();
  const usedCats = new Set();

  for (const c of candidates) {
    if (picked.length >= 3) break;
    if (usedIds.has(c.skill.id)) continue;
    if (c.isInProgress || !usedCats.has(c.skill.cat)) {
      picked.push(c);
      usedIds.add(c.skill.id);
      usedCats.add(c.skill.cat);
    }
  }
  for (const c of candidates) {
    if (picked.length >= 3) break;
    if (usedIds.has(c.skill.id)) continue;
    picked.push(c);
    usedIds.add(c.skill.id);
  }

  return picked;
}

export function computeFrontDeskData(availableSkills = null, progressMap = state.userProgress) {
  const skills = availableSkills || fdCallbacks.getAvailableSkills();
  const pushedActivities = getRelevantPushedActivities();
  const uid = state.user?.id || null;
  const skillLookup = buildSkillLookup(skills);

  // 1) Adskil direkte tildelte aktiviteter (all / selected til denne bruger) fra tilmeldingsaktiviteter (signup)
  const directActivities = [];
  const signupActivities = [];

  pushedActivities.forEach((act) => {
    if (act.assignmentMode === 'signup') {
      signupActivities.push(act);
    } else if (act.assignmentMode === 'selected') {
      if (uid && act.targetUserIds.includes(uid)) {
        directActivities.push(act);
      }
    } else {
      directActivities.push(act);
    }
  });

  // 2) Analyser tilmeldingsaktiviteter (signup)
  const activeEnrolledSignupActs = [];
  const signupCards = [];
  let hasOpenUncompletedSignup = false;
  let completedSignupCount = 0;

  signupActivities.forEach((act) => {
    const enrollments = getEnrollmentsForActivity(act.id);
    const activeCount = enrollments.filter((e) => !e.completedAt).length;
    const completedCount = enrollments.filter((e) => !!e.completedAt).length;
    const myEnrollment = uid ? enrollments.find((e) => e.userId === uid) : null;
    const resolvedSkills = act.skillIds.map((id) => skillLookup.get(id)).filter(Boolean);
    const allSkillsDoneLocally = resolvedSkills.length > 0 && resolvedSkills.every((s) => isSkillDoneForActivity(progressMap, s.id));
    const isCompletedByMe = Boolean(myEnrollment?.completedAt) || (Boolean(myEnrollment) && allSkillsDoneLocally);
    const isActivelyEnrolledByMe = Boolean(myEnrollment) && !isCompletedByMe;
    const isFull = act.maxParticipants !== null && activeCount >= act.maxParticipants;

    if (isCompletedByMe) completedSignupCount++;
    if (isActivelyEnrolledByMe) {
      activeEnrolledSignupActs.push({
        ...act,
        activeCount,
        completedCount
      });
    } else if (!isCompletedByMe && !isFull) {
      hasOpenUncompletedSignup = true;
    }

    signupCards.push({
      activity: act,
      skills: resolvedSkills,
      activeCount,
      completedCount,
      maxParticipants: act.maxParticipants,
      isFull,
      isCompletedByMe,
      isActivelyEnrolledByMe,
      seatsLeft: act.maxParticipants !== null ? Math.max(0, act.maxParticipants - activeCount) : null
    });
  });

  // 3) Saml aktive pushede udfordringer (direkte tildelte + aktivt tilmeldt signup-aktivitet)
  const workingActivities = [...directActivities, ...activeEnrolledSignupActs];
  const seenIds = new Set();
  const allPushedItems = [];
  const activeTasks = [];

  workingActivities.forEach((act) => {
    let actRemaining = 0;
    let actTotal = 0;

    act.skillIds.forEach((sid) => {
      const sk = skillLookup.get(sid);
      if (!sk) return;
      actTotal++;
      const achieved = isSkillAchieved(progressMap, sk.id);
      if (!achieved) actRemaining++;
      if (!seenIds.has(sk.id)) {
        seenIds.add(sk.id);
        allPushedItems.push({
          skill: sk,
          activityTitle: act.title,
          achieved,
          pending: isSkillPending(progressMap, sk.id),
          inProgress: isSkillInProgress(progressMap, sk.id)
        });
      }
    });

    if (actTotal > 0 && actRemaining > 0) {
      activeTasks.push({
        id: act.id,
        title: act.title,
        description: act.description,
        assignmentMode: act.assignmentMode,
        activeCount: act.activeCount ?? null,
        maxParticipants: act.maxParticipants ?? null,
        remainingCount: actRemaining,
        totalCount: actTotal
      });
    }
  });

  const remainingPushed = allPushedItems.filter((it) => !it.achieved);
  const actionablePushed = remainingPushed.filter((it) => !it.pending);
  const donePushed = allPushedItems.length - remainingPushed.length;

  // Hvis brugeren har direkte tildelte udfordringer ELLER er tilmeldt en aktiv signup-aktivitet med resterende mål:
  if (remainingPushed.length > 0) {
    return {
      mode: 'pushed',
      activities: activeTasks,
      signupCards: activeEnrolledSignupActs.length === 0 ? signupCards : [],
      hasOpenUncompletedSignup: activeEnrolledSignupActs.length === 0 && hasOpenUncompletedSignup,
      items: remainingPushed.map((it) => ({
        skill: it.skill,
        reasonKey: it.pending
          ? 'state_pending'
          : it.inProgress
            ? 'fd_reason_in_progress'
            : null,
        activityTitle: it.activityTitle
      })),
      totalPushed: allPushedItems.length,
      donePushed,
      remainingCount: remainingPushed.length,
      actionableRemainingCount: actionablePushed.length,
      allPushedDone: false
    };
  }

  // Hvis der findes åbne tilmeldingsaktiviteter (signup) som brugeren kan vælge imellem:
  if (signupCards.length > 0) {
    const anySelectable = signupCards.some((c) => !c.isCompletedByMe);
    if (anySelectable) {
      return {
        mode: 'signup_picker',
        activities: [],
        signupCards,
        hasOpenUncompletedSignup,
        completedSignupCount,
        items: [],
        totalPushed: 0,
        donePushed: 0,
        remainingCount: signupCards.filter((c) => !c.isCompletedByMe && !c.isFull).length,
        actionableRemainingCount: signupCards.filter((c) => !c.isCompletedByMe && !c.isFull).length,
        allPushedDone: false
      };
    }
  }

  // Alle tildelte / tilmeldte aktiviteter er gennemført
  if (allPushedItems.length > 0 || completedSignupCount > 0) {
    const fallbackSuggested = computeTop3SuggestedChallenges(skills, progressMap);
    return {
      mode: 'pushed_all_done',
      activities: [],
      signupCards: [],
      hasOpenUncompletedSignup: false,
      items: fallbackSuggested,
      totalPushed: allPushedItems.length,
      donePushed: allPushedItems.length,
      remainingCount: 0,
      actionableRemainingCount: 0,
      allPushedDone: true
    };
  }

  // Ingen forløb tildelt -> top 3 foreslåede udfordringer
  const suggested = computeTop3SuggestedChallenges(skills, progressMap);
  return {
    mode: 'suggested',
    activities: [],
    signupCards: [],
    hasOpenUncompletedSignup: false,
    items: suggested,
    totalPushed: 0,
    donePushed: 0,
    remainingCount: suggested.length,
    actionableRemainingCount: suggested.length,
    allPushedDone: false
  };
}

function applyResponsiveFrontDeskSizing(count, hasTaskCard) {
  const overlay = document.getElementById('frontDeskOverlay');
  if (!overlay) return;

  const vw = Math.max(320, window.innerWidth - 48);
  const vh = Math.max(360, window.innerHeight - (hasTaskCard ? 250 : 175));
  const n = Math.max(1, count);

  let maxCap = 248;
  if (n <= 3) maxCap = 248;
  else if (n <= 6) maxCap = 205;
  else if (n <= 10) maxCap = 172;
  else if (n <= 15) maxCap = 148;
  else maxCap = 128;

  const minCap = vw < 540 ? 112 : 118;
  const gap = n > 10 ? 12 : 18;
  const aspectH = state.treeStyle === 'molecular' ? 1.0 : 0.88;

  let bestSize = minCap;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const maxW = (vw - (cols - 1) * gap) / cols;
    const maxH = (vh - (rows - 1) * gap) / rows / aspectH;
    const cand = Math.min(maxW, maxH, maxCap);
    if (cand > bestSize) bestSize = cand;
  }

  const finalSize = Math.round(Math.max(minCap, Math.min(maxCap, bestSize)));
  overlay.style.setProperty('--fd-node-size', `${finalSize}px`);
  overlay.style.setProperty('--fd-grid-gap', `${finalSize < 150 ? 12 : 18}px`);
}

export function updateFrontDeskButtonBadge() {
  const btn = document.getElementById('frontDeskBtn');
  const badge = document.getElementById('frontDeskBtnCount');
  if (!btn || !badge) return;

  const skills = fdCallbacks.getAvailableSkills();
  if (!skills || skills.length === 0) {
    btn.style.display = 'none';
    return;
  }

  btn.style.display = 'inline-flex';
  const data = computeFrontDeskData(skills, state.userProgress);
  const count =
    data.mode === 'pushed' || data.mode === 'signup_picker'
      ? data.remainingCount
      : data.items.length;

  if (count > 0) {
    badge.textContent = String(count);
    badge.style.display = 'inline-flex';
    btn.classList.toggle('has-pushed-daily', data.mode === 'pushed' || data.mode === 'signup_picker');
  } else {
    badge.style.display = 'none';
    btn.classList.remove('has-pushed-daily');
  }
}

function renderSignupCardsSection(container, signupCards, showAfterDoneHint = false) {
  container.innerHTML = '';
  if (!signupCards || signupCards.length === 0) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';
  const heading = document.createElement('div');
  heading.className = 'fd-signup-section-head';
  heading.innerHTML = `
    <strong>${esc(t('fd_signup_heading'))}</strong>
    <span>${esc(showAfterDoneHint ? t('fd_signup_after_done_sub') : t('fd_signup_sub'))}</span>
  `;
  container.appendChild(heading);

  const cardsGrid = document.createElement('div');
  cardsGrid.className = 'fd-signup-grid';

  signupCards.forEach((entry) => {
    const act = entry.activity;
    const card = document.createElement('div');
    card.className = `fd-signup-card ${entry.isCompletedByMe ? 'is-completed' : entry.isFull ? 'is-full' : 'is-open'}`;

    const seatText = entry.maxParticipants !== null
      ? (entry.isFull
          ? tf('fd_seats_full', { active: entry.activeCount, max: entry.maxParticipants })
          : tf('fd_seats_open', { active: entry.activeCount, max: entry.maxParticipants, left: entry.seatsLeft }))
      : tf('fd_seats_unlimited', { active: entry.activeCount });

    const seatCls = entry.isFull ? 'full' : 'open';
    const skillsHtml = entry.skills
      .map((s) => `<span class="fd-signup-skill-pill">${esc(s.shortDesc)} <small>(${esc(s.cat)} ${esc(t('lvl_prefix'))}${s.level})</small></span>`)
      .join('');

    card.innerHTML = `
      <div class="fd-signup-card-top">
        <strong class="fd-signup-card-title">📋 ${esc(act.title)}</strong>
        <span class="fd-seat-badge ${seatCls}">${esc(seatText)}</span>
      </div>
      ${act.description ? `<p class="fd-signup-card-desc">${esc(act.description).replace(/\n/g, '<br>')}</p>` : ''}
      <div class="fd-signup-skills-wrap">${skillsHtml}</div>
    `;

    const footer = document.createElement('div');
    footer.className = 'fd-signup-card-footer';

    if (entry.isCompletedByMe) {
      footer.innerHTML = `<span class="fd-completed-tag">${esc(t('fd_badge_completed'))}</span>`;
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${entry.isFull ? 'btn-secondary' : 'btn-success'}`;
      btn.disabled = entry.isFull;
      btn.textContent = entry.isFull ? t('fd_btn_full') : t('fd_btn_enroll');
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        btn.textContent = t('fd_btn_enrolling');
        try {
          await enrollInActivity(act.id);
          justCompletedSignupActivity = false;
          await fdCallbacks.onEnrollmentsChanged();
          renderFrontDesk();
        } catch (err) {
          alert(err.message);
          await fdCallbacks.onEnrollmentsChanged();
          renderFrontDesk();
        }
      });
      footer.appendChild(btn);
    }

    card.appendChild(footer);
    cardsGrid.appendChild(card);
  });

  container.appendChild(cardsGrid);
}

export function renderFrontDesk() {
  const overlay = document.getElementById('frontDeskOverlay');
  const grid = document.getElementById('frontDeskGrid');
  const signupWrap = document.getElementById('frontDeskSignupWrap');
  const subtitleEl = document.getElementById('frontDeskSubtitle');
  const progressEl = document.getElementById('frontDeskProgressPill');
  const tasksEl = document.getElementById('frontDeskTaskCards');
  const lockedNoteEl = document.getElementById('frontDeskLockedNote');
  if (!overlay || !grid) return;

  const data = computeFrontDeskData(null, state.userProgress);
  updateFrontDeskButtonBadge();

  if (data.mode === 'pushed') {
    subtitleEl.textContent = t('fd_sub_pushed');
    progressEl.textContent = tf('fd_progress_pill', {
      done: data.donePushed,
      total: data.totalPushed,
      left: data.remainingCount
    });
    progressEl.style.display = 'inline-flex';
    if (lockedNoteEl) lockedNoteEl.style.display = 'block';
  } else if (data.mode === 'signup_picker') {
    subtitleEl.textContent = justCompletedSignupActivity ? t('fd_signup_after_done_sub') : t('fd_signup_sub');
    progressEl.style.display = 'none';
    if (lockedNoteEl) lockedNoteEl.style.display = 'block';
  } else if (data.mode === 'pushed_all_done') {
    subtitleEl.textContent = t('fd_sub_all_done');
    progressEl.textContent = tf('fd_progress_pill', {
      done: data.donePushed,
      total: data.totalPushed,
      left: 0
    });
    progressEl.style.display = data.totalPushed > 0 ? 'inline-flex' : 'none';
    if (lockedNoteEl) lockedNoteEl.style.display = 'none';
  } else {
    subtitleEl.textContent = t('fd_sub_suggested');
    progressEl.style.display = 'none';
    if (lockedNoteEl) lockedNoteEl.style.display = 'none';
  }

  // Opgavebeskrivelser for aktive tildelte / tilmeldte forløb
  if (tasksEl) {
    if (data.activities.length > 0) {
      tasksEl.style.display = 'flex';
      tasksEl.innerHTML = data.activities
        .map((act) => {
          const seatInfo =
            act.assignmentMode === 'signup' && act.maxParticipants !== null
              ? ` • ${act.activeCount}/${act.maxParticipants}`
              : '';
          return `
            <div class="fd-task-box">
              <div class="fd-task-head">
                <strong>📋 ${esc(act.title)}</strong>
                <span class="fd-task-counter">${act.totalCount - act.remainingCount} / ${act.totalCount}${esc(seatInfo)}</span>
              </div>
              ${act.description ? `<p class="fd-task-desc">${esc(act.description).replace(/\n/g, '<br>')}</p>` : ''}
            </div>
          `;
        })
        .join('');
    } else {
      tasksEl.style.display = 'none';
      tasksEl.innerHTML = '';
    }
  }

  // Tilmeldingskort (når brugeren kan vælge en ledig aktivitet)
  if (signupWrap) {
    renderSignupCardsSection(signupWrap, data.signupCards, justCompletedSignupActivity);
  }

  // Forstørrede udfordringsbrikker
  grid.innerHTML = '';
  const isMol = state.treeStyle === 'molecular';
  grid.classList.toggle('is-molecular', isMol);

  if (data.mode === 'signup_picker') {
    grid.style.display = 'none';
    lastComputedCount = 1;
    lastHasTaskCard = false;
    refreshIcons();
    return;
  }

  grid.style.display = 'flex';

  if (data.items.length === 0) {
    grid.innerHTML = `<div class="fd-task-box" style="text-align:center;"><strong>${esc(t('fd_all_skills_done'))}</strong></div>`;
    lastComputedCount = 1;
    lastHasTaskCard = false;
    applyResponsiveFrontDeskSizing(1, false);
    return;
  }

  const loc = getActiveLocation();
  data.items.forEach((item) => {
    const s = item.skill;
    const inProg = isSkillInProgress(state.userProgress, s.id);
    const pending = isSkillPending(state.userProgress, s.id);
    const branchStyle = getBranchColorStyle(s.cat);
    const mach = s.machineId ? getMachineById(s.machineId) : null;
    const machRank = mach && loc ? getMachineRankInBranch(loc, s.cat, s.branchId || null, mach.id) : null;
    const machLabel = mach ? (machRank ? `(${machRank}) ${mach.name}` : mach.name) : '';

    let statusCls = '';
    if (pending) statusCls = 'is-pending';
    else if (inProg) statusCls = 'is-in-progress';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `fd-node-btn ${isMol ? 'fd-node-circle' : 'fd-node-hex'} ${statusCls}`;
    if (branchStyle) btn.setAttribute('style', branchStyle);
    btn.setAttribute(
      'aria-label',
      `${s.shortDesc}, ${s.cat} ${t('level')} ${s.level}, ${s.points ?? DEFAULT_POINTS} pt`
    );

    const reasonText = item.reasonKey ? t(item.reasonKey) : '';

    btn.innerHTML = `
      ${isMol ? '' : FD_HEX_SVG}
      <div class="fd-node-content">
        <div class="fd-node-cat">${esc(s.cat)} • ${esc(t('lvl_prefix'))}${s.level}</div>
        <div class="fd-node-icon-wrap">
          <i data-lucide="${esc(s.svg || 'box')}" class="fd-node-icon" aria-hidden="true"></i>
        </div>
        <div class="fd-node-title">${esc(s.shortDesc)}</div>
        <div class="fd-node-meta">
          <span>${s.points ?? DEFAULT_POINTS} pt</span>
          ${machLabel ? `<span class="fd-node-mach">⚙️ ${esc(machLabel)}</span>` : ''}
        </div>
        ${reasonText ? `<div class="fd-node-reason">${esc(reasonText)}</div>` : ''}
      </div>
    `;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      fdCallbacks.onOpenSkill(s, e, false, state.userProgress, state.userProofPaths);
    });

    grid.appendChild(btn);
  });

  lastComputedCount = data.items.length;
  lastHasTaskCard = data.activities.length > 0 || (data.signupCards && data.signupCards.length > 0);
  applyResponsiveFrontDeskSizing(lastComputedCount, lastHasTaskCard);
  refreshIcons();
}

export function openFrontDesk({ force = false, autoTriggered = false } = {}) {
  const overlay = document.getElementById('frontDeskOverlay');
  if (!overlay) return false;

  const data = computeFrontDeskData(null, state.userProgress);

  if (!force) {
    if (data.mode === 'pushed_all_done') {
      closeFrontDesk();
      return false;
    }
    if (data.mode === 'pushed' && data.actionableRemainingCount === 0 && !data.hasOpenUncompletedSignup) {
      closeFrontDesk();
      return false;
    }
    if (data.mode === 'signup_picker' && !data.hasOpenUncompletedSignup && data.signupCards.every((c) => c.isCompletedByMe)) {
      closeFrontDesk();
      return false;
    }
    if (data.mode === 'suggested' && data.items.length === 0) {
      closeFrontDesk();
      return false;
    }
  }

  state.frontDeskOpen = true;
  document.body.classList.add('front-desk-open');
  renderFrontDesk();
  overlay.style.display = 'flex';
  if (autoTriggered) state.frontDeskAutoShown = true;
  return true;
}

export function closeFrontDesk() {
  const overlay = document.getElementById('frontDeskOverlay');
  state.frontDeskOpen = false;
  justCompletedSignupActivity = false;
  document.body.classList.remove('front-desk-open');
  if (overlay) overlay.style.display = 'none';
}

export function refreshFrontDeskIfOpen() {
  updateFrontDeskButtonBadge();
  if (state.frontDeskOpen) {
    renderFrontDesk();
  }
}

export async function syncCompletedEnrollments() {
  const uid = state.user?.id;
  if (!uid) return false;
  const pushed = getRelevantPushedActivities().filter((a) => a.assignmentMode === 'signup');
  let completedAny = false;

  for (const act of pushed) {
    const myActive = (state.activeClassEnrollments || []).find(
      (e) => e.activityId === act.id && e.userId === uid && !e.completedAt
    );
    if (!myActive || act.skillIds.length === 0) continue;
    const allDone = act.skillIds.every((sid) => isSkillDoneForActivity(state.userProgress, sid));
    if (allDone) {
      await markActivityEnrollmentCompleted(act.id);
      completedAny = true;
    }
  }

  if (completedAny) {
    justCompletedSignupActivity = true;
    await fdCallbacks.onEnrollmentsChanged();
  }
  return completedAny;
}

export async function handleSkillCompletedForFrontDesk() {
  await syncCompletedEnrollments();
  updateFrontDeskButtonBadge();
  const data = computeFrontDeskData(null, state.userProgress);

  if (data.mode === 'pushed') {
    if (data.actionableRemainingCount > 0) {
      openFrontDesk({ force: false, autoTriggered: true });
    } else {
      closeFrontDesk();
    }
    return;
  }

  if (data.mode === 'signup_picker') {
    if (data.hasOpenUncompletedSignup) {
      openFrontDesk({ force: false, autoTriggered: true });
    } else {
      closeFrontDesk();
    }
    return;
  }

  if (data.mode === 'pushed_all_done') {
    closeFrontDesk();
    return;
  }

  if (data.items.length > 0) {
    openFrontDesk({ force: false, autoTriggered: true });
  } else {
    closeFrontDesk();
  }
}
