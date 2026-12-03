import { state } from './state.js';

let dictionary = {};
let fallbackDa = {};

export async function loadTranslations(lang) {
  state.lang = lang || 'da';
  localStorage.setItem('ms_language', state.lang);

  if (Object.keys(fallbackDa).length === 0) {
    try {
      const resDa = await fetch('./locales/da.json');
      if (resDa.ok) fallbackDa = await resDa.json();
    } catch (e) {
      console.warn('Kunne ikke indlæse locales/da.json:', e);
    }
  }

  if (state.lang === 'da') {
    dictionary = fallbackDa;
  } else {
    try {
      const res = await fetch(`./locales/${state.lang}.json`);
      dictionary = res.ok ? await res.json() : fallbackDa;
    } catch (e) {
      dictionary = fallbackDa;
    }
  }

  applyTranslations();
}

export function t(key) {
  return dictionary[key] || fallbackDa[key] || key;
}

export function applyTranslations() {
  document.documentElement.lang = state.lang;
  const langSel = document.getElementById('userLangSelect');
  if (langSel) langSel.value = state.lang;
  const settingsSel = document.getElementById('settingsLangSelect');
  if (settingsSel) settingsSel.value = state.lang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });

  const authBtn = document.getElementById('authBtn');
  if (authBtn) authBtn.textContent = state.user ? t('btn_logout') : t('btn_login');

  const roleEl = document.getElementById('footerUserRole');
  if (roleEl) roleEl.textContent = t(`role_${state.role}`);

  if (!state.user) {
    const nameEl = document.getElementById('footerUserName');
    const classEl = document.getElementById('footerUserClass');
    const titleEl = document.getElementById('footerUserTitle');
    if (nameEl) nameEl.textContent = t('guest');
    if (classEl) classEl.textContent = t('no_class');
    if (titleEl) titleEl.textContent = t('participant');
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