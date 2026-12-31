// The feature guide: a short illustrated tour of what PDFy does that other PDF apps do not.
// It opens by itself the first time PDFy starts and once after each update, and any time from
// Settings or the More menu. The pictures are drawn with the page's own styles, so the guide
// weighs a few kilobytes and follows the interface theme. They move by sliding, growing and fading only,
// which the graphics card does alone, and stay still when Windows is set to show fewer animations.

import { getSettings, saveSettings } from '../core/settings';
import { h, icon } from './dom';

/** Raise this when the guide gains something new, so it opens once after the update. */
export const GUIDE_VERSION = '2026-12-31';

interface Slide { id: string; title: string; lead: string; points: string[]; keys?: string[]; isNew?: boolean; art: () => HTMLElement }

const el = (cls: string, ...kids: (Node | string | null)[]) => h('div', { class: cls }, ...kids);
const line = (w: number, cls = '') => h('span', { class: `ga-line ${cls}`, style: { width: `${w}%` } });
const page = (...kids: (Node | null)[]) => el('ga-page', ...kids);

/** Topics on the welcome page. Choosing one goes straight to it. */
const TOPICS: [string, string][] = [['Paste', 'paste'], ['Notes', 'markdown'], ['Equations', 'equations'], ['Dictionary', 'words'], ['Pen', 'pen'], ['Pages', 'pages'], ['Voice', 'notes'], ['Video', 'video'], ['Buttons', 'buttons'], ['AI agents', 'agents']];

const SLIDES: Slide[] = [
  {
    id: 'welcome', title: 'Welcome to Meletiq PDF', lead: 'A PDF editor for studying and note-taking. Here is what makes it different, in about three minutes. Or choose a topic under the picture.',
    points: ['Read, annotate and organise PDFs, with familiar keyboard shortcuts.', 'Paste screenshots and turn them light or dark to match your notes.', 'Markdown notes, equations, a dictionary with Arabic, and reading words from pictures.'],
    art: () => el('ga-art ga-welcome', el('ga-logo', h('img', { src: 'brand/app-icon.svg', width: 96, height: 96, alt: '' })), el('ga-chips', ...TOPICS.map(([t, id]) => h('button', { class: 'ga-chip', type: 'button', 'data-topic': id }, t)))),
  },
  {
    id: 'paste', title: 'Paste a screenshot, then flip its theme', lead: 'Copy anything on screen and press Ctrl+V. It lands on the page, and one click turns a dark screenshot light, or a light one dark.',
    points: ['Colours keep their meaning: blue stays blue, red stays red.', 'Photos inside the screenshot are left alone.', 'Hold “Compare” to see the original. Undo always brings it back.'],
    keys: ['Ctrl+V'],
    art: () => el('ga-art ga-row', el('ga-shot dark', line(70, 'hl'), line(90), line(55), el('ga-photo')), el('ga-arrow', icon('chevRight', 26)), el('ga-shot light', line(70, 'hl'), line(90), line(55), el('ga-photo'))),
  },
  {
    id: 'crop', title: 'Crop pasted pictures, and convert any area', lead: 'Select a pasted picture to crop it, rotate it, or change its theme. The theme still works after cropping.',
    points: ['Theme snip: drag over any part of a page to turn just that area light or dark.', 'Page theme converts whole pages, and the text stays searchable.', 'Paste with no document open and a new one is made around the picture.'],
    art: () => el('ga-art', page(line(60), line(80), el('ga-crop', el('ga-shot dark small', line(80, 'hl'), line(60))), line(70))),
  },
  {
    id: 'markdown', title: 'Formatted notes with Markdown', lead: 'Choose Markdown on the Edit toolbar, then click the page. Edit formatted text directly and choose Done to read the finished note.',
    points: ['Use the toolbar for bold, italic, colours, headings, bullets and numbered lists.', 'Import a .md file, or choose Source for Markdown, tables, callouts and equations. Double-click a note to edit again.', 'Pick a look, or make your own, under Note themes. Notes print as sharp text.'],
    keys: ['Ctrl+Shift+M'],
    art: () => el('ga-art ga-row', el('ga-md raw', h('code', null, '# Key idea'), h('code', null, 'Energy is **conserved**'), h('code', null, '- [x] Read chapter 2'), h('code', null, '> [!tip] Remember')),
      el('ga-arrow', icon('chevRight', 26)),
      el('ga-md done', h('strong', { class: 'ga-h' }, 'Key idea'), h('span', null, 'Energy is ', h('b', null, 'conserved')), h('span', { class: 'ga-task' }, '☑ Read chapter 2'), h('span', { class: 'ga-callout' }, 'Remember'))),
  },
  {
    id: 'equations', title: 'Equations with a live preview', lead: 'Type LaTeX and watch it appear as you type. It lands on the page as an object you can move and resize.',
    points: ['A palette of symbols for when you do not remember the command.', 'Saved as sharp vector drawing, and still editable after reopening.'],
    keys: ['Ctrl+Shift+E'],
    art: () => el('ga-art ga-row', el('ga-md raw', h('code', null, '\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}')), el('ga-arrow', icon('chevRight', 26)),
      el('ga-eq', h('span', null, 'x = '), h('span', { class: 'ga-frac' }, h('span', null, '−b ± √(b²−4ac)'), h('span', null, '2a')))),
  },
  {
    id: 'words', title: 'Look up words, and read words from pictures', lead: 'Turn on Word lookup, then double-click any word: meanings, UK and US pronunciation, and Arabic.',
    points: ['Cambridge, Oxford and Longman pages appear inside the pop-up when you are online.', 'Read picture: drag over a screenshot or scan. Its words become real text you can select, copy and find with Ctrl+F.', 'Nothing is drawn on the page, so nothing is left behind.'],
    art: () => el('ga-art', page(line(70), h('span', { class: 'ga-word' }, 'resilient'), line(85), line(50)), el('ga-pop', h('strong', null, 'resilient'), h('small', null, 'UK /rɪˈzɪl.i.ənt/'), h('span', null, 'able to recover quickly'), h('span', { class: 'ga-ar', dir: 'rtl' }, 'مَرِن'))),
  },
  {
    id: 'pen', title: 'Made for a pen and a graphics tablet', lead: 'Each pen colour keeps its own thickness and opacity, so a thin black pen and a thick yellow marker are one click apart.',
    points: ['Choose the pointer: cross, dot, a ring the size of the pen, or hidden.', 'The pen’s side button and eraser end can erase, select or move the page.', 'Hold Shift while writing for a straight line. “Only the pen draws” keeps the mouse for moving.'],
    keys: ['I', 'M', 'E'],
    art: () => el('ga-art ga-row', el('ga-swatches', ...[['#111', 2], ['#d92d20', 3], ['#ffd400', 10], ['#1a56db', 4]].map(([c, w]) => el('ga-sw', h('span', { class: 'ga-dot', style: { background: String(c) } }), h('span', { class: 'ga-stroke', style: { background: String(c), height: `${w}px`, opacity: c === '#ffd400' ? '0.6' : '1' } })))),
      el('ga-cursors', ...['cross', 'dot', 'ring'].map(k => h('span', { class: `ga-cur ${k}` })))),
  },
  {
    id: 'move', title: 'Move around freely', lead: 'Pinch the touchpad, or hold Ctrl and turn the wheel, to zoom right where the pointer is.',
    points: ['Hold the mouse wheel down and move to scroll, or click it once and click again to stop. Hold Space and drag to pan.', 'On a touch screen, one finger moves and two fingers zoom.', 'In Settings, the mouse wheel can zoom without Ctrl.'],
    art: () => el('ga-art', el('ga-zoom', page(line(70), line(85), line(60)), el('ga-pinch', h('span', null), h('span', null)))),
  },
  {
    id: 'pages', title: 'Arrange pages full screen, and start new documents', lead: 'The Pages button opens every page large. Tick pages to rotate, delete or extract them, and drag to reorder.',
    points: ['The round + inserts a PDF, a picture or new pages.', 'Create document makes blank, lined, grid, dotted, graph, Cornell or music paper, in any size.', 'The + beside the document tabs opens a file or creates a document.'],
    art: () => el('ga-art ga-grid', ...Array.from({ length: 6 }, (_, i) => el(`ga-thumb${i === 1 || i === 4 ? ' on' : ''}`, line(70), line(85), line(50))), el('ga-fab', icon('plus', 18))),
  },
  {
    id: 'notes', title: 'Voice notes and bookmarks', lead: 'Record a voice note and pin it to the page. Click it later to play it, skip through it, change the speed or save it.',
    points: ['Voice notes are saved inside the PDF and play again after reopening.', 'Ctrl+B bookmarks the page you are on. The ribbon beside the page number shows it.', 'Bookmarks are saved in the PDF, so other apps show them too.'],
    keys: ['Ctrl+B', 'Ctrl+Shift+B'],
    art: () => el('ga-art ga-row', el('ga-player', h('span', { class: 'ga-play' }, icon('play', 14)), h('span', { class: 'ga-bar' }, h('span', null)), h('small', null, '0:04 / 0:12')),
      page(el('ga-ribbon'), line(70), line(85), line(60))),
  },
  {
    id: 'video', title: 'Explain it on video', lead: 'Insert, then Video note: record yourself, or record the screen while you talk. Watch it back, then click the page to pin it.',
    points: ['The video is saved inside the PDF, about 9 MB for each minute.', 'Click the pin to watch it here. Other PDF apps list it as an attached file.', 'Pause while recording, or record again, before you keep it.'],
    isNew: true,
    art: () => el('ga-art', el('ga-cam', el('ga-face', h('span', null), h('span', null)), el('ga-rec', h('span', null), 'REC'), el('ga-wave', ...Array.from({ length: 9 }, () => h('span', null)))), el('ga-pin', icon('video', 16), 'Pinned to page 3')),
  },
  {
    id: 'buttons', title: 'Buttons, and pages that do things', lead: 'Add a button that plays a note, jumps to a page, opens a website or shows a message. Or choose what happens when a page opens.',
    points: ['Find both under Insert and Forms. Press the button in Read; double-click it in Edit to change it.', 'A page waits half a second before it acts, so scrolling past sets nothing off.', 'Scripts run only in PDFs you saved on this PC. Other files ask first, and Settings can turn them off.'],
    isNew: true,
    art: () => el('ga-art ga-row', page(line(72), line(88), el('ga-press', 'Watch the explanation'), line(60)), el('ga-burst', icon('play', 26), h('span', null), h('span', null)), el('ga-hand', icon('hand', 18))),
  },
  {
    id: 'agents', title: 'Let an AI agent add explanations', lead: 'Ask Claude, or another agent on this PC, to explain a page. Its notes and buttons appear in the open PDF as it works.',
    points: ['Off until you turn on AI agents in Settings, General and help. The setup line to copy is there too.', 'Only buttons, pins and sticky notes show an Agent label. You can undo each change separately.', 'It works only on this PC and in your own Windows account.'],
    isNew: true,
    art: () => el('ga-art', el('ga-ask', 'Explain this page with a button'), page(line(70), line(86), el('ga-agent', h('small', null, 'Agent'), line(92), line(74)), line(58))),
  },
  {
    id: 'desk', title: 'Pick up where you left off', lead: 'Your tabs come back in the same order after a restart, at the same page and zoom.',
    points: ['Temporary ink (Ctrl+I) is for pointing things out. It is never saved.', 'The eraser can take whole strokes or only the part it touches.', 'Ctrl+Tab goes to the last tab you used, like Alt+Tab.'],
    keys: ['Ctrl+I', 'Ctrl+Tab'], isNew: true,
    art: () => el('ga-art', el('ga-tabs', ...['Physics', 'Exam', 'Notes'].map(n => h('span', null, n))), page(line(70), line(84), el('ga-ink'), line(66))),
  },
  {
    id: 'home', title: 'Collections and recently closed', lead: 'The house button beside the tabs opens Home: your recent files, the documents you closed this week, and your collections.',
    points: ['Put PDFs into collections, such as one per subject. Only a link is kept, never a copy.', 'Recently closed documents reopen at the page you left, for 7 days.', 'Ctrl+Shift+T reopens the last one you closed.'],
    keys: ['Ctrl+Shift+T'],
    art: () => el('ga-art ga-home', el('ga-nav', ...[['#4f8cf7', 'Physics'], ['#e5534b', 'Exams'], ['#3fb27f', 'Reading']].map(([c, n]) => el('ga-coll', h('span', { class: 'ga-cdot', style: { background: c } }), n))),
      el('ga-list', ...['Chapter 3.pdf', 'Past paper 2025.pdf', 'Lecture notes.pdf'].map(n => el('ga-file', icon('file', 13), n)))),
  },
  {
    id: 'keys', title: 'Every tool is one search away', lead: 'Press Ctrl+K and type what you want to do. The shortcuts are Xodo’s, and F1 lists them all and lets you change any.',
    points: ['Ctrl+E opens the Edit tools. Escape goes back to reading.', 'This guide is in Settings, under General and help.'],
    keys: ['Ctrl+K', 'F1', 'Ctrl+E'],
    art: () => el('ga-art', el('ga-search', icon('search', 15), h('span', null, 'compress')), el('ga-results', el('ga-res on', icon('compress', 14), 'Compress'), el('ga-res', icon('toImage', 14), 'To images'), el('ga-res', icon('ocr', 14), 'OCR'))),
  },
];

let showing = false;

/** Opens the guide. Resolves when it is closed. */
export function showGuide(startAt = 0): Promise<void> {
  if (showing) return Promise.resolve();
  showing = true;
  saveSettings({ guideSeen: GUIDE_VERSION });
  return new Promise(resolve => {
    let at = Math.max(0, Math.min(SLIDES.length - 1, startAt));
    const stage = el('guide-stage');
    const dots = el('guide-dots');
    const back = h('button', { class: 'btn', onclick: () => go(at - 1) }, 'Back');
    const next = h('button', { class: 'btn primary', onclick: () => (at === SLIDES.length - 1 ? close() : go(at + 1)) }, 'Next');
    const panel = h('div', { class: 'guide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Feature guide' },
      h('button', { class: 'icon-btn guide-close', title: 'Close (Escape)', 'aria-label': 'Close the guide', onclick: () => close() }, icon('close', 16)),
      stage,
      h('div', { class: 'guide-foot' }, dots, h('div', { class: 'guide-nav' }, h('button', { class: 'btn guide-skip', onclick: () => close() }, 'Skip'), back, next)));
    const overlay = h('div', { class: 'overlay-bg guide-bg', onpointerdown: (e: Event) => { if (e.target === overlay) close(); } }, panel);
    SLIDES.forEach((s, i) => dots.append(h('button', { class: 'guide-dot', title: s.title, 'aria-label': `${i + 1}: ${s.title}`, onclick: () => go(i) })));

    function go(i: number) {
      at = Math.max(0, Math.min(SLIDES.length - 1, i));
      const s = SLIDES[at];
      stage.replaceChildren(el('guide-slide',
        el('guide-visual', s.art()),
        el('guide-text',
          h('div', { class: 'guide-step' }, `${at + 1} of ${SLIDES.length}`, s.isNew ? h('span', { class: 'guide-new' }, 'New') : null),
          h('h2', null, s.title),
          h('p', { class: 'guide-lead' }, s.lead),
          h('ul', null, ...s.points.map(p => h('li', null, p))),
          s.keys ? el('guide-keys', ...s.keys.map(k => h('span', { class: 'guide-key' }, ...k.split('+').flatMap((part, j) => [j ? '+' : null, h('kbd', null, part)]).filter(Boolean) as Node[]))) : null)));
      for (const chip of stage.querySelectorAll<HTMLElement>('[data-topic]')) chip.addEventListener('click', () => go(SLIDES.findIndex(x => x.id === chip.dataset.topic)));
      dots.querySelectorAll('.guide-dot').forEach((d, j) => d.classList.toggle('on', j === at));
      back.disabled = at === 0;
      next.textContent = at === SLIDES.length - 1 ? 'Start using Meletiq PDF' : 'Next';
      next.focus();
    }
    const key = (e: KeyboardEvent) => {
      if (overlay !== [...document.querySelectorAll('.overlay-bg')].pop()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(at + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(at - 1); }
    };
    function close() {
      overlay.remove();
      document.removeEventListener('keydown', key, true);
      showing = false;
      resolve();
    }
    document.addEventListener('keydown', key, true);
    document.body.append(overlay);
    go(at);
  });
}

/** The first start, or the first start after an update that changed the guide: show it once. */
export async function maybeShowGuide() {
  const automated = navigator.webdriver || /Headless/i.test(navigator.userAgent) || new URLSearchParams(location.search).has('test');
  if (automated || getSettings().guideSeen === GUIDE_VERSION) return;
  // Wait for anything already asking a question, such as recovering unsaved work.
  for (let i = 0; i < 600 && document.querySelector('.overlay-bg'); i++) await new Promise(r => setTimeout(r, 500));
  await showGuide();
}
