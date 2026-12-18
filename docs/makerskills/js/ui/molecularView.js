import { DEFAULT_POINTS, DOMAIN_ICONS, DOMAIN_MAP, DOMAIN_ORDER, getBranchColorStyle } from '../config.js';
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

function stripLeadingEmoji(label) {
  return String(label || '').replace(/^[^\w\sÆØÅæøå]+\s*/, '');
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getNodeRadius(n) {
  return n.r || Math.max(n.rx || 50, n.ry || 50);
}

function resolveMolecularOverlap(nodes, bonds, iterations = 110) {
  const minNodeGap = 20;

  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const ra = getNodeRadius(a);
        const rb = getNodeRadius(b);
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const minDist = ra + rb + minNodeGap;

        if (dist < minDist) {
          if (dist < 0.1) {
            dx = i % 2 === 0 ? 1 : -1;
            dy = -0.5;
            dist = Math.hypot(dx, dy);
          }
          const overlap = minDist - dist;
          const nx = dx / dist;
          const ny = dy / dist;
          const aFixed = a.type === 'trunk';
          const bFixed = b.type === 'trunk';
          if (!aFixed && !bFixed) {
            a.x -= nx * overlap * 0.5;
            a.y -= ny * overlap * 0.5;
            b.x += nx * overlap * 0.5;
            b.y += ny * overlap * 0.5;
          } else if (!aFixed) {
            a.x -= nx * overlap;
            a.y -= ny * overlap;
          } else if (!bFixed) {
            b.x += nx * overlap;
            b.y += ny * overlap;
          }
        }
      }
    }

    for (const bond of bonds) {
      const A = bond.source;
      const B = bond.target;
      const abx = B.x - A.x;
      const aby = B.y - A.y;
      const abLenSq = abx * abx + aby * aby;
      if (abLenSq < 1) continue;

      for (const C of nodes) {
        if (C === A || C === B) continue;
        const tProj = ((C.x - A.x) * abx + (C.y - A.y) * aby) / abLenSq;
        if (tProj <= 0.06 || tProj >= 0.94) continue;

        let dx = C.x - (A.x + tProj * abx);
        let dy = C.y - (A.y + tProj * aby);
        let dist = Math.hypot(dx, dy);
        const minClear = getNodeRadius(C) + 18;

        if (dist < minClear) {
          if (dist < 0.1) {
            dx = -aby;
            dy = abx;
            dist = Math.hypot(dx, dy) || 1;
          }
          const push = (minClear - dist) * 0.72;
          const nx = dx / dist;
          const ny = dy / dist;
          if (C.type !== 'trunk') {
            C.x += nx * push;
            C.y += ny * push;
          }
          if (B.type !== 'trunk') {
            B.x -= nx * push * 0.28;
            B.y -= ny * push * 0.28;
          }
        }
      }
    }
  }
}

function buildAvoidanceBondPath(A, B, nodes, offsetX, offsetY, laneIdx) {
  const ax = A.x + offsetX;
  const ay = A.y + offsetY;
  const bx = B.x + offsetX;
  const by = B.y + offsetY;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;

  const rA = getNodeRadius(A);
  const rB = getNodeRadius(B);
  const p0 = { x: ax + ux * Math.min(rA, dist * 0.35), y: ay + uy * Math.min(rA, dist * 0.35) };
  const p1 = { x: bx - ux * Math.min(rB, dist * 0.35), y: by - uy * Math.min(rB, dist * 0.35) };
  const midX = (p0.x + p1.x) / 2;
  const midY = (p0.y + p1.y) / 2;

  const shift = (laneIdx % 3) * 14;
  const bends = [0, 38 + shift, -(38 + shift), 82 + shift, -(82 + shift), 135 + shift, -(135 + shift), 195 + shift, -(195 + shift)];
  let bestBend = 0;
  let bestHits = Infinity;

  for (const bend of bends) {
    const ctrlX = midX + px * bend;
    const ctrlY = midY + py * bend;
    let hits = 0;
    for (let s = 1; s < 18; s++) {
      const tVal = s / 18;
      const mt = 1 - tVal;
      const qx = mt * mt * p0.x + 2 * mt * tVal * ctrlX + tVal * tVal * p1.x;
      const qy = mt * mt * p0.y + 2 * mt * tVal * ctrlY + tVal * tVal * p1.y;
      for (const n of nodes) {
        if (n === A || n === B) continue;
        const nr = getNodeRadius(n);
        if (Math.hypot(qx - (n.x + offsetX), qy - (n.y + offsetY)) < nr + 10) {
          hits++;
          break;
        }
      }
    }
    if (hits < bestHits) {
      bestHits = hits;
      bestBend = bend;
      if (hits === 0) break;
    }
  }

  if (bestBend === 0) {
    return `M ${Math.round(p0.x)} ${Math.round(p0.y)} L ${Math.round(p1.x)} ${Math.round(p1.y)}`;
  }
  const cx = Math.round(midX + px * bestBend);
  const cy = Math.round(midY + py * bestBend);
  return `M ${Math.round(p0.x)} ${Math.round(p0.y)} Q ${cx} ${cy} ${Math.round(p1.x)} ${Math.round(p1.y)}`;
}

let molecularRenderToken = 0;

export async function renderMolecularIntoContainer(
  container,
  skillsList,
  progressMap,
  { isReadOnly = false, proofMap = null, onOpenSkill, onOpenAvatarUpload, onRequestRender }
) {
  const myToken = ++molecularRenderToken;
  const avatarUrl = !isReadOnly && state.avatarPath ? await resolveAvatarDisplayUrl(state.avatarPath) : '';
  if (myToken !== molecularRenderToken) return;

  container.innerHTML = '';
  const activeProofs = proofMap || state.userProofPaths;
  const activeDomains = [...new Set(skillsList.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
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

  const nodes = [];
  const bonds = [];

  const trunkNode = {
    id: 'TRUNK_AVATAR',
    type: 'trunk',
    x: 0,
    y: 0,
    rx: 86,
    ry: 54
  };
  nodes.push(trunkNode);

  const domCount = orderedDomains.length;
  const domArcStart = -148;
  const domArcEnd = -32;
  const domRadiusX = Math.max(210, domCount * 62);
  const domRadiusY = 148;

  const domainNodes = [];
  orderedDomains.forEach((domainName, idx) => {
    const domSkills = skillsList.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domSkills.length === 0) return;

    const frac = domCount === 1 ? 0.5 : idx / (domCount - 1);
    const angleDeg = domArcStart + frac * (domArcEnd - domArcStart);
    const rad = (angleDeg * Math.PI) / 180;

    const dNode = {
      id: `DOM_${domainName}`,
      type: 'domain',
      domainName,
      skills: domSkills,
      isExpanded: curExpandedDomains.has(domainName),
      x: Math.round(Math.cos(rad) * domRadiusX),
      y: Math.round(Math.sin(rad) * domRadiusY),
      r: 50,
      baseAngleRad: rad
    };
    nodes.push(dNode);
    domainNodes.push(dNode);
    bonds.push({ source: trunkNode, target: dNode, isActive: dNode.isExpanded });
  });

  const openDomainNodes = domainNodes.filter((d) => d.isExpanded);
  const skillRadius = 43;
  const skillColGap = 104;
  const skillRowGap = 102;
  const branchPadding = 54;

  const domainBranchPlans = openDomainNodes.map((dNode) => {
    const cats = sortCategoriesConsistently([...new Set(dNode.skills.map((s) => s.cat))]);
    const plans = cats.map((catName) => {
      const catSkills = dNode.skills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const isCatOpen = curExpandedCats.has(catName);
      const progState = isCatOpen ? computeBranchProgression(catName, catSkills, progressMap) : null;
      const visibleLevels = progState
        ? progState.levelsData.filter((l) => l.visibleSkills.length > 0)
        : [];
      const numStepCols = Math.max(1, visibleLevels.length);
      const footprintW = isCatOpen ? Math.max(120, numStepCols * skillColGap) : 112;
      return { catName, catSkills, isCatOpen, progState, visibleLevels, footprintW };
    });
    const totalW = plans.reduce((acc, p) => acc + p.footprintW, 0) + Math.max(0, plans.length - 1) * branchPadding;
    return { dNode, plans, totalW };
  });

  const allPlanWidth =
    domainBranchPlans.reduce((acc, dp) => acc + dp.totalW, 0) +
    Math.max(0, domainBranchPlans.length - 1) * 70;
  let cursorX = -allPlanWidth / 2;
  const categoryRowY = -275;
  const skillNodeById = {};

  domainBranchPlans.forEach(({ dNode, plans }) => {
    plans.forEach((plan, pIdx) => {
      const catCenterX = Math.round(cursorX + plan.footprintW / 2);
      const arcLift = Math.round(Math.sin(((pIdx + 0.5) / Math.max(1, plans.length)) * Math.PI) * 18);
      const catCenterY = categoryRowY - arcLift;

      const cNode = {
        id: `CAT_${plan.catName}`,
        type: 'category',
        catName: plan.catName,
        skills: plan.catSkills,
        isExpanded: plan.isCatOpen,
        x: catCenterX,
        y: catCenterY,
        r: 45
      };
      nodes.push(cNode);
      bonds.push({ source: dNode, target: cNode, isActive: plan.isCatOpen });

      if (plan.isCatOpen && plan.visibleLevels.length > 0) {
        const levelsCount = plan.visibleLevels.length;
        const firstColX = Math.round(catCenterX - ((levelsCount - 1) * skillColGap) / 2);
        const baseSkillY = catCenterY - 115;

        plan.visibleLevels.forEach((lvlObj, colIdx) => {
          const colX = firstColX + colIdx * skillColGap;
          let prevInCol = cNode;
          let rowIdx = 0;

          const batchKey = `mol_${plan.catName}_lvl_${lvlObj.level}`;
          const canCollapse = lvlObj.isThresholdMet && lvlObj.achievedSkills.length > 0;
          const isExpanded = !!state.manuallyExpandedBatches[batchKey];

          if (canCollapse) {
            const nodeY = baseSkillY - rowIdx * skillRowGap;
            const colNode = {
              id: `COLLAPSED_${plan.catName}_${lvlObj.level}`,
              type: 'collapsed_tier',
              catName: plan.catName,
              level: lvlObj.level,
              achievedCount: lvlObj.achievedSkills.length,
              totalCount: lvlObj.skills.length,
              batchKey,
              isExpanded,
              x: colX,
              y: nodeY,
              r: skillRadius
            };
            nodes.push(colNode);
            bonds.push({
              source: prevInCol,
              target: colNode,
              isActive: true,
              isAchieved: true
            });
            prevInCol = colNode;
            rowIdx++;
          }

          const achievedSet = new Set(lvlObj.achievedSkills.map((x) => x.id));
          const skillsToRender = canCollapse
            ? (isExpanded ? [...lvlObj.achievedSkills, ...lvlObj.remainingSkills] : lvlObj.remainingSkills)
            : lvlObj.visibleSkills;

          skillsToRender.forEach((s, sIdx) => {
            const nodeY = baseSkillY - rowIdx * skillRowGap;
            const isTierMember = canCollapse && isExpanded && achievedSet.has(s.id);
            const sNode = {
              id: `SKILL_${s.id}`,
              type: 'skill',
              skill: s,
              batchMemberKey: isTierMember ? batchKey : null,
              batchMemberIdx: isTierMember ? sIdx : 0,
              x: colX,
              y: nodeY,
              r: skillRadius
            };
            nodes.push(sNode);
            skillNodeById[s.id] = sNode;

            bonds.push({
              source: prevInCol,
              target: sNode,
              isActive: true,
              isAchieved: isSkillAchieved(progressMap, s.id)
            });
            prevInCol = sNode;
            rowIdx++;
          });
        });
      }

      cursorX += plan.footprintW + branchPadding;
    });
    cursorX += 24;
  });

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

  resolveMolecularOverlap(nodes, bonds, 110);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  nodes.forEach((n) => {
    const padX = (n.rx || n.r) + 60;
    const padY = (n.ry || n.r) + 60;
    if (n.x - padX < minX) minX = n.x - padX;
    if (n.x + padX > maxX) maxX = n.x + padX;
    if (n.y - padY < minY) minY = n.y - padY;
    if (n.y + padY > maxY) maxY = n.y + padY;
  });

  if (!Number.isFinite(minX)) {
    minX = -320; maxX = 320; minY = -300; maxY = 140;
  }

  const canvasW = Math.max(740, Math.round(maxX - minX));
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

  bonds.forEach((b, idx) => {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', buildAvoidanceBondPath(b.source, b.target, nodes, offsetX, offsetY, idx));
    path.setAttribute('class', `mol-bond-line ${b.isAchieved ? 'achieved-bond' : b.isActive ? 'active-bond' : ''}`);
    bondsSvg.appendChild(path);
  });
  canvasEl.appendChild(bondsSvg);

  const langSkills = state.allSkills.filter((s) => (s.lang || 'da') === state.lang);

  nodes.forEach((n) => {
    const cx = Math.round(n.x + offsetX);
    const cy = Math.round(n.y + offsetY);

    if (n.type === 'trunk') {
      const w = n.rx * 2;
      const h = n.ry * 2;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mol-node trunk-node';
      btn.style.cssText = `width:${w}px; height:${h}px; left:${cx}px; top:${cy}px; border-radius:999px;`;
      btn.setAttribute('aria-label', tf('hex_avatar_aria', { name: state.userName }));
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 160 100" aria-hidden="true">
          <ellipse class="circle-outer-ring" cx="80" cy="50" rx="76" ry="46" />
          <ellipse class="circle-inner-ring" cx="80" cy="50" rx="70" ry="40" />
        </svg>
        <div class="circle-content" style="flex-direction:row; gap:10px; padding:8px 16px;">
          <div class="trunk-avatar-wrap" style="width:54px; height:54px;">
            ${
              avatarUrl
                ? `<img src="${esc(avatarUrl)}" alt="${esc(state.userName)}" class="trunk-avatar-img">`
                : `<i data-lucide="user-circle" aria-hidden="true" style="width:34px; height:34px; color:var(--accent-primary);"></i>`
            }
          </div>
          <span class="trunk-avatar-label" style="font-size:0.86rem; max-width:84px;">${esc(state.userName)}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (!isReadOnly && typeof onOpenAvatarUpload === 'function') onOpenAvatarUpload();
      });
      canvasEl.appendChild(btn);

      if (!isReadOnly) {
        const allCatsInLang = sortCategoriesConsistently([...new Set(langSkills.filter((s) => s.isOfficial).map((s) => s.cat))]);
        const unlockedTitles = [];
        allCatsInLang.forEach((c) => {
          getUnlockedCategoryTitles(c, langSkills, progressMap).forEach((item) => {
            unlockedTitles.push({ cat: c, title: item.title });
          });
        });
        if (unlockedTitles.length > 0) {
          const badgesWrap = document.createElement('div');
          badgesWrap.className = 'mol-avatar-badges';
          badgesWrap.style.cssText = `left:${cx}px; top:${cy + n.ry + 10}px;`;
          badgesWrap.innerHTML = unlockedTitles
            .map((b) => `<span class="avatar-title-badge" title="${esc(b.cat)}">🎖️ ${esc(b.title)}</span>`)
            .join('');
          canvasEl.appendChild(badgesWrap);
        }
      }
      return;
    }

    const diameter = n.r * 2;

    if (n.type === 'domain') {
      const domDone = n.skills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const cleanTitle = stripLeadingEmoji(getDomainLabel(n.domainName));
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
          <i data-lucide="${esc(domIcon)}" aria-hidden="true" style="width:19px; height:19px; color:var(--accent-primary);"></i>
          <div class="circle-text" style="font-size:0.76rem; font-weight:800;">${esc(cleanTitle)}</div>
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
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px; ${getBranchColorStyle(n.catName, n.skills?.[0]?.branchId || null)}`;
      btn.setAttribute('aria-expanded', String(n.isExpanded));
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <div class="circle-text" style="font-size:0.75rem; font-weight:800;">${esc(n.catName)}</div>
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

    if (n.type === 'collapsed_tier') {
      const isJustCollapsed = state.justCollapsedBatch === n.batchKey;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node collapsed-tier-node achieved${isJustCollapsed ? ' mol-tier-pop' : ''}`;
      btn.dataset.batchKey = n.batchKey;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px; ${getBranchColorStyle(n.catName, n.skills?.[0]?.branchId || null)}`;
      btn.setAttribute('aria-expanded', String(n.isExpanded));
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <div class="circle-text" style="font-size:0.74rem; font-weight:800;">${esc(t('level'))} ${n.level}</div>
          <div class="circle-level">${n.achievedCount}/${n.totalCount}</div>
          <div class="circle-level" style="color:var(--active-achieved);">${n.isExpanded ? '▲' : '▼'}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (btn.dataset.animating === '1') return;
        if (n.isExpanded) {
          const members = Array.from(canvasEl.querySelectorAll(`[data-batch-member="${CSS.escape(n.batchKey)}"]`));
          if (members.length > 0 && !prefersReducedMotion()) {
            btn.dataset.animating = '1';
            members.forEach((el, idx) => {
              el.style.setProperty('--stagger-idx', String(members.length - 1 - idx));
              el.classList.remove('mol-tier-expanding');
              el.classList.add('mol-tier-collapsing');
            });
            setTimeout(() => {
              state.manuallyExpandedBatches[n.batchKey] = false;
              state.justCollapsedBatch = n.batchKey;
              onRequestRender();
            }, 220);
            return;
          }
          state.manuallyExpandedBatches[n.batchKey] = false;
          state.justCollapsedBatch = n.batchKey;
          onRequestRender();
        } else {
          state.manuallyExpandedBatches[n.batchKey] = true;
          state.justExpandedBatch = n.batchKey;
          onRequestRender();
        }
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

      const isJustExpanded = n.batchMemberKey && state.justExpandedBatch === n.batchMemberKey;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node skill-node ${statusClass} ${!s.isOfficial ? 'custom-skill' : ''}${isJustExpanded ? ' mol-tier-expanding' : ''}`;
      if (n.batchMemberKey) {
        btn.dataset.batchMember = n.batchMemberKey;
        btn.style.setProperty('--stagger-idx', String(n.batchMemberIdx || 0));
      }
      btn.style.cssText += `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px; ${getBranchColorStyle(s.cat, s.branchId || null)}`;
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        ${achieved ? `<span class="mol-achieved-check" aria-hidden="true">✓</span>` : ''}
        <div class="circle-content">
          <div class="circle-text">${esc(s.shortDesc)}</div>
          <div class="circle-level">${esc(t('level'))} ${s.level} • ${s.points ?? DEFAULT_POINTS} pt</div>
        </div>
      `;
      btn.addEventListener('click', (e) => onOpenSkill(s, e, isReadOnly, progressMap, activeProofs, 'desc'));
      canvasEl.appendChild(btn);
    }
  });

  container.appendChild(canvasEl);
  state.justExpandedBatch = null;
  state.justCollapsedBatch = null;
}

export function renderClassMolecularIntoContainer(
  container,
  skillsList,
  classStats,
  { className, expandedDomains, expandedCategories, onSelectSkill, onRequestRender }
) {
  container.innerHTML = '';
  const totalStudents = classStats.totalStudents || 0;
  const activeDomains = [...new Set(skillsList.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  activeDomains.forEach((d) => {
    if (!orderedDomains.includes(d)) orderedDomains.push(d);
  });

  if (orderedDomains.length === 1) expandedDomains.add(orderedDomains[0]);

  const topBar = document.createElement('div');
  topBar.className = 'organic-breadcrumb-bar';
  if (expandedDomains.size > 0 || expandedCategories.size > 0) {
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'btn btn-sm btn-secondary';
    collapseBtn.textContent = t('collapse_all_bubbles');
    collapseBtn.addEventListener('click', () => {
      expandedDomains.clear();
      expandedCategories.clear();
      onRequestRender();
    });
    topBar.appendChild(collapseBtn);
  } else {
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:0.86rem; color:var(--text-muted); font-style:italic;';
    hint.textContent = t('class_mol_hint');
    topBar.appendChild(hint);
  }
  container.appendChild(topBar);

  const nodes = [];
  const bonds = [];

  const trunkNode = { id: 'CLASS_TRUNK', type: 'trunk', x: 0, y: 0, rx: 92, ry: 50 };
  nodes.push(trunkNode);

  const domCount = orderedDomains.length;
  const domArcStart = -148;
  const domArcEnd = -32;
  const domRadiusX = Math.max(210, domCount * 62);
  const domRadiusY = 148;

  const domainNodes = [];
  orderedDomains.forEach((domainName, idx) => {
    const domSkills = skillsList.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    if (domSkills.length === 0) return;

    const frac = domCount === 1 ? 0.5 : idx / (domCount - 1);
    const angleDeg = domArcStart + frac * (domArcEnd - domArcStart);
    const rad = (angleDeg * Math.PI) / 180;

    const dNode = {
      id: `CDOM_${domainName}`,
      type: 'domain',
      domainName,
      skills: domSkills,
      isExpanded: expandedDomains.has(domainName),
      x: Math.round(Math.cos(rad) * domRadiusX),
      y: Math.round(Math.sin(rad) * domRadiusY),
      r: 50
    };
    nodes.push(dNode);
    domainNodes.push(dNode);
    bonds.push({ source: trunkNode, target: dNode, isActive: dNode.isExpanded });
  });

  const openDomainNodes = domainNodes.filter((d) => d.isExpanded);
  const skillRadius = 45;
  const skillColGap = 108;
  const skillRowGap = 104;
  const branchPadding = 54;

  const domainBranchPlans = openDomainNodes.map((dNode) => {
    const cats = sortCategoriesConsistently([...new Set(dNode.skills.map((s) => s.cat))]);
    const plans = cats.map((catName) => {
      const catSkills = dNode.skills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const isCatOpen = expandedCategories.has(catName);
      const uniqueLevels = [...new Set(catSkills.map((s) => parseInt(s.level, 10) || 1))].sort((a, b) => a - b);
      const numCols = Math.max(1, uniqueLevels.length);
      const footprintW = isCatOpen ? Math.max(124, numCols * skillColGap) : 112;
      return { catName, catSkills, isCatOpen, uniqueLevels, footprintW };
    });
    const totalW = plans.reduce((acc, p) => acc + p.footprintW, 0) + Math.max(0, plans.length - 1) * branchPadding;
    return { dNode, plans, totalW };
  });

  const allPlanWidth =
    domainBranchPlans.reduce((acc, dp) => acc + dp.totalW, 0) +
    Math.max(0, domainBranchPlans.length - 1) * 70;
  let cursorX = -allPlanWidth / 2;
  const categoryRowY = -275;

  domainBranchPlans.forEach(({ dNode, plans }) => {
    plans.forEach((plan, pIdx) => {
      const catCenterX = Math.round(cursorX + plan.footprintW / 2);
      const arcLift = Math.round(Math.sin(((pIdx + 0.5) / Math.max(1, plans.length)) * Math.PI) * 18);
      const catCenterY = categoryRowY - arcLift;

      const cNode = {
        id: `CCAT_${plan.catName}`,
        type: 'category',
        catName: plan.catName,
        skills: plan.catSkills,
        isExpanded: plan.isCatOpen,
        x: catCenterX,
        y: catCenterY,
        r: 46
      };
      nodes.push(cNode);
      bonds.push({ source: dNode, target: cNode, isActive: plan.isCatOpen });

      if (plan.isCatOpen) {
        const levelsCount = plan.uniqueLevels.length;
        const firstColX = Math.round(catCenterX - ((levelsCount - 1) * skillColGap) / 2);
        const baseSkillY = catCenterY - 118;

        plan.uniqueLevels.forEach((lvl, colIdx) => {
          const lvlSkills = plan.catSkills.filter((s) => (parseInt(s.level, 10) || 1) === lvl);
          const colX = firstColX + colIdx * skillColGap;
          let prevInCol = cNode;

          lvlSkills.forEach((s, rowIdx) => {
            const stat = classStats.bySkill[s.id];
            const achievedCount = stat?.achieved.length || 0;
            const sNode = {
              id: `CSKILL_${s.id}`,
              type: 'skill',
              skill: s,
              stat,
              x: colX,
              y: baseSkillY - rowIdx * skillRowGap,
              r: skillRadius
            };
            nodes.push(sNode);
            bonds.push({
              source: prevInCol,
              target: sNode,
              isActive: true,
              isAchieved: totalStudents > 0 && achievedCount === totalStudents
            });
            prevInCol = sNode;
          });
        });
      }

      cursorX += plan.footprintW + branchPadding;
    });
    cursorX += 24;
  });

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  nodes.forEach((n) => {
    const padX = (n.rx || n.r) + 60;
    const padY = (n.ry || n.r) + 60;
    if (n.x - padX < minX) minX = n.x - padX;
    if (n.x + padX > maxX) maxX = n.x + padX;
    if (n.y - padY < minY) minY = n.y - padY;
    if (n.y + padY > maxY) maxY = n.y + padY;
  });
  if (!Number.isFinite(minX)) {
    minX = -320; maxX = 320; minY = -300; maxY = 140;
  }

  const canvasW = Math.max(740, Math.round(maxX - minX));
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

  bonds.forEach((b, idx) => {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', buildAvoidanceBondPath(b.source, b.target, nodes, offsetX, offsetY, idx));
    path.setAttribute('class', `mol-bond-line ${b.isAchieved ? 'achieved-bond' : b.isActive ? 'active-bond' : ''}`);
    bondsSvg.appendChild(path);
  });
  canvasEl.appendChild(bondsSvg);

  nodes.forEach((n) => {
    const cx = Math.round(n.x + offsetX);
    const cy = Math.round(n.y + offsetY);

    if (n.type === 'trunk') {
      const w = n.rx * 2;
      const h = n.ry * 2;
      const el = document.createElement('div');
      el.className = 'mol-node trunk-node';
      el.style.cssText = `width:${w}px; height:${h}px; left:${cx}px; top:${cy}px; border-radius:999px; cursor:default;`;
      el.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 180 100" aria-hidden="true">
          <ellipse class="circle-outer-ring" cx="90" cy="50" rx="86" ry="46" />
          <ellipse class="circle-inner-ring" cx="90" cy="50" rx="80" ry="40" />
        </svg>
        <div class="circle-content">
          <div style="font-size:0.86rem; font-weight:800; color:var(--accent-primary);">👥 ${esc(className)}</div>
          <div class="circle-level">${totalStudents} ${esc(t('students_unit'))}</div>
        </div>
      `;
      canvasEl.appendChild(el);
      return;
    }

    const diameter = n.r * 2;

    if (n.type === 'domain') {
      const allDomDone =
        totalStudents > 0 &&
        n.skills.every((s) => (classStats.bySkill[s.id]?.achieved.length || 0) === totalStudents);
      const cleanTitle = stripLeadingEmoji(getDomainLabel(n.domainName));
      const domIcon = DOMAIN_ICONS[n.domainName] || 'circle-dot';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node domain-node ${n.isExpanded ? 'active-domain' : ''} ${allDomDone ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <i data-lucide="${esc(domIcon)}" aria-hidden="true" style="width:19px; height:19px; color:var(--accent-primary);"></i>
          <div class="circle-text" style="font-size:0.76rem; font-weight:800;">${esc(cleanTitle)}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (expandedDomains.has(n.domainName)) {
          expandedDomains.delete(n.domainName);
          n.skills.forEach((s) => expandedCategories.delete(s.cat));
        } else {
          expandedDomains.add(n.domainName);
        }
        onRequestRender();
      });
      canvasEl.appendChild(btn);
      return;
    }

    if (n.type === 'category') {
      const doneSkills = n.skills.filter(
        (s) => totalStudents > 0 && (classStats.bySkill[s.id]?.achieved.length || 0) === totalStudents
      ).length;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node category-node ${n.isExpanded ? 'active-cat' : ''} ${doneSkills === n.skills.length && n.skills.length > 0 ? 'achieved' : ''}`;
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px; ${getBranchColorStyle(n.catName, n.skills?.[0]?.branchId || null)}`;
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        <div class="circle-content">
          <div class="circle-text" style="font-size:0.75rem; font-weight:800;">${esc(n.catName)}</div>
          <div class="circle-level">${esc(t('all_label'))}: ${doneSkills}/${n.skills.length}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (expandedCategories.has(n.catName)) expandedCategories.delete(n.catName);
        else expandedCategories.add(n.catName);
        onRequestRender();
      });
      canvasEl.appendChild(btn);
      return;
    }

    if (n.type === 'skill') {
      const s = n.skill;
      const achievedCount = n.stat?.achieved.length || 0;
      const activeOthersCount = (n.stat?.pending.length || 0) + (n.stat?.inProgress.length || 0);
      const allDone = totalStudents > 0 && achievedCount === totalStudents;
      const someActive = !allDone && (achievedCount > 0 || activeOthersCount > 0);

      let stateClass = '';
      if (allDone) stateClass = 'class-all';
      else if (someActive) stateClass = 'class-partial';

      const isSelected = !!selectedSkillIds?.has(s.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mol-node skill-node ${stateClass}${selectionMode ? ' class-selectable' : ''}${isSelected ? ' class-skill-selected' : ''}`;
      if (selectionMode) btn.setAttribute('aria-pressed', String(isSelected));
      btn.style.cssText = `width:${diameter}px; height:${diameter}px; left:${cx}px; top:${cy}px;`;
      btn.setAttribute(
        'aria-label',
        tf('class_skill_aria', { title: s.shortDesc, done: achievedCount, total: totalStudents })
      );
      btn.innerHTML = `
        <svg class="circle-svg" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="circle-outer-ring" cx="50" cy="50" r="46" />
          <circle class="circle-inner-ring" cx="50" cy="50" r="40" />
        </svg>
        ${isSelected ? '<span class="class-select-check" aria-hidden="true">✓</span>' : ''}
        <div class="circle-content">
          <div class="circle-text">${esc(s.shortDesc)}</div>
          <div class="mol-class-counter">${achievedCount}/${totalStudents}</div>
        </div>
      `;
      btn.addEventListener('click', () => onSelectSkill(s));
      canvasEl.appendChild(btn);
    }
  });

  container.appendChild(canvasEl);
}
