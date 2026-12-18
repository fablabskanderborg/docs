/* ============================================================================
   WCAG 2.1 AA FOKUSSTYRING I MODALER (Focus Trap + Return Focus + aria-hidden)
   ============================================================================ */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

const openStack = []; // [{ modal, opener }]

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null && isVisible(el)
  );
}

function handleModalOpened(modal) {
  if (openStack.some((item) => item.modal === modal)) return;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  openStack.push({ modal, opener });
  modal.setAttribute('aria-hidden', 'false');

  requestAnimationFrame(() => {
    if (!isVisible(modal)) return;
    const focusables = getFocusableElements(modal);
    if (focusables.length > 0) {
      focusables[0].focus({ preventScroll: true });
    } else {
      if (!modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1');
      modal.focus({ preventScroll: true });
    }
  });
}

function handleModalClosed(modal) {
  const idx = openStack.findIndex((item) => item.modal === modal);
  if (idx === -1) return;
  const [removed] = openStack.splice(idx, 1);
  modal.setAttribute('aria-hidden', 'true');

  if (openStack.length > 0) {
    const top = openStack[openStack.length - 1].modal;
    const focusables = getFocusableElements(top);
    if (focusables.length > 0) focusables[0].focus({ preventScroll: true });
  } else if (removed.opener && removed.opener.isConnected && isVisible(removed.opener)) {
    removed.opener.focus({ preventScroll: true });
  }
}

function observeModal(modal) {
  if (!modal || modal.dataset.wcagObserved) return;
  modal.dataset.wcagObserved = 'true';
  modal.setAttribute('aria-hidden', isVisible(modal) ? 'false' : 'true');

  const obs = new MutationObserver(() => {
    if (isVisible(modal)) handleModalOpened(modal);
    else handleModalClosed(modal);
  });
  obs.observe(modal, { attributes: true, attributeFilter: ['style', 'class'] });

  if (isVisible(modal)) handleModalOpened(modal);
}

export function initModalFocusManagement() {
  document.querySelectorAll('[role="dialog"]').forEach(observeModal);

  const bodyObserver = new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) {
          if (node.getAttribute('role') === 'dialog') observeModal(node);
          node.querySelectorAll?.('[role="dialog"]').forEach(observeModal);
        }
      });
    });
  });
  bodyObserver.observe(document.body, { childList: true, subtree: true });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || openStack.length === 0) return;
    const topModal = openStack[openStack.length - 1].modal;
    if (!isVisible(topModal)) return;

    const focusables = getFocusableElements(topModal);
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (e.shiftKey) {
      if (active === first || !topModal.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !topModal.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  });
}
