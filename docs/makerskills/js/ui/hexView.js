import { DEFAULT_POINTS, DOMAIN_MAP, DOMAIN_ORDER, getBranchColorStyle } from '../config.js';
import { state } from '../state.js';
import { getDomainLabel, t, tf } from '../i18n.js';
import { esc, sortCategoriesConsistently } from '../utils.js';
import { resolveAvatarDisplayUrl } from '../api.js';
import {
  computeBranchProgression,
  getLatestCategoryTitle,
  getUnlockedCategoryTitles,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending
} from '../engine/progression.js';

const HEX_SVG = `
  <svg class="hex-svg" viewBox="0 0 100 86.6" aria-hidden="true">
    <polygon class="hex-outer-frame" points="25,2 75,2 98,43.3 75,84.6 25,84.6 2,43.3" />
    <polygon class="hex-inner-frame" points="28,9 72,9 90,43.3 72,77.6 28,77.6 10,43.3" />
  </svg>
`;

const STACKED_HEX_SVG = `
  <svg class="hex-svg stacked-hex-svg" viewBox="0 0 100 86.6" aria-hidden="true">
    <polygon class="stacked-strip" points="25.0,2.0 75.0,2.0 77.3,6.2 22.7,6.2" />
    <polygon class="stacked-strip" points="20.7,9.7 79.3,9.7 81.6,13.9 18.4,13.9" />
    <polygon class="stacked-strip" points="16.4,17.4 83.6,17.4 85.9,21.6 14.1,21.6" />
    <polygon class="stacked-center" points="12.0,25.3 88.0,25.3 98.0,43.3 88.0,61.3 12.0,61.3 2.0,43.3" />
    <polygon class="stacked-strip" points="14.1,65.0 85.9,65.0 83.6,69.2 16.4,69.2" />
    <polygon class="stacked-strip" points="18.4,72.7 81.6,72.7 79.3,76.9 20.7,76.9" />
    <polygon class="stacked-strip" points="22.7,80.4 77.3,80.4 75.0,84.6 25.0,84.6" />
  </svg>
`;

function getFoldText(isExpanded) {
  return isExpanded ? t('fold_hide') : t('fold_show');
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function attachBatchToggleHandler(collapsedBtn, col, batchKey, isExpanded, onRequestRender) {
  collapsedBtn.addEventListener('click', () => {
    if (collapsedBtn.dataset.animating === '1') return;

    if (isExpanded) {
      const members = Array.from(col.querySelectorAll(`[data-batch-member="${CSS.escape(batchKey)}"]`));
      if (members.length > 0 && !prefersReducedMotion()) {
        collapsedBtn.dataset.animating = '1';
        members.forEach((el, idx) => {
          el.style.setProperty('--stagger-idx', String(members.length - 1 - idx));
          el.classList.remove('hex-tier-expanding');
          el.classList.add('hex-tier-collapsing');
        });
        setTimeout(() => {
          state.manuallyExpandedBatches[batchKey] = false;
          state.justCollapsedBatch = batchKey;
          onRequestRender();
        }, 230);
        return;
      }
      state.manuallyExpandedBatches[batchKey] = false;
      state.justCollapsedBatch = batchKey;
      onRequestRender();
    } else {
      state.manuallyExpandedBatches[batchKey] = true;
      state.justExpandedBatch = batchKey;
      onRequestRender();
    }
  });
}

function createSkillHexButton(skill, progressMap, activeProofs, isReadOnly, onOpenSkill) {
  const achieved = isSkillAchieved(progressMap, skill.id);
  const pending = isSkillPending(progressMap, skill.id);
  const inProg = isSkillInProgress(progressMap, skill.id);
  const hasPhoto = !!(activeProofs && activeProofs[skill.id]);

  let statusClass = '';
  let statusAria = t('not_started_aria');
  if (achieved) { statusClass = 'active'; statusAria = t('state_achieved'); }
  else if (pending) { statusClass = 'pending'; statusAria = t('state_pending'); }
  else if (inProg) { statusClass = 'in-progress'; statusAria = t('state_in_progress'); }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `hex-container ${statusClass} ${!skill.isOfficial ? 'custom-skill' : ''}`;
  btn.dataset.skillId = skill.id;
  btn.setAttribute(
    'aria-label',
    `${skill.shortDesc}, ${skill.cat} ${t('level')} ${skill.level}, ${statusAria}`
  );

  btn.innerHTML = `
    ${HEX_SVG}
    <div class="hex-content">
      <i data-lucide="${esc(pending ? 'hourglass' : skill.svg)}" class="hex-icon" aria-hidden="true"></i>
      <div class="hex-text">${esc(skill.shortDesc)}</div>
      <div class="hex-level">${skill.level}</div>
    </div>
    ${achieved ? `<span class="hex-achieved-check" aria-hidden="true">✓</span>` : ''}
    ${!skill.isOfficial ? `<span class="hex-custom-star" title="${esc(t('custom_badge'))}">★</span>` : ''}
    ${hasPhoto ? `<span class="hex-mini-badge" aria-hidden="true">📷</span>` : ''}
  `;

  btn.addEventListener('click', (e) => onOpenSkill(skill, e, isReadOnly, progressMap, activeProofs, 'desc'));
  return btn;
}

let hexRenderToken = 0;

export async function renderHexViewIntoContainer(
  container,
  skillsList,
  progressMap,
  { isReadOnly = false, proofMap = null, onOpenSkill, onOpenBranchInfo = null, onOpenAvatarUpload = null, onRequestRender }
) {
  const myToken = ++hexRenderToken;
  const avatarUrl = !isReadOnly && state.avatarPath ? await resolveAvatarDisplayUrl(state.avatarPath) : '';
  if (myToken !== hexRenderToken) return;

  container.innerHTML = '';

  const activeProofs = proofMap || state.userProofPaths;
  const activeDomains = [...new Set(skillsList.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  activeDomains.forEach((d) => {
    if (!orderedDomains.includes(d)) orderedDomains.push(d);
  });

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);

  const allCatsInLang = sortCategoriesConsistently([...new Set(langSkills.filter((s) => s.isOfficial).map((s) => s.cat))]);
  const unlockedTitleBadges = [];
  allCatsInLang.forEach((c) => {
    const titles = getUnlockedCategoryTitles(c, langSkills, progressMap);
    titles.forEach((item) => {
      unlockedTitleBadges.push({ cat: c, title: item.title });
    });
  });

  if (!isReadOnly) {
    const avatarBar = document.createElement('div');
    avatarBar.className = 'hex-avatar-bar';

    const leftBadges = unlockedTitleBadges.filter((_, idx) => idx % 2 === 0);
    const rightBadges = unlockedTitleBadges.filter((_, idx) => idx % 2 === 1);

    if (leftBadges.length > 0) {
      const leftWrap = document.createElement('div');
      leftWrap.className = 'avatar-title-badges avatar-title-badges-left';
      leftWrap.innerHTML = leftBadges
        .map((b) => `<span class="avatar-title-badge" title="${esc(b.cat)}">🎖️ ${esc(b.title)}</span>`)
        .join('');
      avatarBar.appendChild(leftWrap);
    }

    const avatarBtn = document.createElement('button');
    avatarBtn.type = 'button';
    avatarBtn.className = 'hex-avatar-hex-btn';
    avatarBtn.setAttribute('aria-label', `${state.userName} – ${t('avatar_upload_hint')}`);
    avatarBtn.title = t('avatar_upload_hint');
    avatarBtn.innerHTML = `
      <span class="hex-avatar-frame">
        <svg class="hex-svg" viewBox="0 0 100 86.6" aria-hidden="true">
          <polygon class="hex-avatar-outer" points="25,2 75,2 98,43.3 75,84.6 25,84.6 2,43.3" />
        </svg>
        <span class="hex-avatar-clip">
          ${
            avatarUrl
              ? `<img src="${esc(avatarUrl)}" alt="${esc(state.userName)}" class="hex-avatar-img">`
              : `<i data-lucide="user-circle" aria-hidden="true" style="width:34px; height:34px; color:var(--accent-primary);"></i>`
          }
        </span>
      </span>
      <span class="hex-avatar-name">${esc(state.userName)}</span>
      <span class="hex-avatar-hint">${esc(t('avatar_upload_hint'))}</span>
    `;
    avatarBtn.addEventListener('click', () => {
      if (typeof onOpenAvatarUpload === 'function') onOpenAvatarUpload();
    });
    avatarBar.appendChild(avatarBtn);

    if (rightBadges.length > 0) {
      const rightWrap = document.createElement('div');
      rightWrap.className = 'avatar-title-badges avatar-title-badges-right';
      rightWrap.innerHTML = rightBadges
        .map((b) => `<span class="avatar-title-badge" title="${esc(b.cat)}">🎖️ ${esc(b.title)}</span>`)
        .join('');
      avatarBar.appendChild(rightWrap);
    }

    container.appendChild(avatarBar);
  }

  const gridWrap = document.createElement('div');
  gridWrap.className = 'hex-grid-wrapper';
  const currentCollapsedKeys = new Set();

  orderedDomains.forEach((domainName) => {
    const domainSkills = skillsList.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domainSkills.length === 0) return;

    const section = document.createElement('section');
    section.className = 'hex-domain-section';

    const header = document.createElement('h2');
    header.className = 'hex-domain-header';
    header.textContent = getDomainLabel(domainName);
    section.appendChild(header);

    const colsWrap = document.createElement('div');
    colsWrap.className = 'hex-domain-columns';

    const domainCats = sortCategoriesConsistently([...new Set(domainSkills.map((s) => s.cat))]);

    domainCats.forEach((catName) => {
      const catSkills = domainSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const progState = computeBranchProgression(catName, catSkills, progressMap);

      const col = document.createElement('div');
      col.className = 'hex-column';
      const catBranchId = catSkills[0]?.branchId || null;
      col.setAttribute('style', getBranchColorStyle(catName, catBranchId));

      const catIcon = catSkills[0]?.svg || 'folder';
      const catDone = catSkills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const isCatAllDone = catDone === catSkills.length && catSkills.length > 0;
      const activeBadge = getLatestCategoryTitle(catName, langSkills, progressMap);

      const catHex = document.createElement('button');
      catHex.type = 'button';
      catHex.className = `hex-container cat-hex-container ${isCatAllDone || activeBadge ? 'completed' : ''}`;
      catHex.title = t('branch_click_hint');
      catHex.setAttribute(
        'aria-label',
        tf('hex_cat_aria', { cat: catName, done: catDone, total: catSkills.length, hint: t('branch_click_hint') })
      );
      catHex.innerHTML = `
        ${HEX_SVG}
        <div class="hex-content">
          <i data-lucide="${esc(catIcon)}" class="cat-big-icon" aria-hidden="true"></i>
          <div class="hex-cat-name">${esc(catName)}</div>
        </div>
      `;
      catHex.addEventListener('click', () => {
        if (typeof onOpenBranchInfo === 'function') onOpenBranchInfo(catName, catBranchId);
      });
      col.appendChild(catHex);

      const earnedCat = catSkills.reduce(
        (sum, s) => sum + (isSkillAchieved(progressMap, s.id) ? (s.points ?? DEFAULT_POINTS) : 0),
        0
      );
      const maxCat = catSkills.reduce((sum, s) => sum + (s.points ?? DEFAULT_POINTS), 0);

      const footerWrap = document.createElement('div');
      footerWrap.className = 'hex-branch-footer';

      const pill = document.createElement('div');
      pill.className = 'hex-branch-pill';
      if (progState.nextLockedInfo) {
        pill.innerHTML = `${esc(t('lvl_prefix'))}${progState.nextLockedInfo.level}: <strong>${progState.nextLockedInfo.earned}/${progState.nextLockedInfo.required} pt</strong>`;
      } else {
        pill.innerHTML = `<strong>${earnedCat}/${maxCat} pt</strong>`;
      }
      footerWrap.appendChild(pill);

      if (activeBadge) {
        const titleUnderPill = document.createElement('div');
        titleUnderPill.className = 'hex-branch-title-badge';
        titleUnderPill.title = activeBadge;
        titleUnderPill.textContent = `🎖️ ${activeBadge}`;
        footerWrap.appendChild(titleUnderPill);
      }
      col.appendChild(footerWrap);

      progState.levelsData.forEach((lvlObj) => {
        if (lvlObj.visibleSkills.length === 0) return;

        const batchKey = `hex_${catName}_lvl_${lvlObj.level}`;

        if (lvlObj.isThresholdMet && lvlObj.achievedSkills.length > 0) {
          currentCollapsedKeys.add(batchKey);
          const isExpanded = !!state.manuallyExpandedBatches[batchKey];
          const groupLabel = `${t('level')} ${lvlObj.level}`;
          const countLabel = `${lvlObj.achievedSkills.length}/${lvlObj.skills.length}`;
          const isAutoCollapsed = !isReadOnly && state.knownCollapsedBatchesReady && !state.knownCollapsedBatches.has(batchKey) && !isExpanded;
          const isJustCollapsed = state.justCollapsedBatch === batchKey;

          const collapsedBtn = document.createElement('button');
          collapsedBtn.type = 'button';
          collapsedBtn.className = `hex-container subcat-hex stacked-hex completed ${lvlObj.isAllAchieved ? 'all-done' : 'partial-done'}${isJustCollapsed ? ' hex-stacked-pop' : ''}${isAutoCollapsed ? ' hex-stacked-auto-collapse' : ''}`;
          collapsedBtn.dataset.batchKey = batchKey;
          collapsedBtn.setAttribute('aria-expanded', String(isExpanded));
          collapsedBtn.setAttribute(
            'aria-label',
            tf('hex_collapsed_aria', {
              cat: catName,
              group: groupLabel,
              count: countLabel,
              action: isExpanded ? t('action_hide') : t('action_show')
            })
          );
          collapsedBtn.innerHTML = `
            ${STACKED_HEX_SVG}
            <div class="hex-content stacked-hex-content">
              <div class="stacked-title">${esc(groupLabel)}</div>
              <div class="subcat-fold-label">${esc(getFoldText(isExpanded))}</div>
            </div>
          `;
          attachBatchToggleHandler(collapsedBtn, col, batchKey, isExpanded, onRequestRender);
          col.appendChild(collapsedBtn);

          if (isExpanded) {
            const isJustExpanded = state.justExpandedBatch === batchKey;
            lvlObj.achievedSkills.forEach((s, idx) => {
              const memberBtn = createSkillHexButton(s, progressMap, activeProofs, isReadOnly, onOpenSkill);
              memberBtn.dataset.batchMember = batchKey;
              memberBtn.style.setProperty('--stagger-idx', String(idx));
              if (isJustExpanded) memberBtn.classList.add('hex-tier-expanding');
              col.appendChild(memberBtn);
            });
          }

          lvlObj.remainingSkills.forEach((s) => {
            col.appendChild(createSkillHexButton(s, progressMap, activeProofs, isReadOnly, onOpenSkill));
          });
        } else {
          lvlObj.visibleSkills.forEach((s) => {
            col.appendChild(createSkillHexButton(s, progressMap, activeProofs, isReadOnly, onOpenSkill));
          });
        }
      });

      colsWrap.appendChild(col);
    });

    section.appendChild(colsWrap);
    gridWrap.appendChild(section);
  });

  container.appendChild(gridWrap);

  if (!isReadOnly) {
    state.knownCollapsedBatches = currentCollapsedKeys;
    state.knownCollapsedBatchesReady = true;
  }
  state.justExpandedBatch = null;
  state.justCollapsedBatch = null;
}

function createClassSkillHexButton(skill, stat, totalStudents, onSelectSkill, { selectionMode = false, isSelected = false } = {}) {
  const achievedCount = stat?.achieved.length || 0;
  const activeOthersCount = (stat?.pending.length || 0) + (stat?.inProgress.length || 0);
  const allDone = totalStudents > 0 && achievedCount === totalStudents;
  const someActive = !allDone && (achievedCount > 0 || activeOthersCount > 0);

  let stateClass = '';
  if (allDone) stateClass = 'class-all';
  else if (someActive) stateClass = 'class-partial';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `hex-container ${stateClass}${selectionMode ? ' class-selectable' : ''}${isSelected ? ' class-skill-selected' : ''}`;
  if (selectionMode) btn.setAttribute('aria-pressed', String(isSelected));
  btn.setAttribute(
    'aria-label',
    tf('class_skill_aria', { title: skill.shortDesc, done: achievedCount, total: totalStudents })
  );

  btn.innerHTML = `
    ${HEX_SVG}
    ${isSelected ? '<span class="class-select-check" aria-hidden="true">✓</span>' : ''}
    <div class="hex-content">
      <i data-lucide="${esc(skill.svg)}" class="hex-icon" aria-hidden="true"></i>
      <div class="hex-text">${esc(skill.shortDesc)}</div>
      <div class="hex-class-counter">${achievedCount}/${totalStudents}</div>
    </div>
  `;

  btn.addEventListener('click', () => onSelectSkill(skill));
  return btn;
}

export function renderClassHexViewIntoContainer(
  container,
  skillsList,
  classStats,
  { onSelectSkill, onRequestRender, selectionMode = false, selectedSkillIds = null }
) {
  container.innerHTML = '';
  const totalStudents = classStats.totalStudents || 0;
  const activeDomains = [...new Set(skillsList.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  activeDomains.forEach((d) => {
    if (!orderedDomains.includes(d)) orderedDomains.push(d);
  });

  const gridWrap = document.createElement('div');
  gridWrap.className = 'hex-grid-wrapper';

  orderedDomains.forEach((domainName) => {
    const domainSkills = skillsList.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domainSkills.length === 0) return;

    const section = document.createElement('section');
    section.className = 'hex-domain-section';

    const header = document.createElement('h2');
    header.className = 'hex-domain-header';
    header.textContent = getDomainLabel(domainName);
    section.appendChild(header);

    const colsWrap = document.createElement('div');
    colsWrap.className = 'hex-domain-columns';

    const domainCats = sortCategoriesConsistently([...new Set(domainSkills.map((s) => s.cat))]);

    domainCats.forEach((catName) => {
      const catSkills = domainSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const col = document.createElement('div');
      col.className = 'hex-column';
      const catBranchId = catSkills[0]?.branchId || null;
      col.setAttribute('style', getBranchColorStyle(catName, catBranchId));

      const catIcon = catSkills[0]?.svg || 'folder';
      const allSkillsAllDone =
        totalStudents > 0 &&
        catSkills.length > 0 &&
        catSkills.every((s) => (classStats.bySkill[s.id]?.achieved.length || 0) === totalStudents);

      const catHex = document.createElement('div');
      catHex.className = `hex-container cat-hex-container ${allSkillsAllDone ? 'completed' : ''}`;
      catHex.innerHTML = `
        ${HEX_SVG}
        <div class="hex-content">
          <i data-lucide="${esc(catIcon)}" class="cat-big-icon" aria-hidden="true"></i>
          <div class="hex-cat-name">${esc(catName)}</div>
        </div>
      `;
      col.appendChild(catHex);

      const fullyAchievedSkillsCount = catSkills.filter(
        (s) => totalStudents > 0 && (classStats.bySkill[s.id]?.achieved.length || 0) === totalStudents
      ).length;
      const footerWrap = document.createElement('div');
      footerWrap.className = 'hex-branch-footer';
      const pill = document.createElement('div');
      pill.className = 'hex-branch-pill';
      pill.innerHTML = `${esc(t('all_label'))}: <strong>${fullyAchievedSkillsCount}/${catSkills.length}</strong>`;
      footerWrap.appendChild(pill);
      col.appendChild(footerWrap);

      const uniqueLevels = [...new Set(catSkills.map((s) => parseInt(s.level, 10) || 1))].sort((a, b) => a - b);

      uniqueLevels.forEach((lvl) => {
        const lvlSkills = catSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
        const levelAllStudentsDone =
          totalStudents > 0 &&
          lvlSkills.length > 0 &&
          lvlSkills.every((s) => (classStats.bySkill[s.id]?.achieved.length || 0) === totalStudents);

        const batchKey = `class_hex_${catName}_lvl_${lvl}`;

        if (levelAllStudentsDone) {
          const isExpanded = !!state.manuallyExpandedBatches[batchKey];
          const isJustCollapsed = state.justCollapsedBatch === batchKey;

          const collapsedBtn = document.createElement('button');
          collapsedBtn.type = 'button';
          collapsedBtn.className = `hex-container subcat-hex stacked-hex completed all-done${isJustCollapsed ? ' hex-stacked-pop' : ''}`;
          collapsedBtn.dataset.batchKey = batchKey;
          collapsedBtn.setAttribute('aria-expanded', String(isExpanded));
          collapsedBtn.innerHTML = `
            ${STACKED_HEX_SVG}
            <div class="hex-content stacked-hex-content">
              <div class="stacked-title">${esc(t('level'))} ${lvl}</div>
              <div class="subcat-fold-label">${esc(getFoldText(isExpanded))}</div>
            </div>
          `;
          attachBatchToggleHandler(collapsedBtn, col, batchKey, isExpanded, onRequestRender);
          col.appendChild(collapsedBtn);

          if (isExpanded) {
            const isJustExpanded = state.justExpandedBatch === batchKey;
            lvlSkills.forEach((s, idx) => {
              const memberBtn = createClassSkillHexButton(s, classStats.bySkill[s.id], totalStudents, onSelectSkill, { selectionMode, isSelected: !!selectedSkillIds?.has(s.id) });
              memberBtn.dataset.batchMember = batchKey;
              memberBtn.style.setProperty('--stagger-idx', String(idx));
              if (isJustExpanded) memberBtn.classList.add('hex-tier-expanding');
              col.appendChild(memberBtn);
            });
          }
        } else {
          lvlSkills.forEach((s) => {
            col.appendChild(createClassSkillHexButton(s, classStats.bySkill[s.id], totalStudents, onSelectSkill, { selectionMode, isSelected: !!selectedSkillIds?.has(s.id) }));
          });
        }
      });

      colsWrap.appendChild(col);
    });

    section.appendChild(colsWrap);
    gridWrap.appendChild(section);
  });

  container.appendChild(gridWrap);
  state.justExpandedBatch = null;
  state.justCollapsedBatch = null;
}
