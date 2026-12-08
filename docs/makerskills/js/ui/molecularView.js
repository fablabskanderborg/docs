import { DEFAULT_POINTS, DOMAIN_ICONS, DOMAIN_MAP, DOMAIN_ORDER } from '../config.js';
import { state } from '../state.js';
import { t } from '../i18n.js';
import { esc, sortCategoriesConsistently } from '../utils.js';
import { resolveProofDisplayUrl } from '../api.js';
import {
  computeBranchProgression,
  getLatestCategoryTitle,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending
} from '../engine/progression.js';

export async function renderMolecularIntoContainer(
  container,
  skillsList,
  progressMap,
  { isReadOnly = false, proofMap = null, onOpenSkill, onOpenAvatarUpload, onRequestRender }
) {
  container.innerHTML = '';
  const activeProofs = proofMap || state.userProofPaths;
  const activeDomains = [...new Set(skillsList.map((s) => DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  if (orderedDomains.length === 0 && activeDomains.length > 0) orderedDomains.push(...activeDomains);

  const curExpandedDomains = isReadOnly ? state.studentViewExpandedDomains : state.expandedDomains;
  const curExpandedCats = isReadOnly ? state.studentViewExpandedCategories : state.expandedCategories;

  const topBar = document.createElement('div');
  topBar.className = 'organic-breadcrumb-bar';
  if (curExpandedDomains.size > 0 || curExpandedCats.size > 0) {
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'btn btn-sm btn-secondary';
    collapseBtn.textContent = t('collapse_all_bubbles');
    collapseBtn.addEventListener('click', () => {
      curExpandedDomains.clear();
      curExpandedCats.clear();
      onRequestRender();
    });
    topBar.appendChild(collapseBtn);
  } else {
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:0.86rem; color:var(--text-muted); font-style:italic;';
    hint.textContent = `🫧 ${t('click_bubble_hint')}`;
    topBar.appendChild(hint);
  }
  container.appendChild(topBar);

  // Vandrette rækker nedefra og op (y=0 er øverst, større y er længere nede)
  const rowGap = 155;
  const colSpacing = 145;
  let currentY = 420;

  const nodes = [];
  const bonds = [];

  // 1. Stam-bobbel nederst på linje i midten
  const trunkNode = {
    id: 'TRUNK_AVATAR',
    type: 'trunk',
    x: 0,
    y: currentY,
    r: 56
  };
  nodes.push(trunkNode);

  // 2. Grundgrene på linje ovenover stammen
  currentY -= rowGap;
  const domainNodes = [];
  const domCount = orderedDomains.length;
  const domStartX = -((domCount - 1) * (colSpacing * 1.35)) / 2;

  orderedDomains.forEach((domainName, idx) => {
    const domSkills = skillsList.filter((s) => (DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domSkills.length === 0) return;

    const dNode = {
      id: `DOM_${domainName}`,
      type: 'domain',
      domainName,
      skills: domSkills,
      isExpanded: curExpandedDomains.has(domainName),
      x: domStartX + idx * (colSpacing * 1.35),
      y: currentY,
      r: 52
    };
    nodes.push(dNode);
    domainNodes.push(dNode);
    bonds.push({ source: trunkNode, target: dNode, isActive: dNode.isExpanded });
  });

  // 3. Grenene (kategorierne) på linje ovenover aktive grundgrene
  const activeCats = [];
  domainNodes.forEach((dNode) => {
    if (!dNode.isExpanded) return;
    const cats = sortCategoriesConsistently([...new Set(dNode.skills.map((s) => s.cat))]);
    cats.forEach((catName) => {
      activeCats.push({ catName, parentDomain: dNode, skills: dNode.skills.filter((s) => s.cat === catName) });
    });
  });

  const catNodes = [];
  if (activeCats.length > 0) {
    currentY -= rowGap;
    const catStartX = -((activeCats.length - 1) * colSpacing) / 2;

    activeCats.forEach((item, idx) => {
      const catSkills = item.skills.sort((a, b) => a.level - b.level);
      const cNode = {
        id: `CAT_${item.catName}`,
        type: 'category',
        catName: item.catName,
        skills: catSkills,
        isExpanded: curExpandedCats.has(item.catName),
        x: catStartX + idx * colSpacing,
        y: currentY,
        r: 46
      };
      nodes.push(cNode);
      catNodes.push(cNode);
      bonds.push({ source: item.parentDomain, target: cNode, isActive: cNode.isExpanded });
    });
  }

  // 4. Ledige udfordringer pr. trin lagt ud på linje over deres gren
  const skillNodeById = {};
  const openCats = catNodes.filter((c) => c.isExpanded && c.skills.length > 0);

  if (openCats.length > 0) {
    const levelBuckets = new Map(); // level -> [{ skill, parentAnchor, isExcOnly }]

    openCats.forEach((cNode) => {
      const progState = computeBranchProgression(cNode.catName, cNode.skills, progressMap);
      let prevAnchor = cNode;

      progState.levelsData.forEach((lvlObj) => {
        if (!lvlObj.visibleSkills.length) return;
        const lvl = lvlObj.level;
        if (!levelBuckets.has(lvl)) levelBuckets.set(lvl, []);

        lvlObj.visibleSkills.forEach((s) => {
          const isExcOnly =
            !lvlObj.isUnlocked &&
            s.isOfficial &&
            progState.exceptionUnlockedIds.has(s.id) &&
            !isSkillAchieved(progressMap, s.id);

          levelBuckets.get(lvl).push({
            skill: s,
            parentAnchor: prevAnchor,
            isExcOnly
          });
        });

        if (lvlObj.isUnlocked && lvlObj.visibleSkills.length > 0) {
          prevAnchor = lvlObj.visibleSkills[0];
        }
      });
    });

    const sortedLevels = [...levelBuckets.keys()].sort((a, b) => a - b);
    sortedLevels.forEach((lvl) => {
      currentY -= rowGap;
      const items = levelBuckets.get(lvl);
      const startX = -((items.length - 1) * (colSpacing * 1.15)) / 2;

      items.forEach((entry, idx) => {
        const sNode = {
          id: `SKILL_${entry.skill.id}`,
          type: 'skill',
          skill: entry.skill,
          isExceptionUnlocked: entry.isExcOnly,
          x: startX + idx * (colSpacing * 1.15),
          y: currentY,
          r: 44
        };
        nodes.push(sNode);
        skillNodeById[entry.skill.id] = sNode;

        const anchorNode =
          entry.parentAnchor?.type === 'category'
            ? entry.parentAnchor
            : skillNodeById[entry.parentAnchor?.id] || openCats[0];

        bonds.push({
          source: anchorNode,
          target: sNode,
          isActive: true,
          isAchieved: isSkillAchieved(progressMap, entry.skill.id)
        });
      });
    });

    // Forbindelser (inkl. undtagelser) tegnes som almindelige forbindelseslinjer uden rød farve
    state.skillConnections.forEach((conn) => {
      const src = skillNodeById[conn.from_skill_id];
      const trg = skillNodeById[conn.to_skill_id];
      if (src && trg) {
        bonds.push({
          source: src,
          target: trg,
          isActive: true,
          isAchieved: isSkillAchieved(progressMap, conn.from_skill_id)
        });
      }
    });
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  nodes.forEach((n) => {
    const pad = n.r + 65;
    if (n.x - pad < minX) minX = n.x - pad;
    if (n.x + pad > maxX) maxX = n.x + pad;
    if (n.y - pad < minY) minY = n.y - pad;
    if (n.y + pad > maxY) maxY = n.y + pad;
  });

  if (!Number.isFinite(minX)) { minX = -320; maxX = 320; minY = -300; maxY = 500; }

  const canvasW = Math.max(720, Math.round(maxX - minX));
  const canvasH = Math.max(540, Math.round(maxY - minY));
  const offsetX = -minX;
  const offsetY = -minY;

  const canvasEl = document.createElement('div');
  canvasEl.className = 'molecular-canvas';
  canvasEl.style.width = `${canvasW}px`;
  canvasEl.style.height = `${canvasH}px`;

  const svgNS = 'http://www.w3.org/2000/svg';
  const bondsSvg = document.createElementNS(svgNS, 'svg');
  bondsSvg.setAttribute('class', 'molecular-bonds-svg');
  bondsSvg.setAttribute('aria-hidden', 'true');
  bondsSvg.setAttribute('viewBox', `0 0 ${canvasW} ${canvasH}`);

  bonds.forEach((b) => {
    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', Math.round(b.source.x + offsetX));
    line.setAttribute('y1', Math.round(b.source.y + offsetY));
    line.setAttribute('x2', Math.round(b.target.x + offsetX));
    line.setAttribute('y2', Math.round(b.target.y + offsetY));
    line.setAttribute('class', `mol-bond-line ${b.isAchieved ? 'achieved-bond' : b.isActive ? 'active-bond' : ''}`);
    bondsSvg.appendChild(line);
  });
  canvasEl.appendChild(bondsSvg);

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);
  const avatarUrl = state.avatarPath ? await resolveProofDisplayUrl(state.avatarPath) : '';

  nodes.forEach((n) => {
    const cx = Math.round(n.x + offsetX);
    const cy = Math.round(n.y + offsetY);
    const diameter = n.r * 2;

    if (n.type === 'trunk') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mol-node trunk-node';
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-label', `${state.userName} – klik for at vælge avatarbillede`);
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="41" />
        </svg>
        <div class="circle-content" style="padding:8px;">
          <div class="trunk-avatar-wrap">
            ${avatarUrl
              ? `<img src="${esc(avatarUrl)}" alt="${esc(state.userName)}" class="trunk-avatar-img">`
              : `<i data-lucide="user-circle" aria-hidden="true" style="width:38px; height:38px; color:var(--accent-primary);"></i>`}
          </div>
          <span class="trunk-avatar-label">${esc(state.userName)}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (!isReadOnly && typeof onOpenAvatarUpload === 'function') onOpenAvatarUpload();
      });
      canvasEl.appendChild(btn);
      return;
    }

    if (n.type === 'domain') {
      const domDone = n.skills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const cleanTitle = n.domainName.replace(/^[^\w\sА-Яа-яÆØÅæøå]+\s*/, '');
      const domIcon = DOMAIN_ICONS[n.domainName] || 'circle-dot';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node domain-node ${n.isExpanded ? 'active-domain' : ''} ${domDone === n.skills.length ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-expanded', String(n.isExpanded));
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="${esc(domIcon)}" aria-hidden="true" style="width:20px; height:20px; color:var(--accent-primary);"></i>
          <div class="circle-text" style="font-size:0.78rem; font-weight:800;">${esc(cleanTitle)}</div>
          <div class="circle-level">${domDone} / ${n.skills.length}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (curExpandedDomains.has(n.domainName)) {
          curExpandedDomains.delete(n.domainName);
          n.skills.forEach((s) => curExpandedCats.delete(s.cat));
        } else {
          curExpandedDomains.add(n.domainName);
        }
        onRequestRender();
      });
      canvasEl.appendChild(btn);
      return;
    }

    if (n.type === 'category') {
      const catDone = n.skills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const badge = getLatestCategoryTitle(n.catName, langSkills, progressMap);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node category-node ${n.isExpanded ? 'active-cat' : ''} ${catDone === n.skills.length ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-expanded', String(n.isExpanded));
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <div class="circle-text" style="font-size:0.76rem; font-weight:800;">${esc(n.catName)}</div>
          <div class="circle-level">${catDone} / ${n.skills.length}</div>
          ${badge ? `<div class="cat-badge-label">🎖️ ${esc(badge)}</div>` : ''}
        </div>
      `;
      btn.addEventListener('click', () => {
        if (curExpandedCats.has(n.catName)) curExpandedCats.delete(n.catName);
        else curExpandedCats.add(n.catName);
        onRequestRender();
      });
      canvasEl.appendChild(btn);
      return;
    }

    if (n.type === 'skill') {
      const s = n.skill;
      const achieved = isSkillAchieved(progressMap, s.id);
      const pending = isSkillPending(progressMap, s.id);
      const inProg = isSkillInProgress(progressMap, s.id);

      let statusClass = '';
      if (achieved) statusClass = 'achieved';
      else if (pending) statusClass = 'pending';
      else if (inProg) statusClass = 'in-progress';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node skill-node ${statusClass} ${!s.isOfficial ? 'custom-skill' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <div class="circle-text">${esc(s.shortDesc)}</div>
          <div class="circle-level">${esc(t('level'))} ${s.level} • ${s.points ?? DEFAULT_POINTS} pt</div>
        </div>
      `;
      btn.addEventListener('click', (e) => onOpenSkill(s, e, isReadOnly, progressMap, activeProofs, 'desc'));
      canvasEl.appendChild(btn);

      // Små satellitbobler forskudt ca. 1/3 ind over yderkanten (radius forskydning = n.r - 10)
      const satOffset = n.r - 10;
      const satellites = [
        { tab: 'guide', icon: 'book-open', angleDeg: -145, hasContent: !!(s.guideText || s.guideUrl), title: t('tab_guide') },
        { tab: 'info', icon: 'info', angleDeg: -35, hasContent: !!s.infoText, title: t('tab_info') },
        { tab: 'proof', icon: 'camera', angleDeg: 145, hasContent: !!(activeProofs && activeProofs[s.id]), title: t('tab_proof') }
      ];

      satellites.forEach((sat) => {
        const rad = (sat.angleDeg * Math.PI) / 180;
        const sx = Math.round(cx + Math.cos(rad) * satOffset);
        const sy = Math.round(cy + Math.sin(rad) * satOffset);

        const satBtn = document.createElement('button');
        satBtn.type = 'button';
        satBtn.className = `skill-satellite-orbit ${sat.hasContent ? '' : 'is-empty'}`;
        satBtn.style.cssText = `left:${sx}px; top:${sy}px;`;
        satBtn.title = sat.title;
        satBtn.setAttribute('aria-label', `${s.shortDesc}: ${sat.title}`);
        satBtn.innerHTML = `<i data-lucide="${sat.icon}" aria-hidden="true" style="width:14px; height:14px; color:var(--accent-primary);"></i>`;
        satBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onOpenSkill(s, e, isReadOnly, progressMap, activeProofs, sat.tab);
        });
        canvasEl.appendChild(satBtn);
      });
    }
  });

  container.appendChild(canvasEl);
}
