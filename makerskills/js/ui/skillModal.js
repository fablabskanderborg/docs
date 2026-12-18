import { DEFAULT_POINTS, DOMAIN_MAP, getLanguageMeta } from '../config.js';
import { state, roles } from '../state.js';
import { getDateLocale, t, tf } from '../i18n.js';
import {
  compressImageToBlob,
  esc,
  extractUrlFromInput,
  fireSideConfetti,
  formatDurationCompact,
  formatSecondsToTime,
  parseYouTubeMedia,
  refreshIcons
} from '../utils.js';
import {
  deleteProofImage,
  deleteSkill,
  fetchEligibleMentors,
  fetchExistingMentorForSkill,
  fetchMyBonusBreakdown,
  fetchUserFeedbackForSkill,
  logSkillGuideUsage,
  resolveProofDisplayUrl,
  saveSkillFeedback,
  saveSkillMentorship,
  saveUserSkillState,
  supabaseClient,
  teacherSetStudentSkill,
  uploadProofImage
} from '../api.js';
import {
  calculateGlobalTitle,
  doesCurrentContextRequireValidation,
  findNextRelevantSkill,
  getActiveLocation,
  getMachineById,
  getMachineRankInBranch,
  getUnlockedCategoryTitles,
  getVisibleGuidesForSkill,
  isSkillAchieved,
  isSkillInProgress,
  isSkillLockedByTeacherValidation,
  isSkillPending,
  resolveWorkshopSkills
} from '../engine/progression.js';

function parseProofPaths(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) return arr.filter(Boolean);
    } catch {
      return [str];
    }
  }
  return [str];
}

function serializeProofPaths(paths) {
  const clean = (paths || []).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  return JSON.stringify(clean);
}

let callbacks = {};
let feedbackDraft = {};
let activeGuideViewerState = {
  skill: null,
  guides: [],
  activeIdx: 0,
  lightBg: true
};

function formatMachineLabel(machine, skill) {
  if (!machine) return '';
  const loc = getActiveLocation();
  const rank = skill ? getMachineRankInBranch(loc, skill.cat, skill.branchId || null, machine.id) : null;
  return rank ? `(${rank}) ${machine.name}` : machine.name;
}

function getGuideTypeLabel(type) {
  const map = {
    url: t('guide_type_url'),
    video: t('guide_type_video'),
    image_raster: t('guide_type_image_raster'),
    image_vector: t('guide_type_image_vector'),
    text: t('guide_type_text')
  };
  return map[type] || t('guide_type_url');
}

const GUIDE_MIN_ENGAGEMENT_SEC = 10;

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      resolve(window.YT);
    };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => resolve(null);
      document.head.appendChild(tag);
    }
    setTimeout(() => resolve(window.YT?.Player ? window.YT : null), 4500);
  });
  return ytApiPromise;
}

const GUIDE_FLUSH_STEP_SEC = 15;
const GUIDE_EXTERNAL_MAX_SESSION_SEC = 900; // Maks 15 min pr. eksternt link-besøg

let guideEngagement = {
  token: 0,
  intervalId: null,
  ytPlayer: null,
  cleanupFns: [],
  elapsedMs: 0,
  flushedSec: 0,
  requiredSec: GUIDE_MIN_ENGAGEMENT_SEC,
  mode: 'dwell',
  isActivePlaying: false,
  externalOpenedAt: null,
  loggedThisSession: false,
  skill: null,
  guide: null
};

function flushGuideDurationDelta(incrementView = false, expectedToken = null) {
  if (expectedToken !== null && expectedToken !== guideEngagement.token) return Promise.resolve();
  const { skill, guide } = guideEngagement;
  if (!skill || !guide || state.activeSkillReadOnly) return Promise.resolve();

  const totalSessionSec = Math.floor(guideEngagement.elapsedMs / 1000);
  const deltaSec = Math.max(0, totalSessionSec - guideEngagement.flushedSec);
  if (!incrementView && deltaSec <= 0) return Promise.resolve();

  guideEngagement.flushedSec += deltaSec;
  const loc = getActiveLocation();
  return logSkillGuideUsage({
    skillId: skill.id,
    guideId: guide.id,
    locationId: loc?.id || null,
    machineId: guide.machineId || skill.machineId || null,
    secondsDelta: deltaSec,
    incrementView
  }).catch(() => {});
}

function stopGuideEngagementTracker() {
  // Gem evt. resterende ugemt aktiv tid hvis brugeren allerede har krydset 10s-grænsen
  if (guideEngagement.loggedThisSession) {
    flushGuideDurationDelta(false, guideEngagement.token);
  }
  guideEngagement.token++;
  if (guideEngagement.intervalId) {
    clearInterval(guideEngagement.intervalId);
    guideEngagement.intervalId = null;
  }
  if (guideEngagement.ytPlayer) {
    try { guideEngagement.ytPlayer.destroy(); } catch {}
    guideEngagement.ytPlayer = null;
  }
  guideEngagement.cleanupFns.forEach((fn) => {
    try { fn(); } catch {}
  });
  guideEngagement.cleanupFns = [];
  guideEngagement.isActivePlaying = false;
  guideEngagement.externalOpenedAt = null;
  guideEngagement.loggedThisSession = false;
  guideEngagement.elapsedMs = 0;
  guideEngagement.flushedSec = 0;
}

function getLiveTotalSecondsForGuide(guideId) {
  const usage = state.userGuideUsage[guideId];
  const baseSec = usage?.totalSeconds || 0;
  if (guideEngagement.guide?.id === guideId && guideEngagement.loggedThisSession) {
    const pendingSec = Math.max(0, Math.floor(guideEngagement.elapsedMs / 1000) - guideEngagement.flushedSec);
    return baseSec + pendingSec;
  }
  return baseSec;
}

function updateGuideUsageStatusPill() {
  const pill = document.getElementById('guideUsageStatusPill');
  if (!pill) return;
  const g = guideEngagement.guide || activeGuideViewerState.guides?.[activeGuideViewerState.activeIdx];
  if (!g) {
    pill.style.display = 'none';
    return;
  }

  const usage = state.userGuideUsage[g.id];
  if (usage && (guideEngagement.loggedThisSession || !state.activeSkillReadOnly)) {
    const liveSec = getLiveTotalSecondsForGuide(g.id);
    const timePart = liveSec > 0 ? ` • ${formatDurationCompact(liveSec)}` : '';
    pill.className = 'guide-meta-pill used';
    pill.textContent = `${t('guide_viewer_logged')} (${usage.viewCount}×${timePart})`;
    pill.style.display = 'inline-flex';
    return;
  }

  if (state.activeSkillReadOnly) {
    pill.style.display = 'none';
    return;
  }

  const req = guideEngagement.requiredSec || GUIDE_MIN_ENGAGEMENT_SEC;
  const remaining = Math.max(1, Math.ceil((req * 1000 - guideEngagement.elapsedMs) / 1000));

  if ((guideEngagement.mode === 'youtube' || guideEngagement.mode === 'html5_video') && !guideEngagement.isActivePlaying && guideEngagement.elapsedMs === 0) {
    pill.className = 'guide-meta-pill pending-use';
    pill.textContent = tf('guide_viewer_play_to_log', { sec: req });
    pill.style.display = 'inline-flex';
    return;
  }

  if (guideEngagement.mode === 'external_url' && !guideEngagement.externalOpenedAt) {
    pill.className = 'guide-meta-pill pending-use';
    pill.textContent = tf('guide_viewer_open_link_to_log', { sec: req });
    pill.style.display = 'inline-flex';
    return;
  }

  pill.className = 'guide-meta-pill counting';
  pill.textContent = tf('guide_viewer_countdown', { sec: remaining });
  pill.style.display = 'inline-flex';
}

async function completeGuideEngagement(token) {
  if (token !== guideEngagement.token || guideEngagement.loggedThisSession) return;
  guideEngagement.loggedThisSession = true;

  await flushGuideDurationDelta(true, token);

  if (token !== guideEngagement.token) return;
  updateGuideUsageStatusPill();
  renderGuideViewerNav();
}

function buildVideoEmbedInfo(rawUrl) {
  const cleanUrl = extractUrlFromInput(rawUrl);
  if (!cleanUrl) return null;

  const yt = parseYouTubeMedia(cleanUrl);
  if (yt) {
    const clipLen = yt.start !== null && yt.end !== null && yt.end > yt.start ? yt.end - yt.start : null;
    const clipRangeLabel =
      yt.start !== null && yt.end !== null
        ? `${formatSecondsToTime(yt.start)} – ${formatSecondsToTime(yt.end)}`
        : yt.start !== null && yt.start > 0
          ? `${formatSecondsToTime(yt.start)} →`
          : yt.end !== null
            ? `0:00 – ${formatSecondsToTime(yt.end)}`
            : '';

    return {
      kind: 'youtube',
      yt,
      clipLen,
      clipRangeLabel,
      externalUrl: yt.watchUrl,
      html: `<div class="guide-video-frame"><iframe id="guideYouTubeIframe" src="${esc(yt.embedUrl)}" title="${esc(t('video_guide_title'))}" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`
    };
  }

  if (cleanUrl.includes('vimeo.com')) {
    const match = cleanUrl.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (match?.[1]) {
      const embedSrc = `https://player.vimeo.com/video/${match[1]}`;
      return {
        kind: 'iframe',
        clipLen: null,
        clipRangeLabel: '',
        externalUrl: cleanUrl,
        html: `<div class="guide-video-frame"><iframe src="${esc(embedSrc)}" title="${esc(t('video_guide_title'))}" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>`
      };
    }
  }

  if (/^https?:\/\//i.test(cleanUrl) && /\.(mp4|webm|ogg)(\?.*)?$/i.test(cleanUrl)) {
    return {
      kind: 'html5_video',
      clipLen: null,
      clipRangeLabel: '',
      externalUrl: cleanUrl,
      html: `<div class="guide-video-frame"><video id="guideHtml5Video" controls playsinline src="${esc(cleanUrl)}" style="width:100%; height:100%; background:#000;"></video></div>`
    };
  }

  if (/^https?:\/\//i.test(cleanUrl)) {
    return {
      kind: 'iframe',
      clipLen: null,
      clipRangeLabel: '',
      externalUrl: cleanUrl,
      html: `<div class="guide-video-frame"><iframe src="${esc(cleanUrl)}" title="${esc(t('video_guide_title'))}" frameborder="0" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`
    };
  }

  return null;
}

function startGuideEngagementTracker(skill, guide, embedInfo) {
  stopGuideEngagementTracker();
  const token = guideEngagement.token;

  let mode = 'dwell';
  let requiredSec = GUIDE_MIN_ENGAGEMENT_SEC;

  if (embedInfo?.kind === 'youtube') {
    mode = 'youtube';
    if (embedInfo.clipLen && embedInfo.clipLen > 0) {
      requiredSec = Math.max(3, Math.min(GUIDE_MIN_ENGAGEMENT_SEC, Math.floor(embedInfo.clipLen)));
    }
  } else if (embedInfo?.kind === 'html5_video') {
    mode = 'html5_video';
  } else if (guide.guideType === 'url' && !embedInfo) {
    mode = 'external_url';
  } else {
    mode = 'dwell';
  }

  guideEngagement.skill = skill;
  guideEngagement.guide = guide;
  guideEngagement.mode = mode;
  guideEngagement.requiredSec = requiredSec;
  guideEngagement.elapsedMs = 0;
  guideEngagement.flushedSec = 0;
  guideEngagement.isActivePlaying = false;
  guideEngagement.externalOpenedAt = null;
  guideEngagement.loggedThisSession = false;

  updateGuideUsageStatusPill();
  if (state.activeSkillReadOnly) return;

  const onPageHide = () => {
    if (token === guideEngagement.token && guideEngagement.loggedThisSession) {
      flushGuideDurationDelta(false, token);
    }
  };
  window.addEventListener('pagehide', onPageHide);
  guideEngagement.cleanupFns.push(() => window.removeEventListener('pagehide', onPageHide));

  const tickStepMs = 250;
  const runTick = () => {
    if (token !== guideEngagement.token) return;
    const modal = document.getElementById('guideViewerModal');
    if (!modal || modal.style.display !== 'flex') {
      stopGuideEngagementTracker();
      return;
    }

    if (mode === 'external_url') {
      if (guideEngagement.externalOpenedAt) {
        const rawElapsed = Date.now() - guideEngagement.externalOpenedAt;
        guideEngagement.elapsedMs = Math.min(rawElapsed, GUIDE_EXTERNAL_MAX_SESSION_SEC * 1000);
        if (!guideEngagement.loggedThisSession && guideEngagement.elapsedMs >= requiredSec * 1000) {
          completeGuideEngagement(token);
          return;
        }
        if (guideEngagement.loggedThisSession) {
          const unflushed = Math.floor(guideEngagement.elapsedMs / 1000) - guideEngagement.flushedSec;
          if (unflushed >= GUIDE_FLUSH_STEP_SEC) {
            flushGuideDurationDelta(false, token);
          }
        }
        updateGuideUsageStatusPill();
      }
      return;
    }

    if (document.visibilityState !== 'visible') return;

    if (mode === 'youtube' || mode === 'html5_video') {
      if (!guideEngagement.isActivePlaying) return;
    }

    guideEngagement.elapsedMs += tickStepMs;

    if (!guideEngagement.loggedThisSession) {
      if (guideEngagement.elapsedMs >= requiredSec * 1000) {
        completeGuideEngagement(token);
        return;
      }
    } else {
      const unflushed = Math.floor(guideEngagement.elapsedMs / 1000) - guideEngagement.flushedSec;
      if (unflushed >= GUIDE_FLUSH_STEP_SEC) {
        flushGuideDurationDelta(false, token);
      }
    }
    updateGuideUsageStatusPill();
  };

  guideEngagement.intervalId = setInterval(runTick, tickStepMs);

  if (mode === 'youtube') {
    const iframeEl = document.getElementById('guideYouTubeIframe');
    let ytApiConnected = false;

    // Fallback hvis YouTube IFrame API blokeres (f.eks. adblocker/skolefirewall):
    // registrér aktiv interaktion når brugeren klikker ind i YouTube-rammen
    const onWindowBlur = () => {
      if (token !== guideEngagement.token || ytApiConnected) return;
      if (iframeEl && document.activeElement === iframeEl) {
        guideEngagement.isActivePlaying = true;
        updateGuideUsageStatusPill();
      }
    };
    window.addEventListener('blur', onWindowBlur);
    guideEngagement.cleanupFns.push(() => window.removeEventListener('blur', onWindowBlur));

    loadYouTubeIframeApi().then((YT) => {
      if (token !== guideEngagement.token || !YT?.Player || !document.getElementById('guideYouTubeIframe')) return;
      try {
        guideEngagement.ytPlayer = new YT.Player('guideYouTubeIframe', {
          events: {
            onReady: () => {
              if (token !== guideEngagement.token) return;
              ytApiConnected = true;
            },
            onStateChange: (ev) => {
              if (token !== guideEngagement.token) return;
              ytApiConnected = true;
              const playing = ev.data === YT.PlayerState.PLAYING;
              const ended = ev.data === YT.PlayerState.ENDED;
              guideEngagement.isActivePlaying = playing;
              if (ended && guideEngagement.elapsedMs >= 2000) {
                if (!guideEngagement.loggedThisSession) completeGuideEngagement(token);
                else flushGuideDurationDelta(false, token);
                return;
              }
              if (!playing && guideEngagement.loggedThisSession) {
                flushGuideDurationDelta(false, token);
              }
              updateGuideUsageStatusPill();
            }
          }
        });
      } catch {
        // Fallback via blur-listener tager over
      }
    });
  } else if (mode === 'html5_video') {
    const videoEl = document.getElementById('guideHtml5Video');
    if (videoEl) {
      const onPlay = () => {
        if (token !== guideEngagement.token) return;
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0 && videoEl.duration < guideEngagement.requiredSec) {
          guideEngagement.requiredSec = Math.max(2, Math.floor(videoEl.duration));
        }
        guideEngagement.isActivePlaying = true;
        updateGuideUsageStatusPill();
      };
      const onPause = () => {
        if (token !== guideEngagement.token) return;
        guideEngagement.isActivePlaying = false;
        if (guideEngagement.loggedThisSession) flushGuideDurationDelta(false, token);
        updateGuideUsageStatusPill();
      };
      const onEnded = () => {
        if (token !== guideEngagement.token) return;
        guideEngagement.isActivePlaying = false;
        if (guideEngagement.elapsedMs >= 2000) {
          if (!guideEngagement.loggedThisSession) completeGuideEngagement(token);
          else flushGuideDurationDelta(false, token);
        }
      };
      videoEl.addEventListener('play', onPlay);
      videoEl.addEventListener('pause', onPause);
      videoEl.addEventListener('ended', onEnded);
      guideEngagement.cleanupFns.push(() => {
        videoEl.removeEventListener('play', onPlay);
        videoEl.removeEventListener('pause', onPause);
        videoEl.removeEventListener('ended', onEnded);
      });
    }
  } else if (mode === 'external_url') {
    const markExternalClicked = () => {
      if (token !== guideEngagement.token) return;
      if (!guideEngagement.externalOpenedAt) {
        guideEngagement.externalOpenedAt = Date.now();
        updateGuideUsageStatusPill();
      }
    };
    const onReturnCheck = () => {
      if (token !== guideEngagement.token || !guideEngagement.externalOpenedAt) return;
      const rawElapsed = Date.now() - guideEngagement.externalOpenedAt;
      guideEngagement.elapsedMs = Math.min(rawElapsed, GUIDE_EXTERNAL_MAX_SESSION_SEC * 1000);
      if (!guideEngagement.loggedThisSession && guideEngagement.elapsedMs >= guideEngagement.requiredSec * 1000) {
        completeGuideEngagement(token);
      } else if (guideEngagement.loggedThisSession) {
        flushGuideDurationDelta(false, token);
        updateGuideUsageStatusPill();
      } else {
        updateGuideUsageStatusPill();
      }
    };
    const extBtn = document.getElementById('guideViewerExternalLink');
    const cardLink = document.getElementById('guideViewerCardExternalBtn');
    extBtn?.addEventListener('click', markExternalClicked);
    cardLink?.addEventListener('click', markExternalClicked);
    window.addEventListener('focus', onReturnCheck);
    document.addEventListener('visibilitychange', onReturnCheck);
    guideEngagement.cleanupFns.push(() => {
      extBtn?.removeEventListener('click', markExternalClicked);
      cardLink?.removeEventListener('click', markExternalClicked);
      window.removeEventListener('focus', onReturnCheck);
      document.removeEventListener('visibilitychange', onReturnCheck);
    });
  }
}

function updateFooterBonusDisplayNow() {
  const el = document.getElementById('footerMentorPoints');
  if (el) {
    el.textContent = `💬 ${state.feedbackPointsEarned} + 🤝 ${state.mentorPointsOnly} = ${state.mentorPointsEarned} pt`;
  }
}

function createEmptyFeedbackDraft(existing = null, defaultUsedGuideIds = []) {
  const existingUsed = Array.isArray(existing?.used_guide_ids) ? existing.used_guide_ids : null;
  return {
    scope_fit: existing?.scope_fit ?? null,
    guide_rating: existing?.guide_rating ?? null,
    comment: existing?.comment || '',
    used_guide_ids: existingUsed && existingUsed.length > 0 ? [...existingUsed] : [...defaultUsedGuideIds]
  };
}

function buildFiveDotScale(labelText, fieldKey, draftObj, onChange = null) {
  const wrap = document.createElement('div');
  const lbl = document.createElement('strong');
  lbl.textContent = labelText;
  wrap.appendChild(lbl);

  const scaleWrap = document.createElement('div');
  scaleWrap.className = 'fb-dot-scale-wrap';

  const lowLbl = document.createElement('span');
  lowLbl.className = 'fb-scale-end';
  lowLbl.textContent = t('fb_guide_bad');

  const dotRow = document.createElement('div');
  dotRow.className = 'fb-dot-row';

  const highLbl = document.createElement('span');
  highLbl.className = 'fb-scale-end';
  highLbl.textContent = t('fb_guide_good');

  const buttons = [];
  const syncVisuals = () => {
    const cur = Number(draftObj[fieldKey]) || 0;
    buttons.forEach((btn, idx) => {
      const val = idx + 1;
      btn.classList.toggle('filled', val <= cur);
      btn.setAttribute('aria-pressed', String(val <= cur));
    });
  };

  for (let i = 1; i <= 5; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fb-dot-btn';
    btn.textContent = String(i);
    btn.setAttribute('aria-label', tf('rating_of_5', { label: labelText, val: i }));
    btn.addEventListener('click', () => {
      draftObj[fieldKey] = draftObj[fieldKey] === i ? null : i;
      syncVisuals();
      if (typeof onChange === 'function') onChange();
    });
    buttons.push(btn);
    dotRow.appendChild(btn);
  }

  scaleWrap.append(lowLbl, dotRow, highLbl);
  wrap.appendChild(scaleWrap);
  syncVisuals();
  return wrap;
}

function buildPillRow(labelText, fieldKey, options, draftObj, onChange = null) {
  const wrap = document.createElement('div');
  const lbl = document.createElement('strong');
  lbl.textContent = labelText;
  wrap.appendChild(lbl);

  const row = document.createElement('div');
  row.className = 'fb-pill-row';

  options.forEach(([val, text]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fb-pill-btn';
    b.textContent = text;
    b.setAttribute('aria-pressed', String(draftObj[fieldKey] === val));
    b.addEventListener('click', () => {
      draftObj[fieldKey] = draftObj[fieldKey] === val ? null : val;
      row.querySelectorAll('.fb-pill-btn').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      if (draftObj[fieldKey] === val) b.setAttribute('aria-pressed', 'true');
      if (typeof onChange === 'function') onChange();
    });
    row.appendChild(b);
  });

  wrap.appendChild(row);
  return wrap;
}

export function initSkillModal(cbs) {
  callbacks = cbs;

  document.getElementById('enlargedHexModal').addEventListener('click', (e) => {
    if (e.target.id === 'enlargedHexModal') closeEnlargedHexModal();
  });
  document.getElementById('btnCloseEnlarged').addEventListener('click', closeEnlargedHexModal);

  // Stor vejlednings-popup: klik på backdrop eller luk-knap lukker kun vejledningen
  document.getElementById('guideViewerModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'guideViewerModal') closeGuideViewerModal();
  });
  document.getElementById('btnCloseGuideViewer')?.addEventListener('click', closeGuideViewerModal);
  document.getElementById('btnGuideToggleBg')?.addEventListener('click', () => {
    activeGuideViewerState.lightBg = !activeGuideViewerState.lightBg;
    const canvas = document.querySelector('#guideViewerStage .guide-image-canvas');
    if (canvas) {
      canvas.classList.toggle('guide-media-bg-light', activeGuideViewerState.lightBg);
      canvas.classList.toggle('guide-media-bg-dark', !activeGuideViewerState.lightBg);
    }
  });

  document.querySelectorAll('.skill-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (tab === 'proof' && state.activeSkill && !state.activeSkillReadOnly) {
        const prog = state.activeSkillProgressMap || state.userProgress;
        const locked = isSkillLockedByTeacherValidation(state.activeSkill, isSkillAchieved(prog, state.activeSkill.id));
        const existingPhotos = parseProofPaths((state.activeSkillProofMap || state.userProofPaths)[state.activeSkill.id]);
        if (!locked && existingPhotos.length === 0) {
          switchSkillTab('proof');
          document.getElementById('proofFileInput')?.click();
          return;
        }
      }
      switchSkillTab(tab);
    });
  });

  document.getElementById('btnStateInProgress').addEventListener('click', (e) => setSkillState('in_progress', e));
  document.getElementById('btnStateAchieved').addEventListener('click', handlePrimaryCompleteClick);

  document.getElementById('btnTeacherApprove').addEventListener('click', () => teacherVerifySkill('achieved'));
  document.getElementById('btnTeacherReject').addEventListener('click', () => teacherVerifySkill('in_progress'));
  document.getElementById('btnTeacherClear').addEventListener('click', () => teacherVerifySkill(null));

  document.getElementById('proofFileInput')?.addEventListener('change', handleProofImageSelect);

  document.getElementById('nextSkillCircle').addEventListener('click', (e) => {
    if (state.activeNextSkill) {
      openSkillEnlargedModal(
        state.activeNextSkill,
        e,
        state.activeSkillReadOnly,
        state.activeSkillProgressMap,
        state.activeSkillProofMap
      );
    }
  });

  document.getElementById('enlargedAdminEditBtn').addEventListener('click', () => {
    if (state.activeSkill && roles.canEditOfficialTree()) {
      const target = state.activeSkill;
      closeEnlargedHexModal();
      callbacks.onOpenEditorForSkill(target);
    }
  });

  document.getElementById('enlargedOwnerDeleteBtn').addEventListener('click', handleDeleteOwnCustomSkill);
}

export function closeGuideViewerModal() {
  stopGuideEngagementTracker();
  const modal = document.getElementById('guideViewerModal');
  if (!modal) return;
  modal.style.display = 'none';
  const stage = document.getElementById('guideViewerStage');
  if (stage) stage.innerHTML = ''; // Stop video/iframe ved lukning
  if (state.activeSkill && state.activeSkillTab === 'guide') {
    switchSkillTab('guide');
  }
}

export async function openGuideViewerModal(skill, guides, startIdx = 0) {
  const modal = document.getElementById('guideViewerModal');
  if (!modal || !skill || !guides || guides.length === 0) return;

  activeGuideViewerState = {
    skill,
    guides,
    activeIdx: Math.max(0, Math.min(guides.length - 1, startIdx)),
    lightBg: true
  };

  modal.style.display = 'flex';
  await selectGuideInViewer(activeGuideViewerState.activeIdx);
}

async function selectGuideInViewer(idx) {
  const { skill, guides } = activeGuideViewerState;
  if (!skill || !guides[idx]) return;
  activeGuideViewerState.activeIdx = idx;
  const g = guides[idx];

  renderGuideViewerNav();
  const embedInfo = renderGuideViewerActiveItem();
  startGuideEngagementTracker(skill, g, embedInfo);
}

function renderGuideViewerNav() {
  const nav = document.getElementById('guideViewerNav');
  if (!nav) return;
  const { guides, activeIdx } = activeGuideViewerState;

  if (guides.length <= 1) {
    nav.style.display = 'none';
    nav.innerHTML = '';
    return;
  }

  nav.style.display = 'flex';
  nav.innerHTML = '';

  guides.forEach((g, idx) => {
    const usage = state.userGuideUsage[g.id];
    const machine = g.machineId ? getMachineById(g.machineId) : null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `guide-nav-chip ${idx === activeIdx ? 'active' : ''} ${usage ? 'is-used' : ''}`;
    btn.innerHTML = `
      <span>${esc(getGuideTypeLabel(g.guideType))}</span>
      <strong>${esc(g.title || `${t('tab_guide')} ${idx + 1}`)}</strong>
      ${machine ? `<span class="guide-mini-tag">⚙️ ${esc(formatMachineLabel(machine, activeGuideViewerState.skill))}</span>` : ''}
      ${usage ? `<span class="guide-used-dot" title="${esc(t('guide_used_badge'))}">✓</span>` : ''}
    `;
    btn.addEventListener('click', () => selectGuideInViewer(idx));
    nav.appendChild(btn);
  });
}

function renderGuideViewerActiveItem() {
  const { skill, guides, activeIdx, lightBg } = activeGuideViewerState;
  const g = guides[activeIdx];
  if (!g) return null;

  const cleanUrl = extractUrlFromInput(g.url);
  const isPastedIframe = /<iframe\b/i.test(String(g.url || ''));
  const ytMatch = parseYouTubeMedia(cleanUrl);
  const shouldEmbedVideo =
    (g.guideType === 'video' && !!cleanUrl) ||
    (g.guideType === 'url' && (!!ytMatch || isPastedIframe || /vimeo\.com|\.(mp4|webm|ogg)(\?.*)?$/i.test(cleanUrl)));

  const embedInfo = shouldEmbedVideo ? buildVideoEmbedInfo(g.url) : null;
  const machine = g.machineId ? getMachineById(g.machineId) : null;
  const usage = state.userGuideUsage[g.id];

  document.getElementById('guideViewerSkillTitle').textContent =
    `${skill.cat} • ${t('level')} ${skill.level} — ${skill.shortDesc}`;
  document.getElementById('guideViewerTitle').textContent = g.title || skill.shortDesc || t('tab_guide');

  const metaBadges = document.getElementById('guideViewerMetaBadges');
  if (metaBadges) {
    const clipBadge = embedInfo?.clipRangeLabel
      ? `<span class="guide-meta-pill clip">${esc(tf('guide_clip_badge', { range: embedInfo.clipRangeLabel }))}</span>`
      : '';
    metaBadges.innerHTML = `
      <span class="guide-meta-pill">${esc(getGuideTypeLabel(g.guideType))}</span>
      ${clipBadge}
      ${machine ? `<span class="guide-meta-pill machine">${esc(tf('guide_machine_badge', { name: formatMachineLabel(machine, skill) }))}</span>` : `<span class="guide-meta-pill">${esc(t('guide_all_machines'))}</span>`}
      <span id="guideUsageStatusPill" class="guide-meta-pill ${usage ? 'used' : 'pending-use'}">${usage ? `${esc(t('guide_viewer_logged'))} (${usage.viewCount}×)` : ''}</span>
    `;
  }

  const toggleBgBtn = document.getElementById('btnGuideToggleBg');
  if (toggleBgBtn) {
    toggleBgBtn.style.display = (g.guideType === 'image_vector' || g.guideType === 'image_raster') ? 'inline-flex' : 'none';
  }

  const externalHref = embedInfo?.externalUrl || cleanUrl;
  const extLink = document.getElementById('guideViewerExternalLink');
  if (extLink) {
    if (externalHref && /^https?:\/\//i.test(externalHref)) {
      extLink.href = externalHref;
      extLink.style.display = 'inline-flex';
    } else {
      extLink.style.display = 'none';
    }
  }

  const stage = document.getElementById('guideViewerStage');
  stage.innerHTML = '';

  let mediaMarkup = '';
  if (embedInfo) {
    mediaMarkup = embedInfo.html;
  } else if ((g.guideType === 'image_raster' || g.guideType === 'image_vector') && cleanUrl) {
    const bgCls = lightBg ? 'guide-media-bg-light' : 'guide-media-bg-dark';
    const isVec = g.guideType === 'image_vector';
    mediaMarkup = `
      <div class="guide-image-canvas ${bgCls}">
        <img src="${esc(cleanUrl)}" alt="${esc(g.title || t('guide_img_alt'))}" class="${isVec ? 'guide-vector-img' : 'guide-raster-img'}">
      </div>
    `;
  } else if (g.guideType === 'url' && cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
    mediaMarkup = `
      <div class="guide-url-card">
        <div class="guide-url-address">${esc(cleanUrl)}</div>
        <p style="margin:6px 0 14px 0; color:var(--text-muted); font-size:0.9rem;">${esc(t('guide_viewer_no_preview'))}</p>
        <a id="guideViewerCardExternalBtn" href="${esc(cleanUrl)}" target="_blank" rel="noopener" class="btn">${esc(t('guide_viewer_open_external'))}</a>
      </div>
    `;
  }

  const contentMarkup = g.content
    ? `<div class="guide-text-body">${esc(g.content).replace(/\n/g, '<br>')}</div>`
    : '';

  stage.innerHTML = `${mediaMarkup}${contentMarkup}`;
  refreshIcons();
  return embedInfo;
}

export function closeEnlargedHexModal() {
  closeGuideViewerModal();
  document.getElementById('enlargedHexModal').style.display = 'none';
  state.activeSkill = null;
}

export async function openSkillEnlargedModal(
  skill,
  event,
  isReadOnly = false,
  currentProg = null,
  currentProofs = null,
  initialTab = 'desc'
) {
  state.activeSkill = skill;
  state.activeSkillReadOnly = isReadOnly;
  const prog = currentProg || state.userProgress;
  const proofs = currentProofs || state.userProofPaths;
  state.activeSkillProgressMap = prog;
  state.activeSkillProofMap = proofs;

  const achieved = isSkillAchieved(prog, skill.id);
  const pending = isSkillPending(prog, skill.id);
  const inProg = isSkillInProgress(prog, skill.id);
  const requiresVal = doesCurrentContextRequireValidation(skill.cat, skill.branchId);
  const locked = !isReadOnly && isSkillLockedByTeacherValidation(skill, achieved);
  const skillMachine = skill.machineId ? getMachineById(skill.machineId) : null;

  document.getElementById('enlargedTitle').textContent = skill.shortDesc;
  const fbBadge = skill.isFallbackLang ? ` • 🌐 ${tf('fallback_lang_badge', { lang: getLanguageMeta(skill.sourceLang).name })}` : '';
  const machBadge = skillMachine ? ` • ⚙️ ${formatMachineLabel(skillMachine, skill)}` : '';
  document.getElementById('enlargedMeta').textContent =
    `${skill.cat} • ${t('level')} ${skill.level} • ${skill.points ?? DEFAULT_POINTS} pt${machBadge}${!skill.isOfficial ? ` • ★ ${t('custom_badge')}` : ''}${fbBadge}`;
  document.getElementById('enlargedIcon').setAttribute('data-lucide', skill.svg || 'box');

  document.getElementById('enlargedAdminEditBtn').style.display = roles.canEditOfficialTree() ? 'inline-flex' : 'none';
  const canDeleteCustom = !skill.isOfficial && state.user && (skill.createdBy === state.user.id || roles.isAdmin());
  document.getElementById('enlargedOwnerDeleteBtn').style.display = canDeleteCustom ? 'inline-flex' : 'none';

  renderConnectionsBox(skill, isReadOnly, prog, proofs);
  await switchSkillTab(initialTab);

  const rewardWrap = document.getElementById('enlargedReward');
  if (skill.catTitle && skill.catTitle !== '#' && skill.catTitle !== '-') {
    rewardWrap.style.display = 'flex';
    document.getElementById('enlargedRewardText').textContent = `${t('splash_new_title')} ${skill.catTitle}`;
  } else {
    rewardWrap.style.display = 'none';
  }

  const hexWrap = document.getElementById('enlargedHexWrap');
  hexWrap.classList.toggle('is-hex-mode', state.treeStyle === 'hex');
  hexWrap.classList.remove('achieved', 'in-progress', 'pending');
  if (achieved) hexWrap.classList.add('achieved');
  else if (pending) hexWrap.classList.add('pending');
  else if (inProg) hexWrap.classList.add('in-progress');

  document.getElementById('btnStateInProgress').classList.toggle('active', inProg);
  const btnAchieved = document.getElementById('btnStateAchieved');
  const btnAchievedText = document.getElementById('btnStateAchievedText');
  btnAchieved.classList.remove('achieved-btn', 'pending-btn', 'active');

  if (achieved) {
    btnAchieved.classList.add('achieved-btn', 'active');
    btnAchievedText.textContent = t('state_achieved');
  } else if (pending) {
    btnAchieved.classList.add('pending-btn', 'active');
    btnAchievedText.textContent = t('state_pending');
  } else if (requiresVal) {
    btnAchieved.classList.add('pending-btn');
    btnAchievedText.textContent = t('state_request_approval');
  } else {
    btnAchieved.classList.add('achieved-btn');
    btnAchievedText.textContent = t('state_achieved');
  }

  const hasProofPhoto = parseProofPaths(proofs && proofs[skill.id]).length > 0;
  const missingRequiredProof = !isReadOnly && !!skill.requireProof && !hasProofPhoto && !achieved && !pending && !roles.isStaff();
  const reqProofNotice = document.getElementById('requireProofNotice');
  if (reqProofNotice) {
    reqProofNotice.style.display = missingRequiredProof ? 'block' : 'none';
  }
  btnAchieved.disabled = missingRequiredProof;

  const lockedNotice = document.getElementById('lockedValidationNotice');
  const studentRow = document.getElementById('studentStateButtonsRow');
  const teacherRow = document.getElementById('teacherVerifyButtonsRow');

  if (isReadOnly) {
    lockedNotice.style.display = 'none';
    studentRow.style.display = 'none';
    teacherRow.style.display = roles.isStaff() && state.inspectedStudent ? 'flex' : 'none';
  } else if (locked) {
    lockedNotice.style.display = 'block';
    studentRow.style.display = 'none';
    teacherRow.style.display = 'none';
  } else {
    lockedNotice.style.display = 'none';
    studentRow.style.display = 'flex';
    teacherRow.style.display = 'none';
  }

  await updateHelpersAndMentorBox(skill, isReadOnly, achieved || pending);

  const nextRes = findNextRelevantSkill(skill, prog);
  const nextPanel = document.getElementById('nextSkillPanel');
  if (nextRes?.skill) {
    state.activeNextSkill = nextRes.skill;
    nextPanel.style.display = 'flex';
    document.getElementById('nextSkillHeaderLabel').textContent = nextRes.isSameCategory
      ? t('next_relevant_skill')
      : `${t('suggested_skill')} (${nextRes.skill.cat})`;
    document.getElementById('nextSkillShortTitle').textContent = nextRes.skill.shortDesc;
    document.getElementById('nextSkillMetaLvl').textContent = `${t('level')} ${nextRes.skill.level}`;
    document.getElementById('nextSkillIcon').setAttribute('data-lucide', nextRes.skill.svg || 'arrow-right-circle');
  } else {
    state.activeNextSkill = null;
    nextPanel.style.display = 'none';
  }

  document.getElementById('enlargedHexModal').style.display = 'flex';
  refreshIcons();
}

function renderConnectionsBox(skill, isReadOnly, prog, proofs) {
  const box = document.getElementById('enlargedConnectionsBox');
  const langSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, prog);
  const outConns = state.skillConnections.filter((c) => c.from_skill_id === skill.id);
  const inConns = state.skillConnections.filter((c) => c.to_skill_id === skill.id);

  if (outConns.length === 0 && inConns.length === 0) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }

  box.innerHTML = '';
  const buildGroup = (titleText, list, idField, arrow) => {
    if (list.length === 0) return;
    const wrap = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = titleText;
    wrap.appendChild(strong);

    const row = document.createElement('div');
    row.className = 'conn-jump-list';
    list.forEach((c) => {
      const targetId = c[idField];
      const target = langSkills.find((x) => x.id === targetId) || state.allSkills.find((x) => x.id === targetId);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'conn-jump-chip';
      chip.textContent = `${arrow} ${target ? `${target.shortDesc} (${target.cat} ${t('lvl_prefix')}${target.level})` : targetId}`;
      chip.addEventListener('click', () => {
        if (!target) return;
        const dom = DOMAIN_MAP[target.cat] || '💻 Software';
        if (isReadOnly) {
          state.studentViewExpandedDomains.add(dom);
          state.studentViewExpandedCategories.add(target.cat);
          callbacks.onStudentTreeChanged();
        } else {
          state.expandedDomains.add(dom);
          state.expandedCategories.add(target.cat);
          callbacks.onStateChanged();
        }
        openSkillEnlargedModal(target, null, isReadOnly, prog, proofs);
      });
      row.appendChild(chip);
    });
    wrap.appendChild(row);
    box.appendChild(wrap);
  };

  buildGroup(t('conn_opens'), outConns, 'to_skill_id', '➔');
  buildGroup(t('conn_opened_by'), inConns, 'from_skill_id', '⬅');
  box.style.display = 'flex';
}

async function switchSkillTab(tabName) {
  state.activeSkillTab = tabName;
  document.querySelectorAll('.skill-tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const panel = document.getElementById('enlargedTabContent');
  const skill = state.activeSkill;
  if (!skill) return;

  if (tabName === 'desc') {
    panel.textContent = skill.fullDesc || '';
  } else if (tabName === 'guide') {
    const prog = state.activeSkillProgressMap || state.userProgress;
    const guides = getVisibleGuidesForSkill(skill, prog);

    if (guides.length === 0) {
      panel.innerHTML = `<span style="color:var(--text-muted); font-style:italic;">${esc(t('guide_coming'))}</span>`;
      return;
    }

    panel.innerHTML = '';
    const listWrap = document.createElement('div');
    listWrap.className = 'guide-card-list';

    guides.forEach((g, idx) => {
      const usage = state.userGuideUsage[g.id];
      const machine = g.machineId ? getMachineById(g.machineId) : null;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `guide-item-card ${usage ? 'is-used' : ''}`;
      card.innerHTML = `
        <div class="guide-item-card-top">
          <span class="guide-item-type">${esc(getGuideTypeLabel(g.guideType))}</span>
          ${usage
            ? `<span class="guide-item-used-badge">${esc(t('guide_used_badge'))} (${usage.viewCount}×${usage.totalSeconds > 0 ? ` • ${formatDurationCompact(usage.totalSeconds)}` : ''})</span>`
            : `<span class="guide-item-open-hint">↗</span>`
          }
        </div>
        <div class="guide-item-title">${esc(g.title || g.url || t('tab_guide'))}</div>
        ${machine ? `<div class="guide-item-machine">${esc(tf('guide_machine_badge', { name: formatMachineLabel(machine, skill) }))}</div>` : ''}
      `;
      card.addEventListener('click', () => openGuideViewerModal(skill, guides, idx));
      listWrap.appendChild(card);
    });

    panel.appendChild(listWrap);
  } else if (tabName === 'info') {
    panel.innerHTML = skill.infoText
      ? esc(skill.infoText)
      : `<span style="color:var(--text-muted); font-style:italic;">${esc(t('info_coming'))}</span>`;
  } else if (tabName === 'proof') {
    const proofMap = state.activeSkillProofMap || state.userProofPaths;
    const paths = parseProofPaths(proofMap[skill.id]);
    const prog = state.activeSkillProgressMap || state.userProgress;
    const locked = !state.activeSkillReadOnly && isSkillLockedByTeacherValidation(skill, isSkillAchieved(prog, skill.id));
    const canEdit = !state.activeSkillReadOnly && !locked;

    if (paths.length === 0) {
      panel.innerHTML = `<p style="color:var(--text-muted); font-style:italic; margin:4px 0 8px 0;">${esc(t('proof_empty'))}</p>`;
      if (canEdit) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn btn-sm btn-secondary';
        upBtn.textContent = `📷 ${t('upload_proof')}`;
        upBtn.addEventListener('click', () => document.getElementById('proofFileInput')?.click());
        panel.appendChild(upBtn);
      }
      return;
    }

    panel.textContent = '...';
    const urls = await Promise.all(paths.map((p) => resolveProofDisplayUrl(p)));
    panel.innerHTML = '';

    const gallery = document.createElement('div');
    gallery.className = 'enlarged-proof-gallery';

    urls.forEach((url, idx) => {
      if (!url) return;
      const item = document.createElement('div');
      item.className = 'enlarged-proof-item';
      const img = document.createElement('img');
      img.src = url;
      img.alt = `${t('doc_img_alt')} ${idx + 1}`;
      img.addEventListener('click', () => window.open(url, '_blank', 'noopener'));
      item.appendChild(img);

      if (canEdit) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-sm btn-danger';
        rmBtn.textContent = `🗑️ ${t('remove_photo')}`;
        rmBtn.addEventListener('click', () => removeSkillProofImageAt(idx));
        item.appendChild(rmBtn);
      }
      gallery.appendChild(item);
    });

    if (canEdit) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn-sm btn-secondary';
      addBtn.textContent = t('upload_more_photo');
      addBtn.addEventListener('click', () => document.getElementById('proofFileInput')?.click());
      gallery.appendChild(addBtn);
    }

    panel.appendChild(gallery);
  } else if (tabName === 'feedback') {
    await renderFeedbackTab(panel, skill);
  }
}

function buildFeedbackFormElement(skill, existing, onDone) {
  const prog = state.activeSkillProgressMap || state.userProgress;
  const visibleGuides = getVisibleGuidesForSkill(skill, prog).filter((g) => !g.isLegacy);
  const autoUsedIds = visibleGuides
    .filter((g) => !!state.userGuideUsage[g.id])
    .map((g) => g.id);

  const draft = createEmptyFeedbackDraft(existing, autoUsedIds);
  const form = document.createElement('form');
  form.className = 'feedback-form';

  const skillBanner = document.createElement('div');
  skillBanner.style.cssText = 'background:var(--inner-bg); border:1px solid var(--inactive-border); border-radius:6px; padding:7px 10px; font-size:0.82rem;';
  skillBanner.innerHTML = `<span style="color:var(--text-muted);">${esc(t('fb_for_skill'))}</span> <strong style="color:var(--accent-primary);">${esc(skill.shortDesc)}</strong> <span style="color:var(--text-muted);">(${esc(skill.cat)} • ${esc(t('level'))} ${skill.level})</span>`;
  form.appendChild(skillBanner);

  const statusMsg = document.createElement('div');
  statusMsg.style.cssText = 'font-weight:700; color:var(--active-achieved); font-size:0.82rem;';

  const reqHint = document.createElement('div');
  reqHint.style.cssText = 'font-size:0.76rem; color:var(--text-muted);';
  reqHint.textContent = t('fb_required_hint');

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-sm';
  submitBtn.textContent = t('fb_submit');

  const syncSubmitState = () => {
    const valid = !!draft.scope_fit && Number(draft.guide_rating) >= 1 && Number(draft.guide_rating) <= 5;
    submitBtn.disabled = !valid;
    reqHint.style.display = valid ? 'none' : 'block';
  };

  form.appendChild(
    buildPillRow(
      t('fb_difficulty_simple_label'),
      'scope_fit',
      [
        ['too_small', t('fb_diff_easy')],
        ['just_right', t('fb_diff_ok')],
        ['too_big', t('fb_diff_hard')]
      ],
      draft,
      syncSubmitState
    )
  );

  // Vejledninger som brugeren har brugt (automatisk forvalgt ud fra skill_guide_usage)
  if (visibleGuides.length > 0) {
    const gWrap = document.createElement('div');
    const gLbl = document.createElement('strong');
    gLbl.textContent = t('fb_used_guides_label');
    const gHint = document.createElement('div');
    gHint.style.cssText = 'font-size:0.74rem; color:var(--text-muted); margin-top:2px;';
    gHint.textContent = t('fb_used_guides_hint');
    const gRow = document.createElement('div');
    gRow.className = 'fb-pill-row';

    visibleGuides.forEach((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fb-pill-btn';
      const isSelected = draft.used_guide_ids.includes(g.id);
      btn.setAttribute('aria-pressed', String(isSelected));
      const m = g.machineId ? getMachineById(g.machineId) : null;
      const label = `${isSelected ? '✓ ' : ''}${g.title || getGuideTypeLabel(g.guideType)}${m ? ` (${formatMachineLabel(m, skill)})` : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        const idx = draft.used_guide_ids.indexOf(g.id);
        if (idx >= 0) draft.used_guide_ids.splice(idx, 1);
        else draft.used_guide_ids.push(g.id);
        const nowSel = draft.used_guide_ids.includes(g.id);
        btn.setAttribute('aria-pressed', String(nowSel));
        btn.textContent = `${nowSel ? '✓ ' : ''}${g.title || getGuideTypeLabel(g.guideType)}${m ? ` (${formatMachineLabel(m, skill)})` : ''}`;
      });
      gRow.appendChild(btn);
    });

    gWrap.append(gLbl, gHint, gRow);
    form.appendChild(gWrap);
  }

  form.appendChild(buildFiveDotScale(t('fb_guide_rating_label'), 'guide_rating', draft, syncSubmitState));

  const commentWrap = document.createElement('div');
  const commentLbl = document.createElement('strong');
  commentLbl.textContent = t('fb_comment_label');
  const commentInput = document.createElement('textarea');
  commentInput.rows = 2;
  commentInput.value = draft.comment;
  commentInput.addEventListener('input', () => {
    draft.comment = commentInput.value;
  });
  commentWrap.append(commentLbl, commentInput);
  form.appendChild(commentWrap);

  form.append(reqHint, submitBtn, statusMsg);
  syncSubmitState();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!draft.scope_fit || !(Number(draft.guide_rating) >= 1 && Number(draft.guide_rating) <= 5)) {
      statusMsg.style.color = 'var(--in-progress-color)';
      statusMsg.textContent = t('fb_required_hint');
      return;
    }

    submitBtn.disabled = true;
    const loc = getActiveLocation();
    try {
      const payload = {
        user_id: state.user.id,
        skill_id: skill.id,
        lang: skill.lang || state.lang,
        skill_version: skill.version || 1,
        scope_fit: draft.scope_fit,
        guide_rating: Number(draft.guide_rating),
        comment: (draft.comment || '').trim(),
        used_guide_ids: draft.used_guide_ids,
        location_id: loc?.id || null,
        machine_id: skill.machineId || null,
        updated_at: new Date().toISOString()
      };
      try {
        await saveSkillFeedback(payload);
      } catch (innerErr) {
        // Fallback hvis migration ikke er kørt på databasen endnu
        if (/used_guide_ids|location_id|machine_id/i.test(innerErr.message || '')) {
          delete payload.used_guide_ids;
          delete payload.location_id;
          delete payload.machine_id;
          await saveSkillFeedback(payload);
        } else {
          throw innerErr;
        }
      }

      fireSideConfetti();
      const bonus = await fetchMyBonusBreakdown(state.user.id);
      state.feedbackPointsEarned = bonus.feedbackPts;
      state.mentorPointsOnly = bonus.mentorPts;
      state.mentorPointsEarned = bonus.total;
      updateFooterBonusDisplayNow();
      await callbacks.onStateChanged();
      statusMsg.style.color = 'var(--active-achieved)';
      if (typeof onDone === 'function') onDone(statusMsg);
    } catch (err) {
      statusMsg.style.color = 'var(--exception-red)';
      statusMsg.textContent = `${t('err_prefix')} ${err.message}`;
    } finally {
      syncSubmitState();
    }
  });

  return form;
}

async function renderFeedbackTab(panel, skill) {
  if (!state.user || !supabaseClient) {
    panel.innerHTML = `<p style="color:var(--text-muted); font-style:italic; margin:6px 0;">${esc(t('fb_login_required'))}</p>`;
    return;
  }

  panel.textContent = t('loading_short');
  const existing = await fetchUserFeedbackForSkill(
    state.user.id,
    skill.id,
    skill.lang || state.lang,
    skill.version || 1
  );
  feedbackDraft = createEmptyFeedbackDraft(existing);

  panel.innerHTML = '';
  const form = buildFeedbackFormElement(skill, feedbackDraft, (statusMsg) => {
    statusMsg.textContent = t('fb_saved');
  });
  panel.appendChild(form);
}

function shouldAutoOpenFeedbackPopup(skill, progressMap = state.userProgress) {
  if (!skill || !state.user || !supabaseClient) return false;
  const availableGuides = getVisibleGuidesForSkill(skill, progressMap).filter((g) =>
    Boolean((g.url || '').trim() || (g.content || '').trim())
  );
  if (availableGuides.length === 0) return false;

  return availableGuides.some((g) => {
    const usage = state.userGuideUsage[g.id];
    return Boolean(usage && ((usage.viewCount || 0) > 0 || (usage.totalSeconds || 0) > 0));
  });
}

function hasSubmittedSkillFeedback(existing) {
  return Boolean(
    existing &&
    (existing.scope_fit || Number(existing.guide_rating) >= 1 || existing.difficulty_score)
  );
}

let activeQuickFeedbackOnClose = null;

export function closeQuickFeedbackPopup() {
  const modal = document.getElementById('quickFeedbackModal');
  if (modal) modal.style.display = 'none';
  const fn = activeQuickFeedbackOnClose;
  activeQuickFeedbackOnClose = null;
  if (typeof fn === 'function') fn();
}

export async function openQuickFeedbackPopup(skill, { skipIfSubmitted = false, onClose = null } = {}) {
  if (!state.user || !supabaseClient) return false;

  const existing = await fetchUserFeedbackForSkill(
    state.user.id,
    skill.id,
    skill.lang || state.lang,
    skill.version || 1
  );

  if (skipIfSubmitted && hasSubmittedSkillFeedback(existing)) return false;

  let modal = document.getElementById('quickFeedbackModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'quickFeedbackModal';
    modal.className = 'feedback-quick-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="modal-box" style="width:480px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <h3 id="quickFbHeading" style="margin:0; color:var(--accent-primary);"></h3>
          <button type="button" class="btn btn-sm btn-secondary" id="btnSkipQuickFb">✕</button>
        </div>
        <p id="quickFbHint" style="font-size:0.84rem; color:var(--text-muted); margin-top:0;"></p>
        <div id="quickFbBody"></div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#btnSkipQuickFb').addEventListener('click', closeQuickFeedbackPopup);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeQuickFeedbackPopup();
    });
  }

  activeQuickFeedbackOnClose = typeof onClose === 'function' ? onClose : null;
  modal.querySelector('#quickFbHeading').textContent = `💬 ${t('fb_heading')}`;
  modal.querySelector('#quickFbHint').textContent = t('quick_fb_points_hint');

  const body = modal.querySelector('#quickFbBody');
  body.innerHTML = '';
  const form = buildFeedbackFormElement(skill, existing, closeQuickFeedbackPopup);

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-sm btn-secondary';
  cancelBtn.textContent = t('cancel');
  cancelBtn.addEventListener('click', closeQuickFeedbackPopup);
  form.querySelector('button[type="submit"]').before(cancelBtn);

  body.appendChild(form);
  modal.style.display = 'flex';
  return true;
}

async function updateHelpersAndMentorBox(skill, isReadOnly, showMentorBox) {
  const helpersBox = document.getElementById('helpersBox');
  const helpersChips = document.getElementById('helpersChips');
  const box = document.getElementById('mentorBox');
  const listEl = document.getElementById('mentorListScroll');
  const msg = document.getElementById('mentorStatusMsg');
  if (msg) msg.textContent = '';

  if (isReadOnly || !state.user || !supabaseClient) {
    if (helpersBox) helpersBox.style.display = 'none';
    if (box) box.style.display = 'none';
    return;
  }

  const activeClass = state.enrolledClasses.find((c) => c.id === state.selectedViewFilter);
  const targetClassId = activeClass?.id || (state.enrolledClasses.length === 1 ? state.enrolledClasses[0].id : null);

  const [mentorsRaw, existingMentorId] = await Promise.all([
    fetchEligibleMentors(skill.id, targetClassId),
    fetchExistingMentorForSkill(state.user.id, skill.id)
  ]);

  const mentors = [...mentorsRaw].sort(
    (a, b) => (Number(b.mentor_points) || 0) - (Number(a.mentor_points) || 0) || (a.full_name || '').localeCompare(b.full_name || '', getDateLocale())
  );

  if (helpersBox && helpersChips) {
    if (state.enrolledClasses.length > 0 || mentors.length > 0) {
      helpersBox.style.display = 'flex';
      if (mentors.length === 0) {
        helpersChips.innerHTML = `<span style="color:var(--text-muted); font-style:italic;">${esc(t('helpers_none'))}</span>`;
      } else {
        helpersChips.innerHTML = mentors
          .map((m) => `<span class="helper-chip">✓ ${esc(m.full_name)}</span>`)
          .join('');
      }
    } else {
      helpersBox.style.display = 'none';
    }
  }

  if (!box || !listEl) return;
  if (mentors.length === 0 && !showMentorBox) {
    box.style.display = 'none';
    return;
  }

  box.style.display = 'flex';
  listEl.innerHTML = '';

  if (mentors.length === 0) {
    listEl.innerHTML = `<span style="font-size:0.8rem; color:var(--text-muted); font-style:italic;">${esc(t('mentor_no_candidates'))}</span>`;
    return;
  }

  let currentMentor = existingMentorId;
  mentors.forEach((m) => {
    const itemBtn = document.createElement('button');
    itemBtn.type = 'button';
    itemBtn.className = `mentor-list-item ${m.user_id === currentMentor ? 'selected' : ''}`;
    const pts = Number(m.mentor_points) || 0;
    itemBtn.innerHTML = `
      <span>${m.user_id === currentMentor ? '✓ ' : ''}${esc(m.full_name)}</span>
      <span class="mentor-pts-pill">🤝 ${pts} pt</span>
    `;
    itemBtn.addEventListener('click', async () => {
      const nextMentorId = currentMentor === m.user_id ? '' : m.user_id;
      try {
        await saveSkillMentorship(state.user.id, skill.id, nextMentorId, targetClassId);
        currentMentor = nextMentorId;
        if (msg) {
          msg.style.color = 'var(--active-achieved)';
          msg.textContent = nextMentorId ? t('mentor_saved') : t('mentor_removed');
        }
        const bonus = await fetchMyBonusBreakdown(state.user.id);
        state.feedbackPointsEarned = bonus.feedbackPts;
        state.mentorPointsOnly = bonus.mentorPts;
        state.mentorPointsEarned = bonus.total;
        updateFooterBonusDisplayNow();
        await updateHelpersAndMentorBox(skill, isReadOnly, showMentorBox);
        await callbacks.onStateChanged();
      } catch (err) {
        if (msg) {
          msg.style.color = 'var(--exception-red)';
          msg.textContent = `${t('err_prefix')} ${err.message}`;
        }
      }
    });
    listEl.appendChild(itemBtn);
  });
}

async function handleProofImageSelect(event) {
  const file = event.target.files?.[0];
  if (!file || !state.activeSkill) return;

  const panel = document.getElementById('enlargedTabContent');
  if (state.activeSkillTab === 'proof' && panel) panel.textContent = t('uploading_proof');

  try {
    const skillId = state.activeSkill.id;
    const jpegBlob = await compressImageToBlob(file, 1000, 0.8);
    const existing = parseProofPaths(state.userProofPaths[skillId]);

    if (state.user && supabaseClient) {
      const suffix = existing.length > 0 ? String(Date.now()) : '';
      const storagePath = await uploadProofImage(state.user.id, skillId, jpegBlob, suffix);
      const serialized = serializeProofPaths([...existing, storagePath]);
      state.userProofPaths[skillId] = serialized;
      if (!state.userProgress[skillId]) state.userProgress[skillId] = 'in_progress';
      await saveUserSkillState(state.user.id, skillId, state.userProgress[skillId], serialized);
    } else {
      const dataUrl = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.readAsDataURL(jpegBlob);
      });
      const serialized = serializeProofPaths([...existing, dataUrl]);
      state.userProofPaths[skillId] = serialized;
      if (!state.userProgress[skillId]) state.userProgress[skillId] = 'in_progress';
      localStorage.setItem('ms_local_progress', JSON.stringify(state.userProgress));
      localStorage.setItem('ms_local_proofs', JSON.stringify(state.userProofPaths));
    }

    await openSkillEnlargedModal(state.activeSkill, null, false, state.userProgress, state.userProofPaths, 'proof');
    callbacks.onStateChanged();
  } catch (err) {
    alert(`${t('err_upload_img')} ${err.message}`);
  } finally {
    event.target.value = '';
  }
}

async function removeSkillProofImageAt(index) {
  if (!state.activeSkill || state.activeSkillReadOnly) return;
  const skillId = state.activeSkill.id;
  const paths = parseProofPaths(state.userProofPaths[skillId]);
  const [removed] = paths.splice(index, 1);
  const serialized = serializeProofPaths(paths);

  if (serialized) state.userProofPaths[skillId] = serialized;
  else delete state.userProofPaths[skillId];

  try {
    if (state.user && supabaseClient) {
      if (removed) await deleteProofImage(removed);
      await saveUserSkillState(state.user.id, skillId, state.userProgress[skillId] || null, serialized);
    } else {
      localStorage.setItem('ms_local_proofs', JSON.stringify(state.userProofPaths));
    }
    await openSkillEnlargedModal(state.activeSkill, null, false, state.userProgress, state.userProofPaths, 'proof');
    callbacks.onStateChanged();
  } catch (err) {
    alert(`${t('err_remove_img')} ${err.message}`);
  }
}

async function handlePrimaryCompleteClick(event) {
  if (!state.activeSkill) return;
  const s = state.activeSkill;
  if (isSkillLockedByTeacherValidation(s, isSkillAchieved(state.userProgress, s.id))) return;
  const hasPhoto = parseProofPaths(state.userProofPaths && state.userProofPaths[s.id]).length > 0;
  if (s.requireProof && !hasPhoto && !roles.isStaff() && !isSkillAchieved(state.userProgress, s.id) && !isSkillPending(state.userProgress, s.id)) {
    alert(t('require_proof_notice'));
    return;
  }
  const target = doesCurrentContextRequireValidation(s.cat, s.branchId) ? 'pending' : 'achieved';
  await setSkillState(target, event);
}

async function setSkillState(targetStatus, event) {
  if (!state.activeSkill) return;
  const s = state.activeSkill;
  if (isSkillLockedByTeacherValidation(s, isSkillAchieved(state.userProgress, s.id))) return;

  const langSkills = resolveWorkshopSkills(state.activeWorkshopId, state.lang, state.userProgress);
  const prevGlobalTitle = calculateGlobalTitle(langSkills, state.userProgress);
  const prevCatTitles = getUnlockedCategoryTitles(s.cat, langSkills, state.userProgress).map((x) => x.title);

  const newStatus = state.userProgress[s.id] === targetStatus ? null : targetStatus;
  if (newStatus) {
    state.userProgress[s.id] = newStatus;
    if (newStatus === 'achieved') {
      fireSideConfetti();
    }
  } else {
    delete state.userProgress[s.id];
  }

  try {
    if (state.user && supabaseClient) {
      await saveUserSkillState(state.user.id, s.id, newStatus, state.userProofPaths[s.id] || '');
    } else {
      localStorage.setItem('ms_local_progress', JSON.stringify(state.userProgress));
    }
  } catch (err) {
    alert(`${t('err_save_status')} ${err.message}`);
  }

  if (newStatus === 'achieved') {
    const newCatTitles = getUnlockedCategoryTitles(s.cat, langSkills, state.userProgress).map((x) => x.title);
    const freshlyUnlocked = newCatTitles.filter((x) => !prevCatTitles.includes(x));
    if (freshlyUnlocked.length > 0) {
      callbacks.onShowSplash('🎖️', t('splash_new_title'), `${t('splash_rank_up')} ${s.cat}:`, freshlyUnlocked[0]);
    }
    const newGlobal = calculateGlobalTitle(langSkills, state.userProgress);
    if (newGlobal !== prevGlobalTitle && /Troldmand|Wizard|Maker-Guru/.test(newGlobal)) {
      callbacks.onShowSplash('🧙‍♂️', t('splash_wizard'), t('splash_wizard_desc'), newGlobal);
    }
  }

  callbacks.onStateChanged();
  await openSkillEnlargedModal(s, event, false, state.userProgress, state.userProofPaths);

  if (newStatus === 'achieved' || newStatus === 'pending') {
    const finishAndShowFrontDesk = () => {
      if (state.activeSkill?.id === s.id) {
        closeEnlargedHexModal();
      }
      if (typeof callbacks.onSkillCompleted === 'function') {
        callbacks.onSkillCompleted(s, newStatus);
      }
    };

    let fbOpened = false;
    if (shouldAutoOpenFeedbackPopup(s, state.userProgress)) {
      fbOpened = await openQuickFeedbackPopup(s, {
        skipIfSubmitted: true,
        onClose: finishAndShowFrontDesk
      });
    }

    if (!fbOpened && state.user) {
      setTimeout(finishAndShowFrontDesk, 520);
    }
  }
}

async function teacherVerifySkill(newStatus) {
  if (!state.activeSkill || !state.inspectedStudent || !state.user) return;
  const skillId = state.activeSkill.id;
  const stu = state.inspectedStudent;

  try {
    await teacherSetStudentSkill(stu.id, skillId, newStatus, state.user.id);
    if (!stu.completedAt) stu.completedAt = {};
    if (!stu.verifiedBy) stu.verifiedBy = {};

    if (newStatus) {
      stu.progress[skillId] = newStatus;
      if (newStatus === 'achieved') {
        stu.completedAt[skillId] = new Date().toISOString();
        stu.verifiedBy[skillId] = state.user.id;
      } else {
        delete stu.verifiedBy[skillId];
      }
    } else {
      delete stu.progress[skillId];
      delete stu.completedAt[skillId];
      delete stu.verifiedBy[skillId];
    }

    closeEnlargedHexModal();
    callbacks.onStudentTreeChanged();
  } catch (err) {
    alert(`${t('err_validation')} ${err.message}`);
  }
}

async function handleDeleteOwnCustomSkill() {
  if (!state.activeSkill || state.activeSkill.isOfficial) return;
  if (!confirm(tf('confirm_delete_own', { title: state.activeSkill.shortDesc }))) return;

  try {
    await deleteSkill(state.activeSkill.id, state.activeSkill.lang);
    state.allSkills = state.allSkills.filter(
      (s) => !(s.id === state.activeSkill.id && s.lang === state.activeSkill.lang)
    );
    closeEnlargedHexModal();
    callbacks.onStateChanged();
  } catch (err) {
    alert(`${t('err_delete')} ${err.message}`);
  }
}
