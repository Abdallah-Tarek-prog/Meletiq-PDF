// Meletiq PDF website: theme toggle, mobile menu, screenshot tabs and gentle reveals.
(() => {
  const root = document.documentElement;

  // Theme: follow the system until the visitor picks one; remember the pick when storage is allowed.
  const toggle = document.querySelector('.theme-toggle');
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : systemDark.matches);
  const syncTheme = () => {
    const dark = isDark();
    toggle?.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} mode`);
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.content = dark ? '#191b1d' : '#ffffff';
    });
  };
  syncTheme();
  systemDark.addEventListener('change', syncTheme);
  toggle?.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    root.dataset.theme = next;
    syncTheme();
    try {
      localStorage.setItem('pdfy-theme', next);
    } catch (e) {
      /* private mode: the choice lasts for this page only */
    }
  });

  // Header border once the page scrolls.
  const header = document.querySelector('.header');
  const onScroll = () => header && (header.dataset.scrolled = String(window.scrollY > 4));
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  // Mobile menu.
  const menuButton = document.querySelector('.menu-toggle');
  const menu = document.getElementById('mobile-menu');
  const setMenu = (open) => {
    if (!menu || !menuButton) return;
    if (!open && menu.contains(document.activeElement)) menuButton.focus({ preventScroll: true });
    menu.dataset.open = String(open);
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  menuButton?.addEventListener('click', () => setMenu(menu?.dataset.open !== 'true'));
  menu?.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) setMenu(false);
  });
  document.addEventListener('click', (event) => {
    if (!header?.contains(event.target)) setMenu(false);
  });
  document.addEventListener('focusin', (event) => {
    if (!header?.contains(event.target)) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu?.dataset.open === 'true') {
      setMenu(false);
      menuButton?.focus();
    }
  });
  const mobile = window.matchMedia('(max-width: 1080px)');
  mobile.addEventListener('change', () => {
    if (mobile.matches) return;
    const restoreFocus = menu?.contains(document.activeElement) || document.activeElement === menuButton;
    setMenu(false);
    if (restoreFocus) document.querySelector('.nav a')?.focus();
  });

  // Screenshot tabs: one tab stop, arrow keys, Home and End. Both galleries remain available without JS.
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const select = (tab) => {
    tabs.forEach((other) => {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls') || '');
      if (panel) panel.hidden = !selected;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      let nextIndex;
      switch (event.key) {
        case 'ArrowRight': nextIndex = (index + 1) % tabs.length; break;
        case 'ArrowLeft': nextIndex = (index + tabs.length - 1) % tabs.length; break;
        case 'Home': nextIndex = 0; break;
        case 'End': nextIndex = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      const next = tabs[nextIndex];
      select(next);
      next.focus();
    });
  });
  if (tabs.length) select(tabs[0]);

  // Content starts visible; add a small entrance only when motion is allowed.
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    reveals.forEach((el) => observer.observe(el));
  }
})();
