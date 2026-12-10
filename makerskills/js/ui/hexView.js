import { DEFAULT_POINTS, DOMAIN_MAP, DOMAIN_ORDER, getBranchColorStyle } from '../config.js';
import { state } from '../state.js';
import { t } from '../i18n.js';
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
  if (state.lang === 'en') return isExpanded ? '▲ Hide' : '▼ Show';
  if (state.lang === 'uk') return isExpanded ? '▲ Приховати' : '▼ Показати';
  return isExpanded ? '▲ Skjul' : '▼ Vis';
}

function getCollapsedGroupLabel(skillsInLevel, levelNum) {
  const uniqueSubs = [...new Set(skillsInLevel.map((s) => (s.subCat || '').trim()).filter(Boolean))];
  if (uniqueSubs.length === 1) return uniqueSubs[0];
  return `${t('mastered_tier')} ${levelNum}`;
}

function createSkillHexButton(skill, progressMap, activeProofs, isReadOnly, onOpenSkill) {
  const achieved = isSkillAchieved(progressMap, skill.id);
  const pending = isSkillPending(progressMap, skill.id);
  const inProg = isSkillInProgress(progressMap, skill.id);
  const hasPhoto = !!(activeProofs && activeProofs[skill.id]);

  let statusClass = '';
  if (achieved) statusClass = 'active';
  else if (pending) statusClass = 'pending';
  else if (inProg) statusClass = 'in-progress';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `hex-container ${statusClass} ${!skill.isOfficial ? 'custom-skill' : ''}`;
  btn.dataset.skillId = skill.id;
  btn.setAttribute(
    'aria-label',
    `${skill.shortDesc}, ${skill.cat} ${t('level')} ${skill.level}, ${statusClass || 'ikke startet'}`
  );

  btn.innerHTML = `
    ${HEX_SVG}
    <div class="hex-content">
      <i data-lucide="${esc(pending ? 'hourglass' : skill.svg)}" class="hex-icon" aria-hidden="true"></i>
      <div class="hex-text">${esc(skill.shortDesc)}</div>
      <div class="hex-level">${skill.level}</div>
    </div>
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
  const activeDomains = [...new Set(skillsList.map((s) => DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  activeDomains.forEach((d) => {
    if (!orderedDomains.includes(d)) orderedDomains.push(d);
  });

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);

  // Saml alle opnåede titler på tværs af grene til badges rundt om avataren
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

  orderedDomains.forEach((domainName) => {
    const domainSkills = skillsList.filter((s) => (DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domainSkills.length === 0) return;

    const section = document.createElement('section');
    section.className = 'hex-domain-section';

    const header = document.createElement('h2');
    header.className = 'hex-domain-header';
    header.textContent = domainName;
    section.appendChild(header);

    const colsWrap = document.createElement('div');
    colsWrap.className = 'hex-domain-columns';

    const domainCats = sortCategoriesConsistently([...new Set(domainSkills.map((s) => s.cat))]);

    domainCats.forEach((catName) => {
      const catSkills = domainSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const progState = computeBranchProgression(catName, catSkills, progressMap);

      const col = document.createElement('div');
      col.className = 'hex-column';
      col.setAttribute('style', getBranchColorStyle(catName));

      const catIcon = catSkills[0]?.svg || 'folder';
      const catDone = catSkills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const isCatAllDone = catDone === catSkills.length && catSkills.length > 0;
      const activeBadge = getLatestCategoryTitle(catName, langSkills, progressMap);

      const catHex = document.createElement('button');
      catHex.type = 'button';
      catHex.className = `hex-container cat-hex-container ${isCatAllDone || activeBadge ? 'completed' : ''}`;
      catHex.title = t('branch_click_hint');
      catHex.setAttribute('aria-label', `${catName}: ${catDone} af ${catSkills.length} – ${t('branch_click_hint')}`);
      catHex.innerHTML = `
        ${HEX_SVG}
        <div class="hex-content">
          <i data-lucide="${esc(catIcon)}" class="cat-big-icon" aria-hidden="true"></i>
          <div class="hex-cat-name">${esc(catName)}</div>
        </div>
      `;
      catHex.addEventListener('click', () => {
        if (typeof onOpenBranchInfo === 'function') onOpenBranchInfo(catName);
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
        pill.innerHTML = `T${progState.nextLockedInfo.level}: <strong>${progState.nextLockedInfo.earned}/${progState.nextLockedInfo.required} pt</strong>`;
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
          const isExpanded = !!state.manuallyExpandedBatches[batchKey];
          const groupLabel = `${t('level')} ${lvlObj.level}`;
          const countLabel = `${lvlObj.achievedSkills.length}/${lvlObj.skills.length}`;

          const collapsedBtn = document.createElement('button');
          collapsedBtn.type = 'button';
          collapsedBtn.className = `hex-container subcat-hex stacked-hex completed ${lvlObj.isAllAchieved ? 'all-done' : 'partial-done'}`;
          collapsedBtn.setAttribute('aria-expanded', String(isExpanded));
          collapsedBtn.setAttribute(
            'aria-label',
            `${catName} ${groupLabel} (${countLabel} opnåede udfordringer) – klik for at ${isExpanded ? 'skjule' : 'vise'}`
          );
          collapsedBtn.innerHTML = `
            ${STACKED_HEX_SVG}
            <div class="hex-content stacked-hex-content">
              <div class="stacked-title">${esc(groupLabel)}</div>
              <div class="subcat-fold-label">${esc(getFoldText(isExpanded))}</div>
            </div>
          `;
          collapsedBtn.addEventListener('click', () => {
            state.manuallyExpandedBatches[batchKey] = !isExpanded;
            onRequestRender();
          });
          col.appendChild(collapsedBtn);

          // Hvis brugeren folder samlingen ud, vises de opnåede udfordringer lige over samlingen
          if (isExpanded) {
            lvlObj.achievedSkills.forEach((s) => {
              col.appendChild(createSkillHexButton(s, progressMap, activeProofs, isReadOnly, onOpenSkill));
            });
          }

          // Resterende ikke-opnåede udfordringer i samme trin forbliver synlige lige over det kollapsede ikon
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
}

/* ============================================================================
   HOLD-OVERBLIK (6-KANT):
   - Alle opnået -> fyldt ud med grøn farve
   - Nogen opnået / i gang -> IKKE fyldt ud, men kantfarve + tæller (X/Y)
   - Klik på udfordring -> viser liste over elever der mangler udfordringen
   ============================================================================ */
function createClassSkillHexButton(skill, stat, totalStudents, onSelectSkill) {
  const achievedCount = stat?.achieved.length || 0;
  const activeOthersCount = (stat?.pending.length || 0) + (stat?.inProgress.length || 0);
  const allDone = totalStudents > 0 && achievedCount === totalStudents;
  const someActive = !allDone && (achievedCount > 0 || activeOthersCount > 0);

  let stateClass = '';
  if (allDone) stateClass = 'class-all';
  else if (someActive) stateClass = 'class-partial';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `hex-container ${stateClass}`;
  btn.setAttribute(
    'aria-label',
    `${skill.shortDesc}: ${achievedCount} af ${totalStudents} elever har opnået udfordringen. Klik for at se hvem der mangler.`
  );

  btn.innerHTML = `
    ${HEX_SVG}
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
  { onSelectSkill, onRequestRender }
) {
  container.innerHTML = '';
  const totalStudents = classStats.totalStudents || 0;
  const activeDomains = [...new Set(skillsList.map((s) => DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  activeDomains.forEach((d) => {
    if (!orderedDomains.includes(d)) orderedDomains.push(d);
  });

  const gridWrap = document.createElement('div');
  gridWrap.className = 'hex-grid-wrapper';

  orderedDomains.forEach((domainName) => {
    const domainSkills = skillsList.filter((s) => (DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domainSkills.length === 0) return;

    const section = document.createElement('section');
    section.className = 'hex-domain-section';

    const header = document.createElement('h2');
    header.className = 'hex-domain-header';
    header.textContent = domainName;
    section.appendChild(header);

    const colsWrap = document.createElement('div');
    colsWrap.className = 'hex-domain-columns';

    const domainCats = sortCategoriesConsistently([...new Set(domainSkills.map((s) => s.cat))]);

    domainCats.forEach((catName) => {
      const catSkills = domainSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const col = document.createElement('div');
      col.className = 'hex-column';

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
          const groupLabel = getCollapsedGroupLabel(lvlSkills, lvl);
          const groupIcon = lvlSkills[0]?.svg || catIcon;

          const collapsedBtn = document.createElement('button');
          collapsedBtn.type = 'button';
          collapsedBtn.className = 'hex-container subcat-hex stacked-hex completed all-done';
          collapsedBtn.setAttribute('aria-expanded', String(isExpanded));
          collapsedBtn.innerHTML = `
            ${STACKED_HEX_SVG}
            <div class="hex-content stacked-hex-content">
              <div class="stacked-title">${esc(t('level'))} ${lvl}</div>
              <div class="subcat-fold-label">${esc(getFoldText(isExpanded))}</div>
            </div>
          `;
          collapsedBtn.addEventListener('click', () => {
            state.manuallyExpandedBatches[batchKey] = !isExpanded;
            onRequestRender();
          });
          col.appendChild(collapsedBtn);

          if (isExpanded) {
            lvlSkills.forEach((s) => {
              col.appendChild(createClassSkillHexButton(s, classStats.bySkill[s.id], totalStudents, onSelectSkill));
            });
          }
        } else {
          lvlSkills.forEach((s) => {
            col.appendChild(createClassSkillHexButton(s, classStats.bySkill[s.id], totalStudents, onSelectSkill));
          });
        }
      });

      colsWrap.appendChild(col);
    });

    section.appendChild(colsWrap);
    gridWrap.appendChild(section);
  });

  container.appendChild(gridWrap);
}
