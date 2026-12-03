import { DEFAULT_POINTS, DOMAIN_ICONS, DOMAIN_MAP, DOMAIN_ORDER } from '../config.js';
import { state } from '../state.js';
import { t } from '../i18n.js';
import { esc, sortCategoriesConsistently } from '../utils.js';
import {
  computeBranchProgression,
  getLatestCategoryTitle,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending
} from '../engine/progression.js';
import { computeBestExceptionCurve, resolveMolecularCollisions } from '../engine/physicsLayout.js';

function highlightRedConnections(canvasEl, skillId) {
  if (!canvasEl) return;
  const paths = canvasEl.querySelectorAll('.mol-exception-line');
  let anyMatch = false;
  paths.forEach((p) => {
    if (p.dataset.from === skillId || p.dataset.to === skillId) anyMatch = true;
  });
  if (!anyMatch) return;
  paths.forEach((p) => {
    const match = p.dataset.from === skillId || p.dataset.to === skillId;
    p.classList.toggle('highlighted', match);
    p.classList.toggle('dimmed', !match);
  });
}

function clearRedConnections(canvasEl) {
  if (!canvasEl) return;
  canvasEl.querySelectorAll('.mol-exception-line').forEach((p) => {
    p.classList.remove('highlighted', 'dimmed');
  });
}

export function renderMolecularIntoContainer(
  container,
  skillsList,
  progressMap,
  { isReadOnly = false, proofMap = null, onOpenSkill, onRequestRender }
) {
  container.innerHTML = '';
  const activeProofs = proofMap || state.userProofPaths;
  const activeDomains = [...new Set(skillsList.map((s) => DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  if (orderedDomains.length === 0 && activeDomains.length > 0) orderedDomains.push(...activeDomains);

  const curExpandedDomains = isReadOnly ? state.studentViewExpandedDomains : state.expandedDomains;
  const curExpandedCats = isReadOnly ? state.studentViewExpandedCategories : state.expandedCategories;

  if (orderedDomains.length === 1) curExpandedDomains.add(orderedDomains[0]);

  const topBar = document.createElement('div');
  topBar.className = 'organic-breadcrumb-bar';
  if (curExpandedDomains.size > 0) {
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

  const nodes = [];
  const bonds = [];
  const anyDomExpanded = curExpandedDomains.size > 0;
  const baseSpreadX = anyDomExpanded ? 460 : 280;
  const baseSpreadY = anyDomExpanded ? 390 : 230;

  const domainLayoutPresets = [
    { x: -baseSpreadX * 0.55, y: -baseSpreadY * 0.45, centerAngleDeg: -135, spanDeg: 145 },
    { x: baseSpreadX * 0.55, y: -baseSpreadY * 0.45, centerAngleDeg: -45, spanDeg: 155 },
    { x: -baseSpreadX * 0.55, y: baseSpreadY * 0.5, centerAngleDeg: 140, spanDeg: 130 },
    { x: baseSpreadX * 0.55, y: baseSpreadY * 0.5, centerAngleDeg: 40, spanDeg: 130 },
    { x: 0, y: -baseSpreadY * 0.95, centerAngleDeg: -90, spanDeg: 140 },
    { x: 0, y: baseSpreadY * 0.95, centerAngleDeg: 90, spanDeg: 140 },
    { x: -baseSpreadX * 1.05, y: 0, centerAngleDeg: 180, spanDeg: 140 },
    { x: baseSpreadX * 1.05, y: 0, centerAngleDeg: 0, spanDeg: 140 }
  ];

  orderedDomains.forEach((domainName, dIdx) => {
    const domainSkills = skillsList.filter((s) => (DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domainSkills.length === 0) return;

    const isDomExpanded = curExpandedDomains.has(domainName);
    const preset =
      orderedDomains.length === 1
        ? { x: 0, y: 160, centerAngleDeg: -90, spanDeg: 160 }
        : domainLayoutPresets[dIdx] || {
            x: ((dIdx % 2) - 0.5) * baseSpreadX,
            y: Math.floor(dIdx / 2) * baseSpreadY,
            centerAngleDeg: -90,
            spanDeg: 150
          };

    const centerAngleDeg = curExpandedDomains.size === 1 && isDomExpanded ? -90 : preset.centerAngleDeg;
    const spanDeg = curExpandedDomains.size === 1 && isDomExpanded ? 168 : preset.spanDeg;

    const domainNode = {
      id: `DOM_${domainName}`,
      type: isDomExpanded ? 'domain-root' : 'domain-overview',
      domainName,
      skills: domainSkills,
      x: preset.x,
      y: preset.y,
      r: 84,
      isHeavyDomain: true
    };
    nodes.push(domainNode);

    if (!isDomExpanded) return;

    const domainCategories = sortCategoriesConsistently([...new Set(domainSkills.map((s) => s.cat))]);
    const catCount = domainCategories.length;
    const startAngDeg = centerAngleDeg - spanDeg / 2;
    const stepAngDeg = catCount > 1 ? spanDeg / (catCount - 1) : 0;
    const sectorWidthRad = ((catCount > 1 ? stepAngDeg : 60) * Math.PI) / 180;

    domainCategories.forEach((catName, cIdx) => {
      const catSkills = domainSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const isCatExpanded = curExpandedCats.has(catName);
      const catRadius = isCatExpanded ? 63 : 50;
      const angleDeg = catCount === 1 ? centerAngleDeg : startAngDeg + cIdx * stepAngDeg;
      const angleRad = (angleDeg * Math.PI) / 180;
      const idealGap = isCatExpanded ? 46 : 26;
      const distFromDomain = domainNode.r + catRadius + idealGap;

      const catNode = {
        id: `CAT_${catName}`,
        type: 'category',
        catName,
        domainName,
        skills: catSkills,
        isExpanded: isCatExpanded,
        parentAnchor: domainNode,
        idealAngle: angleRad,
        idealGap,
        maxAngleDeviation: sectorWidthRad * 0.34,
        x: domainNode.x + Math.cos(angleRad) * distFromDomain,
        y: domainNode.y + Math.sin(angleRad) * distFromDomain,
        r: catRadius
      };
      nodes.push(catNode);
      bonds.push({ source: domainNode, target: catNode, idealGap, isActive: isCatExpanded });

      if (!isCatExpanded || catSkills.length === 0) return;

      const progState = computeBranchProgression(catName, catSkills, progressMap);
      catNode.nextLockedInfo = progState.nextLockedInfo;

      let parentAnchor = catNode;
      const placedBySkillId = {};

      progState.levelsData.forEach((lvlObj, lIdx) => {
        const visSkills = lvlObj.visibleSkills;
        if (visSkills.length === 0) return;

        const batchKey = `${catName}_lvl_${lvlObj.level}`;
        const isManuallyUnfolded = !!state.manuallyExpandedBatches[batchKey];

        if (lvlObj.isUnlocked && lvlObj.isAllAchieved && !isManuallyUnfolded) {
          const tierRadius = 56;
          const tierGap = 26;
          const stepDist = parentAnchor.r + tierRadius + tierGap;

          const collapsedNode = {
            id: `COLLAPSED_${catName}_L${lvlObj.level}`,
            type: 'collapsed-batch',
            catName,
            batchIndex: lIdx,
            batchKey,
            label: `${t('mastered_tier')} ${lvlObj.level}`,
            subLabel: `${lvlObj.earnedPts} pt`,
            parentAnchor,
            idealAngle: angleRad,
            idealGap: tierGap,
            maxAngleDeviation: sectorWidthRad * 0.28,
            x: parentAnchor.x + Math.cos(angleRad) * stepDist,
            y: parentAnchor.y + Math.sin(angleRad) * stepDist,
            r: tierRadius
          };
          nodes.push(collapsedNode);
          bonds.push({ source: parentAnchor, target: collapsedNode, idealGap: tierGap, isAchieved: true });
          parentAnchor = collapsedNode;
          return;
        }

        const count = visSkills.length;
        const maxSpreadRad = Math.min(count > 3 ? 0.78 : 0.62, sectorWidthRad * 0.85);
        const placedInThisTier = [];

        visSkills.forEach((s, kIdx) => {
          const isExcOnly =
            !lvlObj.isUnlocked &&
            s.isOfficial &&
            progState.exceptionUnlockedIds.has(s.id) &&
            !isSkillAchieved(progressMap, s.id);
          const leafRadius = 46;

          const sameBranchConn = isExcOnly
            ? state.skillConnections.find(
                (c) =>
                  c.to_skill_id === s.id &&
                  isSkillAchieved(progressMap, c.from_skill_id) &&
                  placedBySkillId[c.from_skill_id]
              )
            : null;

          let localAnchor = parentAnchor;
          let leafAngle = angleRad;
          let leafGap = 28;

          if (sameBranchConn) {
            localAnchor = placedBySkillId[sameBranchConn.from_skill_id];
            leafAngle = localAnchor.idealAngle !== undefined ? localAnchor.idealAngle : angleRad;
            leafGap = 32;
          } else {
            const tFrac = count === 1 ? 0 : -1 + (2 * kIdx) / (count - 1);
            leafAngle = angleRad + tFrac * maxSpreadRad;
            const stagger = count > 3 ? (kIdx % 2 === 1 ? 46 : 0) : count === 3 && kIdx === 1 ? 18 : 0;
            leafGap = 28 + stagger;
          }

          const leafDist = localAnchor.r + leafRadius + leafGap;
          const skillNode = {
            id: `SKILL_${s.id}`,
            type: 'skill',
            skill: s,
            isExceptionUnlocked: isExcOnly,
            parentAnchor: localAnchor,
            idealAngle: leafAngle,
            idealGap: leafGap,
            maxAngleDeviation: 0.16,
            x: localAnchor.x + Math.cos(leafAngle) * leafDist,
            y: localAnchor.y + Math.sin(leafAngle) * leafDist,
            r: leafRadius
          };
          nodes.push(skillNode);
          placedBySkillId[s.id] = skillNode;
          placedInThisTier.push(skillNode);

          if (!sameBranchConn) {
            bonds.push({
              source: localAnchor,
              target: skillNode,
              idealGap: leafGap,
              isActive: true,
              isAchieved: isSkillAchieved(progressMap, s.id)
            });
          }
        });

        if (placedInThisTier.length > 0 && lvlObj.isUnlocked) {
          parentAnchor = placedInThisTier[Math.floor(placedInThisTier.length / 2)];
        }
      });
    });
  });

  resolveMolecularCollisions(nodes, bonds, 165);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  nodes.forEach((n) => {
    const margin = n.r + 58;
    if (n.x - margin < minX) minX = n.x - margin;
    if (n.x + margin > maxX) maxX = n.x + margin;
    if (n.y - margin < minY) minY = n.y - margin;
    if (n.y + margin > maxY) maxY = n.y + margin;
  });

  if (!Number.isFinite(minX)) {
    minX = -300; maxX = 300; minY = -250; maxY = 250;
  }

  const canvasW = Math.max(680, Math.round(maxX - minX));
  const canvasH = Math.max(520, Math.round(maxY - minY));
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

  const markerId = `molRedArrow_${container.id || 'main'}`;
  const defs = document.createElementNS(svgNS, 'defs');
  defs.innerHTML = `<marker id="${markerId}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" /></marker>`;
  bondsSvg.appendChild(defs);

  bonds.forEach((b) => {
    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', Math.round(b.source.x + offsetX));
    line.setAttribute('y1', Math.round(b.source.y + offsetY));
    line.setAttribute('x2', Math.round(b.target.x + offsetX));
    line.setAttribute('y2', Math.round(b.target.y + offsetY));
    line.setAttribute('class', `mol-bond-line ${b.isAchieved ? 'achieved-bond' : b.isActive ? 'active-bond' : ''}`);
    bondsSvg.appendChild(line);
  });

  const visibleSkillNodeMap = {};
  nodes.forEach((n) => {
    if (n.type === 'skill' && n.skill) visibleSkillNodeMap[n.skill.id] = n;
  });

  const activeConns = state.skillConnections.filter(
    (c) => visibleSkillNodeMap[c.from_skill_id] && visibleSkillNodeMap[c.to_skill_id]
  );
  activeConns.forEach((conn, idx) => {
    const A = visibleSkillNodeMap[conn.from_skill_id];
    const B = visibleSkillNodeMap[conn.to_skill_id];
    const d = computeBestExceptionCurve(A, B, nodes, offsetX, offsetY, idx);
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', `mol-exception-line ${isSkillAchieved(progressMap, conn.from_skill_id) ? 'achieved-exc' : 'pending-exc'}`);
    path.setAttribute('marker-end', `url(#${markerId})`);
    path.dataset.from = conn.from_skill_id;
    path.dataset.to = conn.to_skill_id;
    bondsSvg.appendChild(path);
  });

  canvasEl.appendChild(bondsSvg);

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);

  nodes.forEach((n) => {
    const cx = Math.round(n.x + offsetX);
    const cy = Math.round(n.y + offsetY);
    const diameter = n.r * 2;

    if (n.type === 'domain-overview' || n.type === 'domain-root') {
      const domDone = n.skills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const isAllDone = domDone === n.skills.length && n.skills.length > 0;
      const cleanTitle = n.domainName.replace(/^[^\w\sА-Яа-яÆØÅæøå]+\s*/, '');
      const domIcon = DOMAIN_ICONS[n.domainName] || 'circle-dot';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node domain-node ${n.type === 'domain-root' ? 'active-domain' : ''} ${isAllDone ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-expanded', String(n.type === 'domain-root'));
      btn.setAttribute('aria-label', `${cleanTitle}: ${domDone} af ${n.skills.length}`);

      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="${esc(domIcon)}" aria-hidden="true" style="width:28px; height:28px; color:var(--accent-primary); margin-bottom:2px;"></i>
          <div style="font-size:0.9rem; font-weight:800; color:var(--text-main); line-height:1.15;">${esc(cleanTitle)}</div>
          <div style="font-size:0.74rem; color:var(--text-muted); font-weight:700; margin-top:2px;">${domDone} / ${n.skills.length}</div>
        </div>
      `;

      btn.addEventListener('click', () => {
        if (curExpandedDomains.has(n.domainName)) curExpandedDomains.delete(n.domainName);
        else curExpandedDomains.add(n.domainName);
        onRequestRender();
      });

      canvasEl.appendChild(btn);

      if (n.type === 'domain-overview') {
        const domCats = sortCategoriesConsistently([...new Set(n.skills.map((s) => s.cat))]);
        domCats.forEach((catName, kIdx) => {
          const ang = -140 + kIdx * (165 / Math.max(1, domCats.length - 1));
          const rad = (ang * Math.PI) / 180;
          const kx = Math.round(cx + Math.cos(rad) * (n.r + 10));
          const ky = Math.round(cy + Math.sin(rad) * (n.r + 10));
          const cSkills = n.skills.filter((s) => s.cat === catName);
          const cDone = cSkills.every((s) => isSkillAchieved(progressMap, s.id));

          const knob = document.createElement('button');
          knob.type = 'button';
          knob.className = `mol-bud-orbit ${cDone ? 'done' : ''}`;
          knob.style.cssText = `width:34px; height:34px; left:${kx}px; top:${ky}px;`;
          knob.title = catName;
          knob.setAttribute('aria-label', `Åbn gren ${catName}`);
          knob.innerHTML = `<i data-lucide="${esc(cSkills[0]?.svg || 'folder')}" aria-hidden="true" style="width:15px; height:15px; color:var(--accent-primary);"></i>`;
          knob.addEventListener('click', (e) => {
            e.stopPropagation();
            curExpandedDomains.add(n.domainName);
            curExpandedCats.add(catName);
            onRequestRender();
          });
          canvasEl.appendChild(knob);
        });
      }
    } else if (n.type === 'category') {
      const catDone = n.skills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const isCatAllDone = catDone === n.skills.length && n.skills.length > 0;
      const activeBadge = getLatestCategoryTitle(n.catName, langSkills, progressMap);
      const catIcon = n.skills[0]?.svg || 'folder';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node category-node ${n.isExpanded ? 'active-cat' : ''} ${isCatAllDone ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-expanded', String(n.isExpanded));
      btn.setAttribute('aria-label', `${n.catName}: ${catDone} af ${n.skills.length}`);

      const metaLine = n.nextLockedInfo
        ? `T${n.nextLockedInfo.level}: ${n.nextLockedInfo.earned}/${n.nextLockedInfo.required} pt`
        : `${catDone} / ${n.skills.length}`;

      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="${esc(catIcon)}" aria-hidden="true" style="width:${n.isExpanded ? 24 : 20}px; height:${n.isExpanded ? 24 : 20}px; color:var(--accent-primary);"></i>
          <div class="circle-text" style="font-size:${n.isExpanded ? '0.8rem' : '0.72rem'}; font-weight:800;">${esc(n.catName)}</div>
          <div class="circle-level">${esc(metaLine)}</div>
          ${activeBadge ? `<div class="cat-badge-label">🎖️ ${esc(activeBadge)}</div>` : ''}
        </div>
      `;

      btn.addEventListener('click', () => {
        if (curExpandedCats.has(n.catName)) curExpandedCats.delete(n.catName);
        else curExpandedCats.add(n.catName);
        onRequestRender();
      });
      canvasEl.appendChild(btn);
    } else if (n.type === 'collapsed-batch') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mol-node collapsed-tier-node';
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-label', `${n.label} — klik for at folde ud`);
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="check-circle-2" class="circle-icon" aria-hidden="true" style="width:20px; height:20px;"></i>
          <div class="circle-text" style="font-weight:800; color:var(--active-achieved);">${esc(n.label)}</div>
          <div class="circle-level">${esc(n.subLabel)}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        state.manuallyExpandedBatches[n.batchKey] = !state.manuallyExpandedBatches[n.batchKey];
        onRequestRender();
      });
      canvasEl.appendChild(btn);
    } else if (n.type === 'skill') {
      const s = n.skill;
      const achieved = isSkillAchieved(progressMap, s.id);
      const pending = isSkillPending(progressMap, s.id);
      const inProg = isSkillInProgress(progressMap, s.id);
      const hasPhoto = !!(activeProofs && activeProofs[s.id]);
      const hiddenCrossOut = state.skillConnections.filter(
        (c) => c.from_skill_id === s.id && !visibleSkillNodeMap[c.to_skill_id]
      );

      let statusClass = '';
      if (achieved) statusClass = 'achieved';
      else if (pending) statusClass = 'pending';
      else if (inProg) statusClass = 'in-progress';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node skill-node ${statusClass} ${n.isExceptionUnlocked ? 'exception-unlocked' : ''} ${!s.isOfficial ? 'custom-skill' : ''}`;
      btn.dataset.skillId = s.id;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute('aria-label', `${s.shortDesc}, ${s.cat} ${t('level')} ${s.level}, ${statusClass || 'ikke startet'}`);

      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="${esc(pending ? 'hourglass' : s.svg)}" class="circle-icon" aria-hidden="true"></i>
          <div class="circle-text">${esc(s.shortDesc)}</div>
          <div class="circle-level">T${s.level} • ${s.points ?? DEFAULT_POINTS}p</div>
        </div>
        ${hiddenCrossOut.length > 0 ? `<span class="cross-branch-badge" aria-hidden="true">↗${hiddenCrossOut.length}</span>` : ''}
        ${!s.isOfficial ? `<span class="custom-mini-badge" title="${esc(t('custom_badge'))}">★</span>` : ''}
        ${hasPhoto ? `<span class="proof-mini-badge" aria-hidden="true">📷</span>` : ''}
      `;

      btn.addEventListener('click', (e) => onOpenSkill(s, e, isReadOnly, progressMap, activeProofs));
      btn.addEventListener('mouseenter', () => highlightRedConnections(canvasEl, s.id));
      btn.addEventListener('mouseleave', () => clearRedConnections(canvasEl));
      btn.addEventListener('focus', () => highlightRedConnections(canvasEl, s.id));
      btn.addEventListener('blur', () => clearRedConnections(canvasEl));
      canvasEl.appendChild(btn);
    }
  });

  container.appendChild(canvasEl);
}