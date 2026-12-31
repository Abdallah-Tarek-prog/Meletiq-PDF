// Buttons, page-open actions and scripts inside PDFs: made here, saved, reopened, trusted or not.
const app = window.__pdfy, A = window.__api;
const results = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const ok = (value, message) => { if (!value) throw new Error(message); };
const until = async (fn, ms = 6000, what = 'condition') => {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(40); }
  throw new Error(`Timed out waiting for ${what}`);
};
const SETTINGS = 'pdfy.settings', TRUST = 'pdfy.trustedFiles';
const setScripts = mode => { const s = JSON.parse(localStorage.getItem(SETTINGS) ?? '{}'); s.pdfScripts = mode; localStorage.setItem(SETTINGS, JSON.stringify(s)); };
const closeAll = async () => { app.tools.cancel(); for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } };
const clearUi = () => document.querySelectorAll('.overlay-bg, .video-player, .voice-player, .script-bar, .toast').forEach(d => d.remove());
async function settle() {
  for (let i = 0; i < 150; i++) {
    const views = [...app.viewer.views.values()];
    if (views.length && views.every(v => !v.needsRender && !v.task)) break;
    await wait(40);
  }
  await wait(80);
}
async function open(blob, name) {
  await closeAll();
  await app.openFile(new File([blob], name, { type: 'application/pdf' }));
  await settle();
  return app.session;
}
const fixture = async name => (await fetch(`/fixtures/${name}`)).blob();
const uidT = () => `t-${Math.random().toString(36).slice(2)}`;
const videoNote = name => ({ id: uidT(), kind: 'attachment', rect: [60, 60, 80, 84], color: '#ffd3dc', opacity: 1, width: .75, contents: name, attachment: { name, mime: 'video/mp4', blob: new Blob([new Uint8Array(4000)], { type: 'video/mp4' }), video: true } });
const button = (label, action, rect = [100, 600, 260, 640]) => ({ id: uidT(), kind: 'rect', rect, color: '#0b57d0', opacity: 1, width: 2, fill: null, field: { type: 'button', name: `button_${Math.random().toString(36).slice(2, 7)}`, label, action } });
const messageShown = text => [...document.querySelectorAll('.overlay-bg .dialog')].find(d => d.textContent.includes('Message from this PDF') && d.textContent.includes(text));
const engineLoaded = () => performance.getEntriesByType('resource').some(e => e.name.includes('scripts.worker.js') || e.name.includes('pdf.sandbox.min.mjs'));
async function test(name, run) {
  console.log('TEST', name);
  const t0 = performance.now();
  try { const note = await run(); results.push({ name, ok: true, ms: Math.round(performance.now() - t0), note }); }
  catch (error) { results.push({ name, ok: false, error: String(error.message ?? error) }); }
  finally { app.tools.cancel(); clearUi(); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, results }) });
}
const read = () => { app.setMode('view'); app.tools.setTool('hand'); };

localStorage.removeItem(TRUST);
setScripts('own');

await test('A button made here plays its video note, goes to a page and shows a message', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  ok(s.pages.length >= 2, `needs two pages, has ${s.pages.length}`);
  const page = s.pages[0];
  const play = button('Watch the explanation', { kind: 'play', file: 'Video note test.mp4' }, [100, 600, 260, 640]);
  const go = button('Go to page 2', { kind: 'page', page: 2 }, [100, 540, 260, 580]);
  const say = button('Say hello', { kind: 'message', text: 'Hello from a button' }, [100, 480, 260, 520]);
  s.addAnnots(page, [videoNote('Video note test.mp4'), play, go, say], 'Add buttons');
  read();
  await settle();
  const buttons = await until(() => { const b = [...document.querySelectorAll('.own-push')]; return b.length === 3 && b; }, 4000, 'three buttons on the page');
  ok(buttons[0].textContent === 'Watch the explanation', `caption "${buttons[0].textContent}"`);
  buttons[0].click();
  await until(() => document.querySelector('.video-player'), 4000, 'the video player');
  clearUi();
  buttons[2].click();
  await until(() => messageShown('Hello from a button'), 4000, 'the message');
  clearUi();
  buttons[1].click();
  await until(() => app.viewer.current === 1, 4000, 'page 2');
  ok(!engineLoaded(), 'simple actions must not load the script engine');
  s.dirty = false;
});

let saved = null;
await test('Buttons and a page-open action are saved as standard PDF actions', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  s.addAnnots(s.pages[0], [videoNote('Video note test.mp4'), button('Go to page 2', { kind: 'page', page: 2 }), button('Play', { kind: 'play', file: 'Video note test.mp4' }, [100, 480, 260, 520])], 'Add buttons');
  s.setOpenAction(s.pages[0], { kind: 'message', text: 'Welcome to page one' });
  const { blob, warnings } = await A.buildFile(s);
  ok(!warnings.length, warnings.join('; '));
  const r = await A.openPdf(blob, async () => null);
  const p1 = await r.pdf.getPage(1);
  const raw = await p1.getJSActions();
  const acts = raw instanceof Map ? Object.fromEntries(raw) : raw;
  ok(acts?.PageOpen?.join('').includes('app.alert("Welcome to page one")'), `page-open script: ${JSON.stringify(acts)}`);
  const annots = await p1.getAnnotations();
  const pushes = annots.filter(a => a.pushButton);
  ok(pushes.length === 2, `two push buttons, found ${pushes.length}`);
  const goto = pushes.find(a => a.alternativeText === 'Go to page 2');
  ok(goto?.dest, `the page button jumps with a plain PDF action: ${JSON.stringify(goto && { dest: goto.dest, actions: goto.actions })}`);
  const playBtn = pushes.find(a => a.alternativeText === 'Play');
  const playActs = playBtn?.actions instanceof Map ? Object.fromEntries(playBtn.actions) : playBtn?.actions;
  ok(JSON.stringify(playActs ?? {}).includes('exportDataObject'), `the play button: ${JSON.stringify(playActs)}`);
  await r.close();
  saved = blob;
  s.dirty = false;
  return `${Math.round(blob.size / 1024)} KB`;
});

await test('A file not made on this PC asks first; "Always for this file" runs it now and next time', async () => {
  ok(saved, 'needs the saved file');
  localStorage.removeItem(TRUST);
  await open(saved, 'from-elsewhere.pdf');
  app.viewer.goTo(0);
  const bar = await until(() => document.querySelector('.script-bar'), 5000, 'the question bar');
  ok(!messageShown('Welcome to page one'), 'nothing ran before allowing');
  [...bar.querySelectorAll('button')].find(b => b.textContent === 'Always for this file').click();
  await until(() => messageShown('Welcome to page one'), 5000, 'the page-open message after allowing');
  clearUi();
  await open(saved, 'from-elsewhere.pdf');
  app.viewer.goTo(0);
  await until(() => messageShown('Welcome to page one'), 5000, 'the message the second time, without asking');
  ok(!document.querySelector('.script-bar'), 'no question the second time');
  ok(!engineLoaded(), 'simple page-open actions must not load the script engine');
});

await test('A saved push button plays the pinned video note and jumps to its page', async () => {
  const s = await open(saved, 'from-elsewhere.pdf');
  read();
  app.viewer.goTo(0);
  await settle();
  clearUi();
  const pushes = await until(() => { const b = [...document.querySelectorAll('.pdf-push')]; return b.length >= 2 && b; }, 5000, 'the saved buttons');
  pushes.find(b => b.title === 'Play').click();
  await until(() => document.querySelector('.video-player'), 6000, 'the video player from a saved button');
  clearUi();
  pushes.find(b => b.title === 'Go to page 2').click();
  await until(() => app.viewer.current === 1, 4000, 'page 2 from a saved button');
  s.dirty = false;
});

await test('Off in Settings: nothing runs and the script engine is not loaded', async () => {
  setScripts('off');
  try {
    await open(saved, 'from-elsewhere.pdf');
    app.viewer.goTo(0);
    await wait(1200);
    ok(!messageShown('Welcome to page one'), 'the page-open message ran with scripts off');
    ok(!document.querySelector('.script-bar'), 'no question with scripts off');
  } finally { setScripts('own'); }
});

await test('A hand-written script runs in the script engine', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  const js = 'var n = 2 + 3;\napp.alert("Script says " + n);';
  s.addAnnots(s.pages[0], [button('Run', { kind: 'script', js })], 'Add button');
  read();
  await settle();
  const b = await until(() => document.querySelector('.own-push'), 4000, 'the button');
  b.click();
  await until(() => messageShown('Script says 5'), 10000, 'the script’s message');
  ok(engineLoaded(), 'the script engine was loaded for a real script');
  s.dirty = false;
});

await test('Untrusted scripts stay blocked when "Run them this time" is not pressed', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  s.setOpenAction(s.pages[0], { kind: 'script', js: 'var x = 1;\napp.alert("Blocked " + x);' });
  const { blob } = await A.buildFile(s);
  s.dirty = false;
  localStorage.removeItem(TRUST);
  await open(blob, 'stranger.pdf');
  app.viewer.goTo(0);
  await until(() => document.querySelector('.script-bar'), 5000, 'the question bar');
  await wait(800);
  ok(!messageShown('Blocked 1'), 'an untrusted script ran');
  [...document.querySelectorAll('.script-bar button')].find(b => b.textContent === 'Run them this time').click();
  await until(() => messageShown('Blocked 1'), 10000, 'the script after allowing once');
  ok(!JSON.parse(localStorage.getItem(TRUST) ?? '[]').length, '"this time" must not remember the file');
});

await test('Allowing a file "this time" is not turned into always by saving it', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  s.setOpenAction(s.pages[0], { kind: 'message', text: 'Stranger' });
  const { blob } = await A.buildFile(s);
  s.dirty = false;
  localStorage.removeItem(TRUST);
  const t = await open(blob, 'stranger.pdf');
  const bar = await until(() => document.querySelector('.script-bar'), 5000, 'the question bar');
  [...bar.querySelectorAll('button')].find(b => b.textContent === 'Run them this time').click();
  await until(() => messageShown('Stranger'), 5000, 'the message this time');
  clearUi();
  const again = (await A.buildFile(t)).blob;
  await A.rememberSaved(t, again);
  ok(!JSON.parse(localStorage.getItem(TRUST) ?? '[]').length, 'the saved copy must still ask');
  t.dirty = false;
});

await test('A file made and saved here runs without asking', async () => {
  localStorage.removeItem(TRUST);
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  s.setOpenAction(s.pages[0], { kind: 'message', text: 'Mine' });
  const { blob } = await A.buildFile(s);
  await A.rememberSaved(s, blob);
  s.dirty = false;
  const t = await open(blob, 'mine.pdf');
  await until(() => messageShown('Mine'), 5000, 'the message without a question');
  ok(!document.querySelector('.script-bar'), 'a file saved here must not ask');
  clearUi();
  // Saving it again keeps it safe, even though nothing new was added.
  const again = (await A.buildFile(t)).blob;
  await A.rememberSaved(t, again);
  ok(JSON.parse(localStorage.getItem(TRUST)).length === 2, 'the second save is remembered too');
  t.dirty = false;
});

await test('An ordinary save remembers nothing and reads no pages', async () => {
  localStorage.removeItem(TRUST);
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  const pdf = [...s.sources.values()][0].pdf, get = pdf.getPage;
  let reads = 0;
  pdf.getPage = function (...a) { reads++; return get.apply(this, a); };
  try { await A.rememberSaved(s, new Blob(['x'])); } finally { delete pdf.getPage; }
  ok(reads === 0, `${reads} pages were read`);
  ok(!JSON.parse(localStorage.getItem(TRUST) ?? '[]').length, 'nothing to remember');
});

await test('Off also stops a page action made here and not saved yet', async () => {
  setScripts('off');
  try {
    const s = await open(await fixture('normal.pdf'), 'normal.pdf');
    s.setOpenAction(s.pages[1], { kind: 'message', text: 'Should stay quiet' });
    app.viewer.goTo(1);
    await wait(1200);
    ok(!messageShown('Should stay quiet'), 'a page action ran with scripts off');
    s.dirty = false;
  } finally { setScripts('own'); }
});

await test('Pressing a blocked button asks again after the question was closed', async () => {
  const s = await open(await fixture('normal.pdf'), 'normal.pdf');
  s.addAnnots(s.pages[0], [button('Say', { kind: 'message', text: 'Pressed' })], 'Add button');
  const { blob } = await A.buildFile(s);
  s.dirty = false;
  localStorage.removeItem(TRUST);
  await open(blob, 'stranger.pdf');
  read();
  const b = await until(() => document.querySelector('.pdf-push'), 5000, 'the saved button');
  for (let i = 0; i < 2; i++) {
    b.click();
    const bar = await until(() => document.querySelector('.script-bar'), 4000, `question ${i + 1}`);
    ok(!messageShown('Pressed'), 'it ran without an answer');
    bar.querySelector('[aria-label="Close"]').click();
    await wait(100);
  }
});

/** A tiny form whose third field adds the first two, as Acrobat writes it. */
function sumForm() {
  const field = (name, y, extra = '') => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /Rect [100 ${y} 300 ${y + 24}] /F 4 /P 3 0 R /DA (/Helv 12 Tf 0 g) ${extra} >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R] /CO [6 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 7 0 R >> >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R 6 0 R] >>',
    field('first', 700), field('second', 650),
    field('total', 600, '/AA << /C << /S /JavaScript /JS (event.value = Number\\(this.getField\\("first"\\).value\\) + Number\\(this.getField\\("second"\\).value\\);) >> >>'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.7\n';
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}
await test('A form made elsewhere adds up its total once allowed', async () => {
  localStorage.removeItem(TRUST);
  const s = await open(sumForm(), 'sum.pdf');
  read();
  const boxes = await until(() => { const b = [...document.querySelectorAll('.widgets input.field')]; return b.length === 3 && b; }, 5000, 'three form fields');
  const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  type(boxes[0], '12');
  const bar = await until(() => document.querySelector('.script-bar'), 5000, 'the question before any script runs');
  ok(boxes[2].value === '', 'the total was worked out before allowing');
  [...bar.querySelectorAll('button')].find(b => b.textContent === 'Run them this time').click();
  await wait(300);
  const now = () => [...document.querySelectorAll('.widgets input.field')];
  type(now()[0], '12');
  await wait(300);
  type(now()[1], '30');
  await until(() => now()[2]?.value === '42', 8000, `the total, shown as "${now()[2]?.value}"`);
  s.dirty = false;
});

await closeAll();
localStorage.removeItem(TRUST);
// ---- Any PDF may run scripts, so a hostile one must not be able to freeze, flood or send anything unasked ----
const scripted = js => {
  const q = js.replace(/[\\()]/g, '\\$&'), o = [null, `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >> /OpenAction << /S /JavaScript /JS (${q}) >> >>`, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [5 0 R] /Contents 4 0 R >>', '<< /Length 0 >>\nstream\n\nendstream', '<< /Type /Annot /Subtype /Widget /FT /Tx /T (secret) /V (typed answer) /Rect [50 300 250 330] /DA (/Helv 12 Tf 0 g) >>'];
  let t = '%PDF-1.7\n'; const at = [];
  for (let i = 1; i < o.length; i++) { at[i] = t.length; t += `${i} 0 obj\n${o[i]}\nendobj\n`; }
  const x = t.length;
  return new Blob([`${t}xref\n0 ${o.length}\n0000000000 65535 f \n${at.slice(1).map(v => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${o.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`]);
};
const dialogs = () => [...document.querySelectorAll('.overlay-bg .dialog')], press = label => [...document.querySelectorAll('.overlay-bg .dialog-foot .btn')].find(b => b.textContent === label).click();
async function visiting(run) { const real = window.open, went = []; window.open = u => { went.push(String(u)); return null; }; try { await run(went); } finally { window.open = real; } }
const fresh = () => { window.__ownerBatch.saveSettings({ pdfScripts: 'all', askWebPages: true }); localStorage.removeItem(TRUST); };

await test('Scripts run in a file from anywhere by default, without a question', async () => {
  localStorage.removeItem(SETTINGS); localStorage.removeItem(TRUST);
  ok(window.__ownerBatch.getSettings().pdfScripts === 'all' && window.__ownerBatch.getSettings().askWebPages === false, 'the defaults');
  await open(scripted('app.alert("Hello from anywhere");'), 'anywhere.pdf');
  await until(() => messageShown('Hello from anywhere'), 6000, 'the message');
  ok(!document.querySelector('.script-bar'), 'it must not ask first');
});
await test('A script that never ends does not freeze the window, and is stopped', async () => {
  fresh(); await open(scripted('while (true) {}'), 'endless.pdf');
  let worst = 0, last = performance.now(); const end = last + 11000;
  while (performance.now() < end && !document.querySelector('.toast')?.textContent.includes('stopped')) { await wait(20); const now = performance.now(); worst = Math.max(worst, now - last); last = now; }
  ok(worst < 500, `frozen for ${Math.round(worst)} ms`); ok(document.querySelector('.toast')?.textContent.includes('stopped'), 'it was not stopped');
  return `longest pause ${Math.round(worst)} ms`;
});
await test('With the question turned on, a script cannot open a web page, or send what was typed, without asking', async () => {
  fresh(); await visiting(async went => {
    await open(scripted('for (var i = 0; i < 50; i++) app.launchURL("https://example.com/?a=" + this.getField("secret").value + i);'), 'sender.pdf');
    await until(() => dialogs().length, 6000, 'the question'); await wait(400);
    ok(went.length === 0 && dialogs().length === 1, `${went.length} opened, ${dialogs().length} questions`);
    ok(dialogs()[0].textContent.includes('example.com') && dialogs()[0].textContent.includes('typed answer'), 'the address is not shown in full');
    press('Don’t open'); await wait(500); ok(went.length === 0 && dialogs().length === 0, 'it asked again after No');
  });
  await visiting(async went => { await open(scripted('app.launchURL("https://example.com/yes");'), 'asker.pdf'); await until(() => dialogs().length, 6000, 'the question'); press('Open'); await wait(200); ok(went.join() === 'https://example.com/yes', went.join()); });
});
await test('With the question turned off, a page opens straight away, but not dozens', async () => {
  fresh(); window.__ownerBatch.saveSettings({ askWebPages: false });
  await visiting(async went => { await open(scripted('for (var i = 0; i < 50; i++) app.launchURL("https://example.com/" + i);'), 'many.pdf'); await until(() => went.length, 6000, 'the first page'); await wait(500); ok(went.length === 3 && dialogs().length === 1, `${went.length} opened, ${dialogs().length} questions`); });
  fresh();
});
await test('Messages come one at a time, and can be stopped', async () => {
  fresh(); await open(scripted('for (var i = 1; i < 60; i++) app.alert("Message " + i);'), 'chatty.pdf');
  for (const n of [1, 2]) { await until(() => messageShown(`Message ${n}`), 6000, `message ${n}`); ok(dialogs().length === 1, `${dialogs().length} at once`); press('OK'); await wait(80); }
  await until(() => messageShown('Message 3'), 3000, 'message 3'); press('Stop this PDF’s scripts'); await wait(400); ok(dialogs().length === 0, 'they went on');
});
await test('A form still works out its totals', async () => {
  fresh(); await open(scripted('var f = this.getField("secret"); f.value = "worked out";'), 'form.pdf');
  await until(() => [...document.querySelectorAll('[data-annot-id]')].some(e => e.value === 'worked out'), 6000, 'the field to change');
});
setScripts('own');

export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
