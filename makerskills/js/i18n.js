import {
  DOMAIN_I18N_KEYS,
  UI_LOCALE_CODES,
  getLanguageMeta,
  normalizeLang
} from './config.js';
import { state } from './state.js';

let dictionary = {};
let fallbackEn = {};
let fallbackDa = {};

export async function loadTranslations(lang) {
  state.lang = normalizeLang(lang);
  localStorage.setItem('ms_language', state.lang);

  if (Object.keys(fallbackDa).length === 0) {
    try {
      const resDa = await fetch('./locales/da.json');
      if (resDa.ok) fallbackDa = await resDa.json();
    } catch (e) {
      console.warn('Could not load locales/da.json:', e);
    }
  }

  if (Object.keys(fallbackEn).length === 0) {
    try {
      const resEn = await fetch('./locales/en.json');
      if (resEn.ok) fallbackEn = await resEn.json();
    } catch (e) {
      fallbackEn = fallbackDa;
    }
  }

  if (state.lang === 'da') {
    dictionary = fallbackDa;
  } else if (state.lang === 'en') {
    dictionary = fallbackEn;
  } else if (UI_LOCALE_CODES.includes(state.lang)) {
    try {
      const res = await fetch(`./locales/${state.lang}.json`);
      dictionary = res.ok ? await res.json() : fallbackEn;
    } catch {
      dictionary = fallbackEn;
    }
  } else {
    dictionary = fallbackEn;
  }

  populateLanguageSelects();
  applyTranslations();
}

export function t(key) {
  return dictionary[key] || fallbackEn[key] || fallbackDa[key] || key;
}

export function tf(key, vars = {}) {
  let str = t(key);
  Object.entries(vars).forEach(([k, v]) => {
    str = str.replaceAll(`{${k}}`, String(v ?? ''));
  });
  return str;
}

export function getDomainLabel(domainKey) {
  const i18nKey = DOMAIN_I18N_KEYS[domainKey];
  return i18nKey ? t(i18nKey) : domainKey;
}

export function getDateLocale() {
  return getLanguageMeta(state.lang).dateLocale;
}

export function populateLanguageSelects() {
  const codes = [...new Set([...UI_LOCALE_CODES, ...(state.availableCatalogLangs || []), state.lang])];
  const selectIds = ['userLangSelect', 'settingsLangSelect', 'authPrefLang'];
  selectIds.forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = codes
      .map((code) => {
        const meta = getLanguageMeta(code);
        return `<option value="${meta.code}">${meta.flag} ${meta.name}</option>`;
      })
      .join('');
    sel.value = state.lang;
  });
}

export function applyTranslations() {
  document.documentElement.lang = state.lang;
  const langSel = document.getElementById('userLangSelect');
  if (langSel) langSel.value = state.lang;
  const settingsSel = document.getElementById('settingsLangSelect');
  if (settingsSel) settingsSel.value = state.lang;
  const authLangSel = document.getElementById('authPrefLang');
  if (authLangSel) authLangSel.value = state.lang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    if (el.id === 'csvFileNameDisplay') {
      const csvInput = document.getElementById('csvFileInput');
      if (csvInput?.files?.length) return;
    }
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    el.placeholder = t(key);
  });

  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    el.title = t(key);
  });

  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label');
    el.setAttribute('aria-label', t(key));
  });

  const authBtn = document.getElementById('authBtn');
  if (authBtn) authBtn.textContent = state.user ? t('btn_logout') : t('btn_login');

  const roleEl = document.getElementById('footerUserRole');
  if (roleEl) roleEl.textContent = t(`role_${state.role}`);

  if (!state.user) {
    state.userName = t('guest');
    state.userClassLabel = t('no_class');
    const nameEl = document.getElementById('footerUserName');
    const classEl = document.getElementById('footerUserClass');
    const titleEl = document.getElementById('footerUserTitle');
    if (nameEl) nameEl.textContent = t('guest');
    if (classEl) classEl.textContent = t('no_class');
    if (titleEl) titleEl.textContent = t('participant');
  } else if (state.enrolledClasses.length === 0) {
    state.userClassLabel = t('no_class');
    const classEl = document.getElementById('footerUserClass');
    if (classEl) classEl.textContent = t('no_class');
  }

  const titleEl = document.getElementById('authModalTitle');
  const submitEl = document.getElementById('authSubmitBtn');
  const toggleEl = document.getElementById('authToggleLink');
  if (titleEl && submitEl && toggleEl) {
    titleEl.textContent = state.isSignUpMode ? t('signup_title') : t('login_title');
    submitEl.textContent = state.isSignUpMode ? t('btn_create_profile') : t('btn_login');
    toggleEl.textContent = state.isSignUpMode ? t('link_has_account') : t('link_no_account');
  }
}
