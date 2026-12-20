/* The page reads fully without scripting. This file adds sign-in state, copy buttons, fade-ups and two small pointer effects. */
(function () {
  'use strict';

  function setupAccountLinks() {
    const account = window.CitebaseSession;
    if (!account) return;
    const accountLinks = Array.from(document.querySelectorAll('[data-account-link]'), link => ({
      link, label: link.querySelector('[data-account-label]'), start: link.getAttribute('href')
    }));
    accountLinks.forEach(item => { item.signedOutLabel = item.label.textContent; });
    const hosted = accountLinks[0].start === account.start;
    const dashboardRoutes = document.querySelectorAll('[data-account-route]');
    const hint = document.querySelector('[data-signin-hint]');
    const signedOutHint = hint.textContent;
    let checking = null;
    function showAccount(signedIn) {
      for (const item of accountLinks) {
        item.link.setAttribute('href', signedIn ? 'app/' : item.start);
        item.label.textContent = signedIn ? 'Dashboard' : item.signedOutLabel;
      }
      for (const link of dashboardRoutes) link.setAttribute('href', signedIn ? 'app/' : accountLinks[0].start);
      hint.textContent = signedIn ? 'Your Apify account is connected.' : signedOutHint;
      return signedIn;
    }
    function checkAccount() {
      if (!hosted) return Promise.resolve(showAccount(Boolean(account.stored('cb.t'))));
      if (!checking) checking = account.request('status').then(result => showAccount(result.signedIn))
        .catch(() => null).finally(() => { checking = null; });
      return checking;
    }
    // Let a pre-upgrade tab finish moving its existing sign-in before following the CTA.
    for (const link of document.querySelectorAll('[data-account-link], [data-account-route]')) link.addEventListener('click', async event => {
      if (!hosted || !account.stored('cb.t') && !account.stored('cb.r')
          || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      location.assign(await checkAccount() ? 'app/' : accountLinks[0].start);
    });
    window.addEventListener('pageshow', event => { if (event.persisted) checkAccount(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAccount(); });
    account.onChange(checkAccount);
    checkAccount();
  }
  setupAccountLinks();

  // A link to the setup section opens its closed steps.
  function openSetupFromHash() {
    if (location.hash !== '#install') return;
    const setup = document.querySelector('#install .setup');
    if (setup) setup.open = true;
  }
  openSetupFromHash();
  window.addEventListener('hashchange', openSetupFromHash);

  // Fade each block up once as it scrolls into view, and fill the bars once.
  // Without the observer, or with reduced motion, everything stays in place and visible.
  const blocks = document.querySelectorAll('.reveal');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if ('IntersectionObserver' in window && !reduce && blocks.length) {
    document.documentElement.classList.add('anim');
    const seen = new IntersectionObserver(function (entries) {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        seen.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    blocks.forEach(block => seen.observe(block));
  }

  // The top bar gets a soft shadow once the page has moved.
  const bar = document.querySelector('.top');
  let queued = false;
  function markScrolled() { queued = false; bar.classList.toggle('scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(markScrolled); } }, { passive: true });
  markScrolled();

  // A soft light follows the pointer across each feature card.
  for (const card of document.querySelectorAll('.feat')) card.addEventListener('pointermove', event => {
    const box = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${event.clientX - box.left}px`);
    card.style.setProperty('--my', `${event.clientY - box.top}px`);
  });

  for (const button of document.querySelectorAll('[data-copy]')) {
    const code = document.getElementById(button.dataset.copy);
    const status = button.closest('.code-box').nextElementSibling;
    button.hidden = false;
    button.addEventListener('click', async function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(code.textContent);
          status.textContent = 'Copied to clipboard.';
          return;
        } catch {
          // A browser may disable the clipboard or deny access. Leave the exact text selectable.
        }
      }
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = 'Text selected. Use your device’s Copy command.';
      } else {
        status.textContent = 'Select the text and use your device’s Copy command.';
      }
    });
  }
})();
