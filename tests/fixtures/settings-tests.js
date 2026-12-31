// The Settings window: every setting is in one clear place, says what we recommend, can be found by a word, and the
// scrolling and zoom settings show what they do in a short film.
const app = window.__pdfy, B = window.__ownerBatch;
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m); };
const until = async (fn, ms = 6000, what = 'condition') => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`Timed out waiting for ${what}`); };
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const go = async name => { $$('.st-nav-item').find(b => b.textContent === name).click(); await wait(30); };
const flip = label => { const box = $(`.st-switch[aria-label="${label}"]`); ok(box, `no switch for ${label}`); box.click(); };
const type = async q => { const box = $('.st-search'); box.value = q; box.dispatchEvent(new Event('input', { bubbles: true })); await wait(30); };
const point = (el, kind) => el.dispatchEvent(new PointerEvent(`pointer${kind}`, { pointerType: 'mouse' }));
async function test(name, run) {
  console.log('TEST', name); const t0 = performance.now();
  try { await run(); results.push({ name, ok: true, ms: Math.round(performance.now() - t0) }); } catch (e) { results.push({ name, ok: false, error: String(e.stack ?? e) }); }
  $('.settings') && $$('.dialog-foot .btn').find(b => b.textContent === 'Done').click(); await wait(20);
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, heapMB: 0, results }) });
}
const before = localStorage.getItem('pdfy.settings');
localStorage.removeItem('pdfy.settings');

await test('Every setting is still there, once', async () => {
  void app.settingsDialog(); await until(() => $('.settings'), 3000, 'Settings');
  const seen = new Map();
  for (const name of $$('.st-nav-item').map(b => b.textContent)) {
    await go(name); $$('.st-more').forEach(d => { d.open = true; });
    ok($('.st-h').textContent === name && $('.st-main').scrollTop === 0, `${name} did not open at its top`);
    for (const el of $$('.st-item .st-label')) { ok(!seen.has(el.textContent), `${el.textContent} is in ${seen.get(el.textContent)} and ${name}`); seen.set(el.textContent, name); }
    ok($('.settings').scrollWidth <= $('.settings').clientWidth + 1 && $('.st-main').scrollWidth <= $('.st-main').clientWidth + 1, `${name} is wider than the window`);
  }
  for (const label of ['What the mouse wheel does', 'Smooth zoom', 'Fast night and sepia', 'Use the graphics card', 'Save memory', 'Line pages up with the screen', 'While you read', 'Page number and zoom controls', 'The Pages button opens', 'Formatting bar', 'Live preview',
    'Reopen the files you had open', 'Continue at the page you left', 'Recently closed documents', 'Scripts in PDFs', 'Ask before a PDF opens a web page', 'Also offer a copy made of pictures', 'Pointer while drawing', 'What can draw', 'Pen side button, while held',
    'Back of the pen erases', 'Write straight away in Read', 'Smoothing', 'Word lookup', 'Online dictionaries', 'Dictionary shown first', 'Language in pictures', 'Look of new Markdown notes', 'Voice', 'Speed', 'Correct spelling as I type', 'Your name', 'AI agents', 'Feature guide', 'Keyboard shortcuts']) ok(seen.has(label), `${label} is gone`);
});

await test('Scrolling: it says when all is as recommended, names what is not, and puts it back', async () => {
  void app.settingsDialog('scrolling'); await until(() => $('.st-state'), 3000, 'the section');
  ok(!$('.st-state').classList.contains('changed') && !$('.st-state button'), 'a new copy does not have the recommended settings');
  flip('Smooth zoom'); flip('Save memory');
  ok(B.getSettings().smootherZoom === false && B.getSettings().lowMemoryRendering === true, 'the switches did not save');
  ok(document.activeElement?.getAttribute('aria-label') === 'Save memory', 'the keyboard left the switch');
  ok(/Smooth zoom, Save memory/.test($('.st-state').textContent) && $$('.st-facts .differs').length === 2, `it says: ${$('.st-state').textContent}`);
  $('.st-state button').click();
  ok(B.getSettings().smootherZoom === true && B.getSettings().lowMemoryRendering === false && !$('.st-state').classList.contains('changed'), 'it did not put them back');
});

await test('Choices made from pictures save, and show which one is in use', async () => {
  void app.settingsDialog('scrolling'); await until(() => $('.st-cards.films'), 3000, 'the wheel'); const pick = (label, name) => { const b = $$('.st-pick').find(p => p.querySelector('.st-label').textContent === label).querySelectorAll('.st-card'), c = [...b].find(x => x.querySelector('.st-card-name').textContent === name); c.click(); ok(c.getAttribute('aria-checked') === 'true' && [...b].filter(x => x.classList.contains('on')).length === 1, `${name} is not shown as chosen`); };
  pick('What the mouse wheel does', 'Zooms'); ok(B.getSettings().wheelZooms === true, 'wheel'); pick('What the mouse wheel does', 'Scrolls the pages'); ok(B.getSettings().wheelZooms === false, 'wheel back');
  await go('Window and toolbars');
  pick('Page number and zoom controls', 'Bottom bar'); ok(B.getSettings().pageControls === 'bar', 'controls'); pick('Page number and zoom controls', 'Hidden');
  pick('The Pages button opens', 'Side list'); ok(B.getSettings().pagesView === 'sidebar', 'pages'); pick('The Pages button opens', 'Page editor');
  pick('Formatting bar', 'Bottom'); ok(B.getSettings().styleBar === 'bottom', 'bar'); pick('Formatting bar', 'Title bar');
  await go('Opening and saving'); $('.st-option input[value=own]').click(); ok(B.getSettings().pdfScripts === 'own', 'scripts');
  await go('Appearance'); pick('While you read', 'Night'); ok(app.reading === 'night', 'page colours'); pick('While you read', 'Normal');
});

await test('A film plays while its setting is pointed at, one at a time, and lets go afterwards', async () => {
  void app.settingsDialog('scrolling'); await until(() => $('.st-film'), 3000, 'the films');
  const rows = $$('.st-film'), playing = () => $$('.film.playing');
  ok(rows.length === 4 && $$('.film img').every(i => i.getAttribute('src').startsWith('settings/')), 'the films are not there');
  for (const row of rows) { row.scrollIntoView({ block: 'center' }); point(row, 'enter'); await until(() => row.querySelector('.film.playing'), 6000, `the film of ${row.querySelector('.st-label').textContent}`); const v = row.querySelector('video'); ok(v.muted && v.loop && v.videoWidth === 880 && v.duration > 3 && v.duration < 9, `${v.videoWidth} wide, ${v.duration} s`); ok(playing().length === 1, 'two films play at once'); }
  point(rows[3], 'leave'); await wait(50); ok(!playing().length && !rows[3].querySelector('video').src, 'it goes on after the pointer left');
  const cards = $$('.st-cards.films .st-card'); for (const c of cards) { point(c, 'enter'); await until(() => c.querySelector('.film.playing'), 6000, 'a film of the wheel'); point(c, 'leave'); }
});

await test('The films and pictures are small', async () => {
  let all = 0; for (const f of ['smooth-zoom', 'memory', 'night', 'graphics-card', 'wheel-scrolls', 'wheel-zooms']) for (const kind of ['webm', 'webp']) { const r = await fetch(`settings/${f}.${kind}`); ok(r.ok, `${f}.${kind} is missing`); all += (await r.blob()).size; }
  for (const f of ['colour-normal', 'colour-night', 'colour-sepia', 'words']) { const r = await fetch(`settings/${f}.webp`); ok(r.ok, `${f} is missing`); all += (await r.blob()).size; }
  ok(all < 25 * 1048576, `${(all / 1048576).toFixed(1)} MB`);
});

await test('A word finds settings from every section, and they work where they are found', async () => {
  void app.settingsDialog(); await until(() => $('.settings'), 3000, 'Settings');
  await type('memory'); const labels = () => $$('.st-main .st-label').map(l => l.textContent);
  for (const l of ['Use the graphics card', 'Save memory', 'Scripts in PDFs']) ok(labels().includes(l), `“memory” misses ${l}: ${labels()}`);
  ok(!labels().includes('Your name'), 'it shows settings without the word'); ok(!$('.st-nav-item.on'), 'a section is still marked');
  await type('live prev'); flip('Live preview'); ok(B.getSettings().livePreview === false, 'a found switch does nothing'); flip('Live preview');
  await type('qqqq'); ok(/No setting has/.test($('.st-main').textContent), 'nothing is said when nothing is found');
  $('.st-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); ok($('.settings') && $('.st-search').value === '' && $('.st-h').textContent === 'Appearance', 'Escape did not only clear the box');
  await type('wheel'); $('.st-go').click(); await wait(30); ok($('.st-h').textContent === 'Scrolling and zoom' && $('.st-search').value === '', 'the name of a section does not open it');
});

if (before === null) localStorage.removeItem('pdfy.settings'); else localStorage.setItem('pdfy.settings', before);
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
