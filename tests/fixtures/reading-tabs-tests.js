// Arrows on the tab bar, coloured Contents, bars that must go away after a right-click, and Read aloud
// with the natural voice (the Windows app is stood in for, so nothing is downloaded or played for real).
const app = window.__pdfy;
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m); };
const until = async (fn, ms = 6000, what = 'condition') => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`Timed out waiting for ${what}`); };
const closeAll = async () => { app.stopReading(); app.tools.cancel(); for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } };
const load = async name => { const r = await fetch(`/fixtures/${name}`); await app.openFile(new File([await r.blob()], name, { type: 'application/pdf' })); await until(() => [...app.viewer.views.values()].some(v => v.textHost.querySelector('span')), 8000, `${name} text`); return app.session; };
const mouse = (type, x, y, extra = {}) => window.__cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
const click = async (x, y, button = 'left') => { const buttons = button === 'right' ? 2 : 1; await mouse('mouseMoved', x, y, { button: 'none', buttons: 0 }); await mouse('mousePressed', x, y, { button, buttons }); await mouse('mouseReleased', x, y, { button }); await wait(60); };
const drag = async (x0, y0, x1, y1) => { await mouse('mouseMoved', x0, y0, { button: 'none', buttons: 0 }); await mouse('mousePressed', x0, y0); for (let i = 1; i <= 6; i++) await mouse('mouseMoved', x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * i / 6); await mouse('mouseReleased', x1, y1); await wait(60); };
const middle = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
const span = text => [...app.viewer.scroller.querySelectorAll('.textLayer span')].find(s => s.textContent.includes(text));
const menuItem = label => [...document.querySelectorAll('.ctx-item')].find(b => b.querySelector('.ctx-label').textContent === label);
async function test(name, run) {
  console.log('TEST', name); const t0 = performance.now();
  try { await run(); results.push({ name, ok: true, ms: Math.round(performance.now() - t0) }); } catch (e) { results.push({ name, ok: false, error: String(e.stack ?? e) }); }
  finally { app.stopReading(); document.querySelectorAll('.overlay-bg, .ctx-menu, .toast').forEach(e => e.remove()); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, heapMB: 0, results }) });
}

await test('Arrows on the tab bar slide hidden files into sight and never change the open file', async () => {
  await closeAll();
  const bar = document.querySelector('.pane-tabbar[data-pane="0"]'), arrows = bar.querySelector('.tab-arrows'), strip = bar.querySelector('.doc-tabs'), [back, next] = arrows.children;
  await load('form.pdf'); await load('normal.pdf'); await load('reading.pdf');
  ok(arrows.hidden, 'arrows are shown although three files fit');
  const order = [...document.querySelectorAll('.doc-tab .name')].map(e => e.textContent), at = () => order.indexOf(app.session.name);
  app.activate(app.sessions[0]);
  try {
    bar.style.maxWidth = '330px'; await until(() => !arrows.hidden, 2000, 'arrows in a narrow bar');
    ok(back.disabled && !next.disabled, 'the wrong arrow is off at the start');
    for (let i = 0; i < 6 && !next.disabled; i++) { await click(...middle(next)); await wait(500); }
    ok(next.disabled && !back.disabled && strip.scrollLeft > 0, 'the strip did not slide to its end');
    ok(at() === 0, `an arrow opened ${app.session.name}`);
  } finally { bar.style.maxWidth = ''; }
  await until(() => arrows.hidden, 2000, 'arrows to go away');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', code: 'PageDown', ctrlKey: true, bubbles: true, cancelable: true }));
  ok(at() === 1, 'Ctrl+Page Down did not go to the next file');
});

await test('Each side of a split view has its own arrows', async () => {
  await closeAll(); await load('form.pdf'); await load('normal.pdf'); await load('reading.pdf');
  app.toggleSplitView(); await wait(200);
  try {
    const files = p => app.sessions.filter(s => (app.paneOf.get(s) ?? 0) === p), bar = p => document.querySelector(`.pane-tabbar[data-pane="${p}"]`), arrows = p => bar(p).querySelector('.tab-arrows');
    while (files(1).length > 1) app.moveSessionToPane(files(1)[0], 0);
    if (!files(1).length) app.moveSessionToPane(app.sessions[2], 1);
    bar(0).style.maxWidth = '260px'; await until(() => !arrows(0).hidden, 2000, 'arrows on the left side');
    ok(files(1).length === 1 && arrows(1).hidden, "the right side has one file, so it should have no arrows");
    const open = app.panes.map(p => p.session), [back, next] = arrows(0).children;
    await click(...middle(next.disabled ? back : next)); await wait(500);
    ok(app.panes.every((p, i) => p.session === open[i]), 'an arrow changed the open file on one side');
  } finally { document.querySelector('.pane-tabbar[data-pane="0"]').style.maxWidth = ''; app.toggleSplitView(); await wait(150); }
});

await test('Contents: one colour per chapter, kept by its sections; quick switching never mixes two files', async () => {
  await closeAll(); await load('structure.pdf'); await load('reading.pdf');
  app.panels.show('outline');
  await until(() => document.querySelectorAll('.tree-row').length === 19, 4000, 'the contents');
  const row = t => [...document.querySelectorAll('.tree-link')].find(b => b.textContent === t);
  const colour = t => getComputedStyle(row(t)).getPropertyValue('--toc').trim();
  const heads = ['Chapter 1: The heart', 'Chapter 2: The lungs', 'Chapter 3: The kidneys', 'Glossary', 'Index'].map(colour);
  ok(heads.every(Boolean) && new Set(heads).size === 5, `chapter colours ${heads}`);
  ok(colour('Left ventricle') === heads[0] && colour('Alveoli') === heads[1], 'a section does not carry its chapter colour');
  // Readable on every interface theme: the text against the row behind it.
  const rgb = c => { const x = new OffscreenCanvas(1, 1).getContext('2d'); return css => { x.clearRect(0, 0, 1, 1); for (const v of [].concat(css)) { x.fillStyle = v; x.fillRect(0, 0, 1, 1); } return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); }; };
  const paint = rgb(), lum = c => { const [r, g, b] = c.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const start = document.documentElement.dataset.uiTheme, bad = [];
  for (const card of ['graphite', ...new Set([...document.styleSheets].flatMap(s => [...s.cssRules]).flatMap(r => [...(r.selectorText ?? '').matchAll(/data-ui-theme="?([\w-]+)"?/g)].map(m => m[1])))]) {
    window.__api.applyUiTheme(card); await wait(260);
    const panel = getComputedStyle(document.querySelector('.panels, .side') ?? document.body).backgroundColor;
    for (const b of document.querySelectorAll('.tree-link')) {
      const back = lum(paint([panel, getComputedStyle(b.parentElement).backgroundColor])), front = lum(paint(getComputedStyle(b).color));
      const ratio = (Math.max(back, front) + .05) / (Math.min(back, front) + .05);
      if (ratio < 4.5) bad.push(`${card} ${b.textContent} ${ratio.toFixed(1)}`);
    }
  }
  window.__api.applyUiTheme(start);
  ok(!bad.length, `hard to read: ${bad.slice(0, 6).join('; ')} (${bad.length})`);
  for (let i = 0; i < 5; i++) app.stepTab(1); // Ends on the other file, without waiting in between.
  await wait(600);
  const titles = [...document.querySelectorAll('.tree-link')].map(b => b.textContent);
  ok(titles.length === 3 && titles[0] === 'Chapter one', `contents of two files mixed: ${titles}`);
  app.panels.show('outline');
});

await test('Highlight from the right-click menu or the quick bar leaves no bar behind', async () => {
  await closeAll(); const s = await load('reading.pdf'); app.setMode('view');
  const bars = () => ({ quick: !document.querySelector('.sel-bar').hidden, menu: !!document.querySelector('.ctx-menu'), style: getComputedStyle(document.querySelector('.style-bar')).display !== 'none' });
  const clean = what => { const b = bars(); ok(!b.quick && !b.menu && !b.style, `${what} left ${JSON.stringify(b)}`); ok(app.tools.tool === 'hand' && document.querySelector('.tb-btn[data-label="Pan"]').classList.contains('active'), `${what} changed the tool`); };
  const select = async () => { const r = span('The heart is a muscular').getBoundingClientRect(); await drag(r.left + 4, r.top + r.height / 2, r.left + r.width * .6, r.top + r.height / 2); return [r.left + 60, r.top + r.height / 2]; };
  for (const [label, kind] of [['Highlight', 'highlight'], ['Underline', 'underline'], ['Strikeout', 'strikeout']]) {
    const at = await select(); await click(...at, 'right');
    const b = bars(); ok(b.menu && !b.quick, `right-click shows ${JSON.stringify(b)}`);
    await click(...middle(menuItem(label))); await wait(150);
    ok(s.pages[0].annots.at(-1)?.kind === kind, `${label} marked nothing`); clean(`${label} in the menu`);
    s.undo(); await wait(80);
  }
  for (const label of ['Highlight', 'Underline', 'Strikeout', 'Squiggly', 'Mark for redaction']) {
    await select(); ok(bars().quick, 'the quick bar did not appear');
    await click(...middle(document.querySelector(`.sel-bar [aria-label="${label}"]`))); await wait(150);
    ok(s.pages[0].annots.length === 1, `${label} marked nothing`); clean(`${label} on the quick bar`);
    s.undo(); await wait(80);
  }
});

// ---- Read aloud ----

/** Stands in for the Windows app: answers voice messages, and gives short quiet recordings back. */
const sent = [];
const host = { installed: true, downloading: false, total: 95e6, done: 0, error: null };
const reply = m => window.__naturalVoice.onVoiceMessage(m);
const tell = () => reply({ type: 'voice-state', ...host });
const wav = ms => { const n = 24 * ms, b = new Uint8Array(44 + n * 2), d = new DataView(b.buffer), put = (o, t) => [...t].forEach((c, i) => { b[o + i] = c.charCodeAt(0); }); put(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); put(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 24000, true); d.setUint32(28, 48000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); put(36, 'data'); d.setUint32(40, n * 2, true); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s); };
let length = 250;
window.chrome ??= {};
const webview = { postMessage(m) { sent.push(m); if (m.type === 'voice-speak') setTimeout(() => reply({ type: 'voice-audio', id: m.id, audio: wav(length) }), 20); }, addEventListener() {} };
const withHost = async run => { const had = window.chrome.webview; window.chrome.webview = webview; sent.length = 0; tell(); try { await run(); } finally { app.stopReading(); window.chrome.webview = had; reply({ type: 'voice-state', ...host, installed: false }); } };
const { saveSettings } = window.__ownerBatch;
const reader = () => app.speech.reader;
const bar = document.querySelector('.speech-bar');

await test('Reads whole sentences in order, joins split words and skips headers, page numbers and footnote marks', () => withHost(async () => {
  await closeAll(); await load('reading.pdf'); saveSettings({ readVoice: 'af_heart', readSpeed: 1 }); length = 30;
  const heard = [], pages = [], follow = app.followReading.bind(app);
  app.followReading = (now, before, jumped) => { if (now) { heard.push(now.text); pages.push(app.session.pages.indexOf(now.page) + 1); } follow(now, before, jumped); };
  try { await app.readAloud(); } finally { delete app.followReading; }
  const want = ['Physiology notes, spring term', 'Chapter 1: The heart', 'The heart is a muscular pump.', 'It moves about 5 L of blood every minute at rest, and Dr. Harvey described its circulation in 1628.', 'Each beat has two phases, called systole and diastole.',
    'Valves', 'The left column comes first.', 'It has two sentences in it.', 'The right column comes second.', 'It ends the page.', 'Chapter 2: The lungs', 'Air reaches the alveoli through the bronchi.', 'Chapter 3: The kidneys', 'Each kidney holds about a million nephrons.'];
  ok(JSON.stringify(heard) === JSON.stringify(want), `heard ${JSON.stringify(heard)}`);
  ok(pages.at(-1) === 5 && app.viewer.current >= 3, `ended on page ${pages.at(-1)}, showing ${app.viewer.current + 1}`);
  const speaks = sent.filter(m => m.type === 'voice-speak');
  ok(speaks.length === want.length && speaks.every(m => m.voice === 'af_heart' && m.tokens.length > 4 && m.tokens.length <= 510 && m.tokens.every(t => t > 0 && t < 178)), 'the voice was sent something it cannot say');
  ok(bar.hidden && !document.querySelector('.reading-now'), 'the bar or the mark stayed after the end');
}));

await test('Pause, next, back, voice and speed work while reading, and the sentence is marked on the page', () => withHost(async () => {
  await closeAll(); await load('reading.pdf'); length = 1500; saveSettings({ readSpeed: 1 });
  const reading = app.readAloud();
  await until(() => reader().phase === 'playing', 5000, 'the voice');
  const now = () => reader().current.text;
  ok(!bar.hidden && /Reading, page 1/.test(bar.textContent), `bar says ${bar.textContent}`);
  const next = bar.querySelector('[aria-label="Next sentence"]'), back = bar.querySelector('[aria-label="Sentence before"]'), pause = bar.querySelector('[data-act=pause]');
  next.click(); await until(() => now().startsWith('Chapter 1'), 2000, 'the next sentence');
  next.click(); await until(() => now().startsWith('The heart is'), 2000, 'the sentence after');
  const mark = await until(() => document.querySelector('.reading-now'), 1000, 'the mark'), a = mark.getBoundingClientRect(), t = span('The heart is a muscular').getBoundingClientRect();
  ok(Math.abs(a.left - t.left) < 8 && a.top < t.bottom && a.bottom > t.top && a.width < t.width * .6 && a.width > t.width * .25, `mark at ${JSON.stringify(a)} for text at ${JSON.stringify(t)}`);
  await until(() => reader().phase === 'playing', 3000, 'sound'); pause.click();
  ok(reader().phase === 'paused' && pause.getAttribute('aria-label') === 'Go on reading', 'did not pause');
  await wait(1900); ok(now().startsWith('The heart is') && reader().phase === 'paused', 'went on while paused');
  pause.click(); await until(() => now().startsWith('It moves'), 4000, 'going on after the pause');
  back.click(); await until(() => now().startsWith('The heart is'), 2000, 'the sentence before');
  sent.length = 0; const speed = bar.querySelector('[aria-label="Reading speed"]'); speed.value = '1.5'; speed.dispatchEvent(new Event('change'));
  await until(() => sent.some(m => m.type === 'voice-speak' && m.speed === 1.5), 2000, 'the new speed'); ok(now().startsWith('The heart is'), 'a new speed lost the place');
  await until(() => bar.querySelector('option[value=am_michael]'), 1000, 'voices');
  const voice = bar.querySelector('[aria-label="Voice"]'); voice.value = 'am_michael'; voice.dispatchEvent(new Event('change'));
  await until(() => sent.some(m => m.type === 'voice-speak' && m.voice === 'am_michael'), 2000, 'the new voice');
  bar.querySelector('[data-act=stop]').click();
  ok(await Promise.race([reading.then(() => true), wait(400)]) === true && bar.hidden && sent.at(-1).type === 'voice-forget', 'Stop did not end it');
  saveSettings({ readVoice: 'af_heart', readSpeed: 1 });
}));

await test('Starts from the clicked line or the selected text', () => withHost(async () => {
  await closeAll(); await load('reading.pdf'); length = 1500; app.setMode('view');
  await click(...middle(span('Each beat has two')), 'right'); await click(...middle(menuItem('Read aloud from here')));
  await until(() => reader().current?.text.startsWith('Each beat'), 4000, 'the clicked line'); app.stopReading();
  const r = span('at rest, and Dr').getBoundingClientRect(); await drag(r.left + 20, r.top + r.height / 2, r.left + 120, r.top + r.height / 2);
  void app.readAloud(); await until(() => reader().current?.text.startsWith('It moves'), 4000, 'the selected text'); app.stopReading();
  // The button on the quick bar over selected text, also while something else is being read.
  const pick = async text => {
    const b = span(text).getBoundingClientRect(); await drag(b.left + 4, b.top + b.height / 2, b.left + b.width * .6, b.top + b.height / 2);
    const quick = document.querySelector('.sel-bar'), button = quick.querySelector('[aria-label="Read aloud from here"]'); ok(!quick.hidden && button.getBoundingClientRect().width > 0, `no button over "${text}"`);
    await click(...middle(button)); ok(quick.hidden, 'the quick bar stayed');
  };
  await pick('Each beat has two'); await until(() => reader().current?.text.startsWith('Each beat') && reader().phase === 'playing' && !bar.hidden, 4000, 'the text under the quick bar');
  await pick('The heart is a muscular'); await until(() => reader().current?.text.startsWith('The heart is') && reader().phase === 'playing', 4000, 'the newly selected text');
  ok(document.querySelector('.reading-now') && app.tools.tool === 'hand' && !app.session.pages[0].annots.length, 'reading from the quick bar changed the page or the tool');
}));

await test('The first time, the voice is offered, downloads once and then reading starts', () => withHost(async () => {
  await closeAll(); await load('reading.pdf'); length = 1500; host.installed = false; tell(); saveSettings({ readVoice: 'af_heart' });
  try {
    void app.readAloud(); const d = await until(() => document.querySelector('.dialog'), 2000, 'the offer');
    ok(/91 MB/.test(d.textContent), d.textContent); ok(!sent.some(m => m.type === 'voice-download'), 'downloaded without asking');
    [...d.querySelectorAll('.btn')].find(b => b.textContent === 'Download the voice').click(); await wait(50);
    ok(sent.some(m => m.type === 'voice-download'), 'the download was not asked for');
    host.downloading = true; host.done = 40e6; tell(); ok(!bar.hidden && /38 MB of 91 MB/.test(bar.textContent), `bar says ${bar.textContent}`);
    host.downloading = false; host.installed = true; tell();
    await until(() => reader().phase === 'playing', 4000, 'reading after the download'); app.stopReading();
    // A failed download says why, and nothing starts.
    host.installed = false; tell(); void app.readAloud(); (await until(() => document.querySelector('.dialog'), 2000, 'the offer again')).querySelector('.btn.primary').click(); await wait(50);
    host.downloading = true; tell(); host.downloading = false; host.error = 'The internet could not be reached.'; tell(); await wait(50);
    ok(/internet could not be reached/.test(document.querySelector('.toast')?.textContent ?? '') && !reader().on && bar.hidden, 'a failed download was not reported');
  } finally { Object.assign(host, { installed: true, downloading: false, done: 0, error: null }); }
}));

await test('A page that cannot be spoken says so instead of staying silent', () => withHost(async () => {
  await closeAll(); await load('reading.pdf'); app.viewer.goTo(0);
  const speak = webview.postMessage; webview.postMessage = m => { sent.push(m); if (m.type === 'voice-speak') setTimeout(() => reply({ type: 'voice-audio', id: m.id, error: 'broken' }), 10); };
  try { await app.readAloud(); ok(/Reading stopped: broken/.test(document.querySelector('.toast')?.textContent ?? '') && bar.hidden, 'no message'); } finally { webview.postMessage = speak; }
  document.querySelectorAll('.toast').forEach(t => t.remove());
  await closeAll(); const r = await fetch('/fixtures/blank-noText.pdf'); await app.openFile(new File([await r.blob()], 'blank.pdf', { type: 'application/pdf' })); await wait(300);
  await app.readAloud(); ok(/no text to read/.test(document.querySelector('.toast')?.textContent ?? ''), 'no message for a scan');
}));

await closeAll();
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
