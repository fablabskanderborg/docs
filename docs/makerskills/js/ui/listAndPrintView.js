import { DEFAULT_POINTS, DOMAIN_MAP, DOMAIN_ORDER } from '../config.js';
import { state } from '../state.js';
import { getDateLocale, getDomainLabel, t } from '../i18n.js';
import { esc, sortCategoriesConsistently } from '../utils.js';
import {
  computeBranchProgression,
  isSkillAchieved,
  isSkillInProgress,
  isSkillPending
} from '../engine/progression.js';

export function renderAccessibleListView(container, skillsList, progressMap, { onOpenSkill }) {
  container.innerHTML = '';
  const activeDomains = [...new Set(skillsList.map((s) => s.domain || DOMAIN_MAP[s.cat] || '💻 Software'))];
  const orderedDomains = DOMAIN_ORDER.filter((d) => activeDomains.includes(d));
  if (orderedDomains.length === 0) orderedDomains.push(...activeDomains);

  orderedDomains.forEach((domainName) => {
    const domSkills = skillsList.filter((s) => (s.domain || DOMAIN_MAP[s.cat] || '💻 Software') === domainName);
    const domDone = domSkills.filter((s) => isSkillAchieved(progressMap, s.id)).length;

    const section = document.createElement('section');
    section.className = 'list-domain-section';

    const heading = document.createElement('h2');
    heading.className = 'list-domain-heading';
    heading.innerHTML = `<span>${esc(getDomainLabel(domainName))}</span><span>${domDone} / ${domSkills.length}</span>`;
    section.appendChild(heading);

    const cats = sortCategoriesConsistently([...new Set(domSkills.map((s) => s.cat))]);
    cats.forEach((catName) => {
      const catSkills = domSkills.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const catDone = catSkills.filter((s) => isSkillAchieved(progressMap, s.id)).length;
      const prog = computeBranchProgression(catName, catSkills, progressMap);

      const details = document.createElement('details');
      details.className = 'list-branch-details';
      details.open = state.expandedCategories.has(catName);
      details.addEventListener('toggle', () => {
        if (details.open) state.expandedCategories.add(catName);
        else state.expandedCategories.delete(catName);
      });

      const summary = document.createElement('summary');
      summary.className = 'list-branch-summary';
      summary.innerHTML = `<span>${esc(catName)}</span><span>${catDone} / ${catSkills.length}</span>`;
      details.appendChild(summary);

      prog.levelsData.forEach((lvlObj) => {
        const group = document.createElement('div');
        group.className = 'list-level-group';
        group.innerHTML = `<h3 class="list-level-title">${esc(t('level'))} ${lvlObj.level} (${lvlObj.earnedPts}/${lvlObj.totalPts} pt)${lvlObj.isUnlocked ? '' : ' 🔒'}</h3>`;

        const ul = document.createElement('ul');
        ul.className = 'list-skill-grid';

        lvlObj.skills.forEach((s) => {
          const achieved = isSkillAchieved(progressMap, s.id);
          const pending = isSkillPending(progressMap, s.id);
          const inProg = isSkillInProgress(progressMap, s.id);
          const visible = lvlObj.visibleSkills.includes(s);

          let statusClass = '';
          let statusLabel = '○';
          if (achieved) { statusClass = 'achieved'; statusLabel = `✓ ${t('state_achieved')}`; }
          else if (pending) { statusClass = 'pending'; statusLabel = `⏳ ${t('state_pending')}`; }
          else if (inProg) { statusClass = 'in-progress'; statusLabel = `◐ ${t('state_in_progress')}`; }
          else if (!visible) { statusClass = 'locked'; statusLabel = '🔒'; }

          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `list-skill-btn ${statusClass}`;
          btn.innerHTML = `
            <strong>${esc(s.shortDesc)}${!s.isOfficial ? ' ★' : ''}</strong>
            <span style="font-size:0.82rem; color:var(--text-muted);">${esc(s.fullDesc)}</span>
            <span class="list-skill-meta"><span>${s.points ?? DEFAULT_POINTS} pt</span><span>${esc(statusLabel)}</span></span>
          `;
          btn.addEventListener('click', (e) => onOpenSkill(s, e, false, progressMap, state.userProofPaths));
          li.appendChild(btn);
          ul.appendChild(li);
        });

        group.appendChild(ul);
        details.appendChild(group);
      });

      section.appendChild(details);
    });

    container.appendChild(section);
  });
}

export function renderPrintSheet(container, skillsList, progressMap) {
  const dateStr = new Date().toLocaleDateString(getDateLocale());
  const cats = sortCategoriesConsistently([...new Set(skillsList.map((s) => s.cat))]);

  const branchesHtml = cats
    .map((catName) => {
      const catSkills = skillsList.filter((s) => s.cat === catName).sort((a, b) => a.level - b.level);
      const rows = catSkills
        .map((s) => {
          const done = isSkillAchieved(progressMap, s.id);
          return `
            <tr>
              <td style="width:28px;"><span class="print-checkbox">${done ? '✓' : '&nbsp;'}</span></td>
              <td style="width:45px;">${esc(t('lvl_prefix'))}${s.level}</td>
              <td style="width:28%;"><strong>${esc(s.shortDesc)}</strong>${!s.isOfficial ? ' ★' : ''}</td>
              <td>${esc(s.fullDesc)}</td>
              <td style="width:45px; text-align:right;">${s.points ?? DEFAULT_POINTS}p</td>
            </tr>
          `;
        })
        .join('');

      return `
        <article class="print-branch">
          <h2><span>${esc(catName)}</span><span>${catSkills.length} ${esc(t('student_goal'))}</span></h2>
          <table class="print-skill-table">
            <thead>
              <tr><th>✓</th><th>${esc(t('level'))}</th><th>${esc(t('print_col_challenge'))}</th><th>${esc(t('print_col_desc'))}</th><th style="text-align:right;">${esc(t('print_col_pts'))}</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </article>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="print-header">
      <div>
        <h1>${esc(t('app_title'))}</h1>
        <div>${esc(t('print_subtitle'))}</div>
      </div>
      <div class="print-meta">
        <div><strong>${esc(t('lbl_name'))}</strong> ${esc(state.userName)}</div>
        <div><strong>${esc(t('lbl_class'))}</strong> ${esc(state.userClassLabel)}</div>
        <div>${esc(dateStr)}</div>
      </div>
    </div>
    ${branchesHtml}
  `;
}
