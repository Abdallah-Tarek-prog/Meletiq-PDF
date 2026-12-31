// CLI tests for closing documents with unsaved edits: the window, several tabs or one. What is asked, what is
// written, and that nothing is lost. No browser and no real files: the closing and saving code of app.ts runs
// with the app's own question window on a small stand-in for the page.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, Element, finish, press, test, tick, until } from './fixtures/page.mjs';

const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => { const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`)) + 1; assert.ok(at, name); return source.slice(at, source.indexOf('\n  }\n', at) + 4); };
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { h } from './src/ui/dom.ts';
      import { openDialog } from './src/ui/dialogs.ts';
      const did = globalThis.did, PDF_TYPES = [];
      const toast = text => { did.toasts.push(text); }, reportError = (what, err) => { did.toasts.push(what + ': ' + err.message); };
      const addClosed = async name => { did.closed.push(name); await did.whileClosing?.(name); return true; };
      const writeWorkspace = async state => { did.workspaces.push(state.tabs.map(t => t.handle.name)); };
      const buildFile = async doc => { await did.whileBuilding?.(doc); return { blob: { size: 1, text: doc.name + ' r' + doc.revision }, warnings: [] }; };
      const downloadBlob = (blob, name) => { did.writes.push('download ' + name); }, formatSize = () => '1 KB', lastPage = () => 0, closeScripts = () => {};
      const logNote = () => {}, logStep = () => {}, logError = () => {};
      class SaveDeclined extends Error {}
      class SaveProblem extends Error { constructor(why, detail) { super(why); this.why = why; this.detail = detail; } }
      const rememberSaved = async () => {}, pageVideosSaved = async () => {}, dropJournal = async () => {}, addRecent = async () => {};
      export class App {
        closing = new Map(); closingGroup = null; exitRun = null; exiting = false; saves = new Map(); styleChanges = Promise.resolve(); workspaceWrites = Promise.resolve();
        whyNotSaved = new WeakMap(); otherWays = new WeakMap(); changedOutside = async () => false; noteDisk = async () => {}; saveReason = (s, problem) => h('p', null, problem.why);
        ${['closeSession', 'closeTogether', 'closeTabs', 'settleSession', 'finishWork', 'mayClose', 'keepOpen', 'approveClose', 'askToClose', 'askWriteAccess', 'closeSessionOnce', 'closeAllForExit', 'closeForExit', 'closeAll', 'destination', 'writeTo', 'saveSession', 'saveOnce', 'rescueSave', 'afterSave', 'persistWorkspace'].map(method).join('\n')}
      }`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
globalThis.did = {};
console.warn = () => {};
const { App } = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

// ---- A window with documents ----

const { did } = globalThis;
/** A place on disk. Writing to it is only noted down. */
const file = (name, { fails, permission = 'granted' } = {}) => ({
  name, permission, asked: 0,
  async queryPermission() { return this.permission; },
  async requestPermission() { this.asked++; did.order.push(`access ${name}`); if (this.permission === 'prompt') this.permission = 'granted'; return this.permission; },
  async createWritable() {
    let text;
    return { async write(blob) { text = blob.text; if (fails) throw new Error('The disk is full.'); }, async close() { did.writes.push(`${name}: ${text}`); did.order.push(`write ${name}`); }, async abort() {} };
  },
});
/** A document: edited or not, with a place on disk or never saved. */
const doc = (name, { dirty = true, handle = file(name) } = {}) => ({
  id: name, name, handle, dirty, revision: dirty ? 1 : 0, sources: new Map(), pages: [{ id: 'p' }], tabOrder: 0, gone: false,
  edit() { this.dirty = true; this.revision++; },
  async snapshotForSave() { return { name: this.name, revision: this.revision, pages: this.pages }; },
  async preserveSources() {}, emit() {}, async close() { this.gone = true; },
});
function open(...docs) {
  Object.assign(did, { toasts: [], closed: [], workspaces: [], writes: [], order: [], choosers: [], whileClosing: null, whileBuilding: null });
  document.body.replaceChildren();
  document.activeElement = null;
  // Each chooser gives back the next answer: a file, or null when it is cancelled.
  did.answers = [];
  globalThis.showSaveFilePicker = async ({ suggestedName }) => {
    did.choosers.push(suggestedName);
    did.choosing = (did.choosing ?? 0) + 1;
    assert.equal(did.choosing, 1, 'one chooser at a time');
    await tick();
    did.choosing--;
    const answer = did.answers.shift();
    if (!answer) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    return answer;
  };
  const app = new App(), pane = () => ({ session: null, viewer: { current: 0, session: null, finishZoom() {}, viewState: () => ({ top: 0 }), attach() {} }, tools: { settle: async () => { await app.settling?.(); } }, imageBar: { sync() {} } });
  Object.assign(app, {
    sessions: docs, session: docs[0] ?? null, panes: [pane(), pane()], activePane: 0, splitView: false, paneOf: new Map(), tabViewStates: new Map(), activated: [],
    unlisten() {}, refresh() {}, setStatus() {},
    activate(s) { this.activated.push(s?.name ?? null); this.session = s; this.panes[this.paneOf.get(s) ?? 0].session = s; },
  });
  app.viewer = app.panes[0].viewer;
  app.panes[0].session = app.session;
  return app;
}
const left = app => app.sessions.map(s => s.name).join(' ');
const questions = () => document.body.querySelectorAll('.overlay-bg');
/** Waits for the question on screen. */
async function question(title = 'Unsaved changes') {
  await until(() => questions().length);
  assert.equal(questions().length, 1, 'one question at a time');
  const [box] = questions(), foot = box.querySelector('.dialog-foot') ?? assert.fail('no buttons');
  assert.equal(box.querySelector('h2').textContent, title);
  return {
    text: box.querySelector('.dialog-body').textContent, buttons: foot.children.map(b => b.textContent), main: foot.children.filter(b => b.classList.contains('primary')).map(b => b.textContent).join(),
    press: label => (foot.children.find(b => b.textContent === label) ?? assert.fail(`no ${label}`)).click(),
  };
}
const none = async () => { await tick(20); assert.equal(questions().length, 0, 'nothing is asked'); };
const answer = async label => (await question()).press(label);
const ONE = ['Cancel', "Don't save", 'Save'];

console.log('Save all');
await test('closing the window with three unsaved documents asks once, saves each once and closes', async () => {
  const app = open(doc('a.pdf'), doc('b.pdf'), doc('clean.pdf', { dirty: false }), doc('c.pdf')), done = app.closeAllForExit();
  const q = await question();
  assert.deepEqual([q.buttons, q.main], [[...ONE, 'Save all (3)'], 'Save all (3)']);
  assert.ok(q.text.includes('Save your changes to "a.pdf" before closing?') && q.text.includes('"b.pdf", "c.pdf"') && !q.text.includes('clean'), q.text);
  q.press('Save all (3)');
  assert.equal(await done, true);
  await none();
  assert.deepEqual([did.writes, did.choosers, left(app), did.workspaces.at(-1)], [['a.pdf: a.pdf r1', 'b.pdf: b.pdf r1', 'c.pdf: c.pdf r1'], [], '', ['a.pdf', 'b.pdf', 'clean.pdf', 'c.pdf']]);
});
await test('closing several tabs counts only those tabs, and leaves the others alone', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf'), doc('stays.pdf'), doc('c.pdf')], app = open(...docs), done = app.closeTabs([docs[0], docs[1], docs[3]]);
  const q = await question();
  assert.deepEqual([q.buttons.at(-1), q.text.includes('stays')], ['Save all (3)', false]);
  q.press('Save all (3)');
  await done;
  assert.deepEqual([left(app), docs[2].dirty, did.writes.length, did.closed], ['stays.pdf', true, 3, ['a.pdf', 'b.pdf', 'c.pdf']]);
});
await test('one document keeps its plain question, alone or when the others have nothing to save', async () => {
  const run = [
    app => app.closeSession(app.sessions[0]), app => app.closeTabs([...app.sessions]), app => app.closeAllForExit(),
    // Another tab has unsaved edits, but it is not being closed.
    app => { app.sessions.push(doc('other.pdf')); return app.closeSession(app.sessions[0]); },
  ];
  for (const close of run) {
    const app = open(doc('a.pdf'), doc('clean.pdf', { dirty: false })), done = close(app), q = await question();
    assert.deepEqual([q.buttons, q.main, q.text], [ONE, 'Save', 'Save your changes to "a.pdf" before closing?']);
    q.press('Save'); await done;
    assert.deepEqual([did.writes, app.sessions.some(s => s.name === 'a.pdf')], [['a.pdf: a.pdf r1'], false]);
  }
});
await test('with nothing unsaved, nothing is asked or written', async () => {
  const app = open(doc('a.pdf', { dirty: false }), doc('b.pdf', { dirty: false }));
  assert.equal(await app.closeAllForExit(), true);
  assert.deepEqual([did.writes, left(app), questions().length], [[], '', 0]);
});
await test('Enter means Save all, and Escape or a click beside the question closes nothing', async () => {
  for (const [how, saved] of [[() => press('Enter'), 2], [() => press('Escape'), 0], [() => { const [box] = questions(); box.fire('pointerdown'); }, 0]]) {
    const app = open(doc('a.pdf'), doc('b.pdf')), done = app.closeAllForExit();
    await question(); document.activeElement = null; how();
    assert.equal(await done, saved > 0);
    assert.deepEqual([did.writes.length, app.sessions.length], [saved, saved ? 0 : 2]);
  }
});
await test('many names are cut short, and the number says how many', async () => {
  const app = open(...'abcdefgh'.split('').map(n => doc(`${n}.pdf`))), done = app.closeAllForExit(), q = await question();
  assert.ok(q.text.endsWith('"b.pdf", "c.pdf", "d.pdf", "e.pdf" and 3 more.'), q.text);
  assert.equal(q.main, 'Save all (8)');
  q.press('Cancel'); assert.equal(await done, false);
});

console.log('One by one');
await test('save one, drop one, and Save all counts only what is still to be answered', async () => {
  const app = open(doc('a.pdf'), doc('b.pdf'), doc('c.pdf'), doc('d.pdf')), done = app.closeAllForExit();
  await answer('Save');
  let q = await question();
  assert.ok(q.text.includes('"b.pdf" before') && !q.text.includes('a.pdf'));
  assert.equal(q.main, 'Save all (3)');
  q.press("Don't save");
  q = await question();
  assert.ok(q.text.includes('"c.pdf" before') && q.text.includes('Also not saved: "d.pdf".') && !q.text.includes('b.pdf'));
  q.press('Save all (2)');
  assert.equal(await done, true);
  await none();
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'c.pdf: c.pdf r1', 'd.pdf: d.pdf r1'], 'b.pdf was dropped and never written');
});
await test('Cancel at the window keeps everything open, writes nothing more and remembers what was open', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf'), doc('c.pdf')], app = open(...docs), done = app.closeAllForExit();
  await answer("Don't save"); await answer('Save'); await answer('Cancel');
  assert.equal(await done, false);
  assert.deepEqual([left(app), docs.map(d => d.dirty), did.writes, did.closed], ['a.pdf b.pdf c.pdf', [true, false, true], ['b.pdf: b.pdf r1'], []]);
  // Closing again asks again about what was dropped, since it is still open, and does not write b.pdf again.
  const again = app.closeAllForExit(), q = await question();
  assert.ok(q.text.includes('"a.pdf" before') && !q.text.includes('b.pdf'));
  q.press('Save all (2)');
  assert.equal(await again, true);
  assert.deepEqual(did.writes, ['b.pdf: b.pdf r1', 'a.pdf: a.pdf r1', 'c.pdf: c.pdf r1']);
});

console.log('Where to save');
await test('only a document that was never saved gets a chooser, one after another, with that document in view', async () => {
  const app = open(doc('a.pdf'), doc('Untitled 1.pdf', { handle: null }), doc('b.pdf'), doc('Untitled 2.pdf', { handle: null })), done = app.closeAllForExit();
  did.answers = [file('one.pdf'), file('two.pdf')];
  await answer('Save all (4)');
  assert.equal(await done, true);
  assert.deepEqual(did.choosers, ['Untitled 1.pdf', 'Untitled 2.pdf']);
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'one.pdf: Untitled 1.pdf r1', 'b.pdf: b.pdf r1', 'two.pdf: Untitled 2.pdf r1']);
  assert.deepEqual(app.activated.slice(0, 3), ['a.pdf', 'Untitled 1.pdf', 'Untitled 2.pdf']);
  assert.deepEqual(did.workspaces.at(-1), ['a.pdf', 'one.pdf', 'b.pdf', 'two.pdf'], 'they open again next time');
});
await test('a cancelled chooser stops the closing and shows that document; what was saved is not saved again', async () => {
  const docs = [doc('a.pdf'), doc('Untitled.pdf', { handle: null }), doc('c.pdf')], app = open(...docs), done = app.closeAllForExit();
  await answer('Save all (3)');
  assert.equal(await done, false);
  await none();
  assert.deepEqual([left(app), docs.map(d => d.dirty), did.writes, app.session.name], ['a.pdf Untitled.pdf c.pdf', [false, true, true], ['a.pdf: a.pdf r1'], 'Untitled.pdf']);
  did.answers = [file('named.pdf')];
  const again = app.closeAllForExit();
  await answer('Save all (2)');
  assert.equal(await again, true);
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'named.pdf: Untitled.pdf r1', 'c.pdf: c.pdf r1']);
});
await test('with several tabs too: the ones already saved are closed, the rest stay open and unsaved', async () => {
  const docs = [doc('a.pdf'), doc('Untitled.pdf', { handle: null }), doc('c.pdf')], app = open(...docs), done = app.closeTabs(docs.slice());
  await answer('Save all (3)'); await done; await none();
  assert.deepEqual([left(app), docs.map(d => d.dirty), did.writes], ['Untitled.pdf c.pdf', [false, true, true], ['a.pdf: a.pdf r1']]);
});
await test('a file that cannot be written stops the closing, and nothing is lost', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf', { handle: file('b.pdf', { fails: true }) }), doc('c.pdf')], app = open(...docs), done = app.closeAllForExit();
  await answer('Save all (3)');
  (await question('Could not save there')).press('Cancel');
  assert.equal(await done, false);
  assert.deepEqual([left(app), docs.map(d => d.dirty), did.writes, app.session.name, app.exiting], ['a.pdf b.pdf c.pdf', [false, true, true], ['a.pdf: a.pdf r1'], 'b.pdf', false]);
  // Saved elsewhere, it goes on.
  const again = app.closeAllForExit();
  did.answers = [file('elsewhere.pdf')];
  await answer('Save all (2)');
  (await question('Could not save there')).press('Save elsewhere…');
  assert.equal(await again, true);
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'elsewhere.pdf: b.pdf r1', 'c.pdf: c.pdf r1']);
});
await test('files from the last session are asked for together, before the first is written, and a refused one gets a chooser', async () => {
  const app = open(doc('a.pdf', { handle: file('a.pdf', { permission: 'prompt' }) }), doc('b.pdf'), doc('c.pdf', { handle: file('c.pdf', { permission: 'prompt' }) })), done = app.closeAllForExit();
  await answer('Save all (3)');
  assert.equal(await done, true);
  assert.deepEqual([did.order, did.choosers], [['access a.pdf', 'access c.pdf', 'write a.pdf', 'write b.pdf', 'write c.pdf'], []]);
  const other = open(doc('a.pdf', { handle: file('a.pdf', { permission: 'denied' }) }), doc('b.pdf')), end = other.closeAllForExit();
  did.answers = [file('copy.pdf')];
  await answer('Save all (2)');
  assert.equal(await end, true);
  assert.deepEqual([did.choosers, did.writes], [['a.pdf'], ['copy.pdf: a.pdf r1', 'b.pdf: b.pdf r1']]);
});

console.log('Edits that come in between');
await test('an edit made while it is being saved keeps it open', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf')], app = open(...docs), done = app.closeAllForExit();
  did.whileBuilding = d => { if (d.name === 'a.pdf') docs[0].edit(); };
  await answer('Save all (2)');
  assert.equal(await done, false);
  assert.deepEqual([left(app), docs.map(d => d.dirty), did.writes, app.session.name], ['a.pdf b.pdf', [true, true], ['a.pdf: a.pdf r1'], 'a.pdf']);
});
await test('an edit to a document already saved or dropped is noticed before anything is closed', async () => {
  for (const first of ['Save', "Don't save"]) {
    const docs = [doc('a.pdf'), doc('b.pdf')], app = open(...docs), done = app.closeAllForExit();
    await answer(first);
    const q = await question();
    docs[0].edit();
    q.press('Save');
    assert.equal(await done, false);
    assert.deepEqual([left(app), docs[0].dirty, did.closed, did.toasts.at(-1)], ['a.pdf b.pdf', true, [], '“a.pdf” was edited while it was closing, so it stays open.']);
  }
});
await test('nor is an edit lost in the last moment before a document goes', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf')], app = open(...docs), done = app.closeAllForExit();
  did.whileClosing = name => { if (name === 'b.pdf') docs[1].edit(); };
  await answer('Save all (2)');
  assert.equal(await done, false);
  assert.deepEqual([left(app), docs[1].dirty, docs[1].gone, app.exiting], ['b.pdf', true, false, false]);
  assert.deepEqual(did.workspaces.at(-1), ['b.pdf'], 'what is open is remembered again');
});
await test('a text still being written is finished first, so it is asked about and saved', async () => {
  const docs = [doc('a.pdf', { dirty: false }), doc('b.pdf')], app = open(...docs);
  let writing = true;
  app.settling = async () => { if (writing) { writing = false; docs[0].edit(); } };
  const done = app.closeAllForExit(), q = await question();
  assert.ok(q.text.includes('"a.pdf" before') && q.main === 'Save all (2)');
  q.press('Save all (2)');
  assert.equal(await done, true);
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'b.pdf: b.pdf r1']);
});
await test('an answer being typed in a form is handed in before the question, so dropping it does not stop the closing', async () => {
  const docs = [doc('form.pdf')], app = open(...docs), box = new Element('input');
  document.body.append(box); box.focus();
  Element.prototype.matches = function (list) { return list.split(', ').includes(this.tagName.toLowerCase()); };
  Element.prototype.blur = function () { if (document.activeElement === this) { document.activeElement = null; docs[0].edit(); } };
  try {
    const done = app.closeAllForExit();
    await question();
    assert.equal(docs[0].revision, 2, 'typed text is in the document');
    await answer("Don't save");
    assert.equal(await done, true);
    assert.deepEqual([left(app), did.writes], ['', []]);
  } finally { delete Element.prototype.matches; delete Element.prototype.blur; }
});
await test('a save already under way is waited for, not started twice', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf', { dirty: false })], app = open(...docs);
  let go; did.whileBuilding = () => new Promise(r => { go = r; });
  const saving = app.saveSession(docs[0]);
  await until(() => go);
  const done = app.closeAllForExit();
  await none();
  go();
  assert.deepEqual([await saving, await done, did.writes], [true, true, ['a.pdf: a.pdf r1']]);
});
await test('a document saved while the question is on screen is not written again', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf')], app = open(...docs), done = app.closeAllForExit(), q = await question();
  await app.saveSession(docs[0]);
  q.press('Save all (2)');
  assert.equal(await done, true);
  assert.deepEqual(did.writes, ['a.pdf: a.pdf r1', 'b.pdf: b.pdf r1']);
});

console.log('Closing again while closing');
await test('pressing the X again and again is one close with one question', async () => {
  const app = open(doc('a.pdf'), doc('b.pdf')), all = [app.closeAllForExit(), app.closeAllForExit()];
  const q = await question();
  all.push(app.closeAllForExit());
  await tick(20);
  q.press('Save all (2)');
  all.push(app.closeAllForExit());
  assert.deepEqual(await Promise.all(all), [true, true, true, true]);
  assert.deepEqual([did.writes.length, did.closed], [2, ['a.pdf', 'b.pdf']]);
  // A last one that comes late finds everything closed, and does not forget what was open.
  const before = did.workspaces.length;
  assert.equal(await app.closeAllForExit(), true);
  assert.deepEqual([did.workspaces.length, did.workspaces.at(-1)], [before, ['a.pdf', 'b.pdf']]);
});
await test('Close all chosen twice, or a tab closed that is already closing with others, asks nothing more', async () => {
  const docs = [doc('a.pdf'), doc('b.pdf')], app = open(...docs), all = [app.closeTabs([...docs]), app.closeTabs([...docs]), app.closeSession(docs[1])];
  await answer('Save all (2)');
  await Promise.all(all); await none();
  assert.deepEqual([left(app), did.writes.length, did.closed.length], ['', 2, 2]);
  const kept = [doc('a.pdf'), doc('b.pdf')], other = open(...kept), both = [other.closeTabs([...kept]), other.closeTabs([...kept])];
  await answer('Cancel');
  await Promise.all(both); await none();
  assert.deepEqual([left(other), did.writes], ['a.pdf b.pdf', []], 'one Cancel stops both');
});
await test('the X pressed while a tab is asking waits for that answer, and Cancel there stops both', async () => {
  for (const label of ['Cancel', "Don't save"]) {
    const docs = [doc('a.pdf'), doc('b.pdf'), doc('c.pdf')], app = open(...docs), tab = app.closeSession(docs[0]), q = await question();
    assert.deepEqual(q.buttons, ONE);
    const done = app.closeAllForExit();
    await tick(20); assert.equal(questions().length, 1);
    q.press(label); await tab;
    if (label === 'Cancel') { assert.equal(await done, false); assert.equal(left(app), 'a.pdf b.pdf c.pdf'); continue; }
    await answer('Save all (2)');
    assert.equal(await done, true);
    assert.deepEqual(did.writes, ['b.pdf: b.pdf r1', 'c.pdf: c.pdf r1']);
  }
});
await test('after a close that was stopped, the next one works as if it were the first', async () => {
  const app = open(doc('a.pdf'), doc('b.pdf'));
  for (let i = 0; i < 2; i++) { const done = app.closeAllForExit(); await answer('Cancel'); assert.equal(await done, false); }
  assert.deepEqual([app.closing.size, app.closingGroup, app.exitRun, app.exiting], [0, null, null, false]);
  const done = app.closeAllForExit();
  await answer('Save all (2)');
  assert.equal(await done, true);
});
await test('documents on both sides of a split window are one question', async () => {
  const docs = [doc('left.pdf'), doc('right.pdf')], app = open(...docs);
  app.splitView = true; app.paneOf.set(docs[1], 1); app.panes[1].session = docs[1];
  const done = app.closeAllForExit();
  await answer('Save all (2)');
  assert.equal(await done, true);
  assert.deepEqual([left(app), did.writes.length], ['', 2]);
});
await test('every way to close several documents goes through the one question', () => {
  assert.equal(source.match(/label: ?(this\.splitView\?)?'Close (group|the others|tabs to the right|all on this side)'[^\n]*/g).every(line => /run: ?\(\) ?=> ?this\.closeTabs\(/.test(line)), true);
  assert.equal([...source.matchAll(/for \([^\n]*\n?[^\n]*this\.closeSession\(/g)].length, 2, 'only closeTabs and closing the window go over documents themselves');
});
finish();
