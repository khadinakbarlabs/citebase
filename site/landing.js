/* The page reads fully without scripting. This file adds sign-in state, the top bar behaviour, copy buttons, fade-ups, counting numbers and small pointer effects. */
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


  // Fade each block up once as it scrolls into view, and fill the bars once.
  // Without the observer, or with reduced motion, everything stays in place and visible.
  const COUNT_MS = 900;
  function countUp(el) {
    const parts = /^(\d+)(.*)$/.exec(el.textContent.trim());
    if (!parts) return;
    const end = Number(parts[1]);
    const began = performance.now();
    function step(now) {
      const done = Math.min(1, (now - began) / COUNT_MS);
      el.textContent = Math.round(end * (1 - Math.pow(1 - done, 3))) + parts[2];
      if (done < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  const blocks = document.querySelectorAll('.reveal');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if ('IntersectionObserver' in window && !reduce && blocks.length) {
    document.documentElement.classList.add('anim');
    const seen = new IntersectionObserver(function (entries) {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        entry.target.querySelectorAll('.rank b, .bars b').forEach(countUp);
        seen.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    blocks.forEach(block => seen.observe(block));
  }

  // Top bar: glass once the page has moved, reading progress, and the section in view marked in the menu.
  const bar = document.querySelector('.top');
  const nav = bar.querySelector('nav');
  const navLinks = Array.from(nav.querySelectorAll('a[href^="#"]'));
  const targets = navLinks.map(link => document.getElementById(link.hash.slice(1)));
  const marker = document.createElement('span');
  marker.className = 'nav-ind';
  marker.setAttribute('aria-hidden', 'true');
  nav.append(marker);
  let current;
  function markCurrent() {
    let link = null;
    let nearest = -Infinity;
    targets.forEach((target, index) => {
      const top = target.getBoundingClientRect().top;
      if (top <= 160 && top > nearest) { nearest = top; link = navLinks[index]; }
    });
    if (link === current) return;
    current = link;
    for (const item of navLinks) item === link ? item.setAttribute('aria-current', 'true') : item.removeAttribute('aria-current');
    if (link) {
      nav.style.setProperty('--ix', `${link.offsetLeft}px`);
      nav.style.setProperty('--iw', `${link.offsetWidth}px`);
    }
    nav.style.setProperty('--io', link ? '1' : '0');
  }
  let queued = false;
  function markScrolled() {
    queued = false;
    const room = document.documentElement.scrollHeight - window.innerHeight;
    bar.classList.toggle('scrolled', window.scrollY > 8);
    bar.style.setProperty('--p', room > 0 ? Math.min(1, window.scrollY / room).toFixed(4) : '0');
    markCurrent();
  }
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(markScrolled); } }, { passive: true });
  window.addEventListener('resize', () => { current = undefined; markScrolled(); });
  markScrolled();

  // Phone menu: the same links open as a panel under the bar.
  const menuButton = bar.querySelector('.menu-btn');
  function setMenu(open) {
    bar.classList.toggle('open', open);
    menuButton.setAttribute('aria-expanded', String(open));
  }
  bar.classList.add('menu');
  menuButton.hidden = false;
  menuButton.addEventListener('click', () => setMenu(!bar.classList.contains('open')));
  nav.addEventListener('click', event => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') setMenu(false); });

  // With a mouse and motion allowed: a light follows the pointer behind the hero and the product window leans toward it.
  const backdrop = document.querySelector('.backdrop');
  const productWindow = document.querySelector('.stage .window');
  if (!reduce && window.matchMedia('(pointer: fine)').matches) {
    productWindow.addEventListener('animationend', event => { if (event.target === productWindow) productWindow.classList.add('settled'); });
    let pointerX = 0;
    let pointerY = 0;
    let pointerQueued = false;
    function followPointer() {
      pointerQueued = false;
      const area = backdrop.getBoundingClientRect();
      backdrop.style.setProperty('--sx', `${pointerX - area.left}px`);
      backdrop.style.setProperty('--sy', `${pointerY - area.top}px`);
      backdrop.style.setProperty('--so', pointerY < area.bottom ? '1' : '0');
      const frame = productWindow.getBoundingClientRect();
      const dx = (pointerX - frame.left) / frame.width - 0.5;
      const dy = (pointerY - frame.top) / frame.height - 0.5;
      const near = Math.abs(dx) < 0.6 && Math.abs(dy) < 0.6;
      productWindow.style.setProperty('--ry', `${near ? (dx * 4).toFixed(2) : 0}deg`);
      productWindow.style.setProperty('--rx', `${near ? (-dy * 3).toFixed(2) : 0}deg`);
    }
    window.addEventListener('pointermove', event => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!pointerQueued) { pointerQueued = true; requestAnimationFrame(followPointer); }
    }, { passive: true });
  }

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
