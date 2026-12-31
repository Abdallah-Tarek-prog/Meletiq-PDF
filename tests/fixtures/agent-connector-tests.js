// Connector operations exercise the real app sessions, save worker and rendering.
const app = window.__pdfy, A = window.__api, connector = window.__agentConnector;
const results = [];
const ok = (v, message) => { if (!v) throw new Error(message); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(60); } throw new Error('Timed out'); }
const settings = patch => window.__ownerBatch.saveSettings(patch);
const call = (tool, args = {}, files = []) => connector.call(tool, args, 'Connector test', files);
const args = (s, more = {}) => ({ document_id: s.id, page: 1, ...more });
const read = s => call('read_page', args(s));
async function rejects(fn, message) { let error; try { await fn(); } catch (e) { error = e; } ok(error && String(error.message).includes(message), `Expected ${message}, got ${error?.message}`); }
async function close() { for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } }
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, error: String(e.message ?? e) }); }
  finally { document.querySelectorAll('.overlay-bg,.script-bar,.toast').forEach(e => e.remove()); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, results }) });
}
await close();
let s, other, saved;
await test('Access defaults off and every request is gated', async () => {
  ok(window.__ownerBatch.getSettings().agentAccess === false, 'default must be off');
  await rejects(() => call('list_documents'), 'access is off');
  settings({ agentAccess: true, pdfScripts: 'own' });
  await app.openFile(new File([await (await fetch('/fixtures/normal.pdf')).blob()], 'Agent fixture.pdf', { type: 'application/pdf' }));
  s = app.session;
  await app.openFile(new File([A.makePaperPdf({ title: 'Other', w: 612, h: 792, pages: 1, paper: 'blank', background: '#ffffff' })], 'Other.pdf', { type: 'application/pdf' }));
  other = app.session;
});
await test('list_documents reports both documents, front tab and dirty state', async () => {
  const { documents } = await call('list_documents');
  ok(documents.length === 2, 'two documents');
  ok(documents.find(d => d.id === other.id).in_front, 'foreground');
  ok(documents.find(d => d.id === s.id).page_count === s.pages.length, 'page count');
  ok(documents.find(d => d.id === other.id).current_page === 1, 'page on screen');
  ok(documents.every(d => Array.isArray(d.pages_read)), 'pages read');
});
await test('read_page reads the source text and leaves history untouched', async () => {
  const before = s.undoLabel, p = await read(s);
  ok(p.text.trim().length > 20, 'text from PDF');
  ok(Array.isArray(p.annotations) && p.box.length === 4, 'annotation list and bounds');
  ok(s.undoLabel === before && !s.dirty, 'read only');
});
await test('add_note marks Markdown, updates UI and undoes in one step on a background tab', async () => {
  const before = s.pages[0].annots.length;
  const result = await call('add_note', args(s, { text: '**Agent explanation**\n\nA useful explanation.', style: 'markdown', rect: [40, 40, 290, 150] }));
  const note = s.pages[0].annots.find(a => a.id === result.annotation_id);
  ok(note.markdown && note.author === 'Agent: Connector test', 'marked Markdown');
  ok(s.undoLabel === 'Agent: add note' && s.dirty, 'undo label and dirty');
  ok(app.session === other, 'background operation must not change focus');
  s.undo(); ok(s.pages[0].annots.length === before, 'one undo');
  s.redo(); ok(s.pages[0].annots.some(a => a.id === note.id), 'redo');
  app.activate(s);
  await until(() => document.querySelector(`.annot[data-id="${note.id}"]`));
  ok(note.kind === 'text' && !document.querySelector(`.annot[data-id="${note.id}"] .agent-badge`), 'no badge on a Markdown note');
});
await test('Plain text from the connector shows no badge on the page', async () => {
  const result = await call('add_note', args(s, { text: 'A short definition', rect: [36, 220, 300, 248] }));
  const selector = `.annot[data-id="${result.annotation_id}"]`;
  await until(() => document.querySelector(selector));
  ok(!document.querySelector(`${selector} .agent-badge`), 'no badge on plain text');
  s.undo();
});
await test('add_note chooses a free spot; sticky notes carry the full explanation', async () => {
  const r = await call('add_note', args(s, { text: 'Sticky explanation', style: 'sticky' }));
  const a = s.pages[0].annots.find(a => a.id === r.annotation_id);
  ok(a.kind === 'note' && a.contents === 'Sticky explanation', 'sticky note');
  await until(() => document.querySelector(`.annot[data-id="${a.id}"] .agent-badge`));
  const again = await call('add_note', args(s, { text: 'Second sticky', style: 'sticky' }));
  ok(JSON.stringify(again.rect) !== JSON.stringify(r.rect), 'different free positions');
});
await test('add_button supports every action and undo removes exactly one button', async () => {
  for (const action of [{ kind: 'page', page: 2 }, { kind: 'url', url: 'https://example.com' }, { kind: 'play', file: 'explanation.mp4' }, { kind: 'message', text: 'Explanation' }, { kind: 'script', js: 'var answer=6*7; app.alert("Answer " + answer);' }]) {
    const before = s.pages[0].annots.length;
    const r = await call('add_button', args(s, { caption: action.kind, action, rect: [320, 40, 560, 80] }));
    ok(s.undoLabel === 'Agent: add button', 'label');
    const a = s.pages[0].annots.find(a => a.id === r.annotation_id);
    ok(a.field.action.kind === action.kind && a.author.startsWith('Agent: '), 'action and author');
    s.undo(); ok(s.pages[0].annots.length === before, 'one undo');
    if (action.kind === 'script') s.redo();
  }
  await until(() => [...document.querySelectorAll('.own-push')].some(b => b.textContent.includes('[Agent]')));
});
await test('set_page_open_action marks changes and removal, both undo atomically', async () => {
  const p = s.pages[0], before = p.openAction, count = p.annots.length;
  await call('set_page_open_action', args(s, { action: { kind: 'message', text: 'Agent page action' } }));
  ok(p.openAction.text === 'Agent page action' && p.annots.length === count + 1, 'action and visible note');
  ok(s.undoLabel === 'Agent: set page open action', 'label');
  s.undo(); ok(p.openAction === before && p.annots.length === count, 'one undo restores both');
  s.redo();
  await call('set_page_open_action', args(s, { action: null }));
  ok(p.openAction === null, 'remove');
  s.undo(); ok(p.openAction.text === 'Agent page action', 'undo removal');
  // Keep the save/reopen test from automatically showing a message.
  s.undo();
});
await test('pin_file embeds bytes, marks media type and undoes once', async () => {
  const file = new File(['video bytes'], 'explanation.mp4', { type: 'video/mp4' });
  const r = await call('pin_file', args(s, { path: 'C:\\test\\explanation.mp4', rect: [300, 120, 324, 148] }), [{ getFile: async () => file }]);
  const a = s.pages[0].annots.find(a => a.id === r.annotation_id);
  ok(a.attachment.video && await a.attachment.blob.text() === 'video bytes', 'video bytes');
  ok(s.undoLabel === 'Agent: pin file' && a.author === 'Agent: Connector test', 'marked pin');
  s.undo(); ok(!s.pages[0].annots.some(a => a.id === r.annotation_id), 'undo'); s.redo();
  const p = await read(s); ok(p.annotations.some(a => a.file === 'explanation.mp4'), 'pin is readable');
  await rejects(() => call('pin_file', args(s), [{ getFile: async () => file }]), 'already pinned');
});
await test('Malformed ids, pages, rectangles, actions and missing disk handles cannot edit', async () => {
  const revision = s.revision;
  await rejects(() => call('read_page', { document_id: 'gone', page: 1 }), 'No open document');
  for (const page of [0, 1.5, '1', 999]) await rejects(() => call('add_note', args(s, { page, text: 'No' })), 'page must');
  await rejects(() => call('add_note', args(s, { text: 'No', rect: [-1, 0, 50, 50] })), 'rect must');
  await rejects(() => call('add_note', args(s, { text: '' })), 'nonempty');
  await rejects(() => call('add_button', args(s, { caption: 'No', action: { kind: 'url', url: 'javascript:alert(1)' } })), 'http');
  await rejects(() => call('add_button', args(s, { caption: 'No', action: { kind: 'page', page: 999 } })), 'Action page');
  await rejects(() => call('set_page_open_action', args(s)), 'Give action');
  await rejects(() => call('pin_file', args(s, { path: 'x' })), 'Windows app');
  await rejects(() => call('open_document', { path: 'x' }), 'Windows app');
  ok(s.revision === revision, 'invalid calls must not change the document');
});
await test('save_document uses safe app Save and preserves undo history and script trust', async () => {
  const handle = await (await navigator.storage.getDirectory()).getFileHandle('agent-saved.pdf', { create: true });
  s.handle = handle;
  const label = s.undoLabel;
  const result = await call('save_document', { document_id: s.id });
  ok(result.saved && !s.dirty && s.undoLabel === label, 'saved with history');
  saved = await handle.getFile();
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await saved.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
  ok(JSON.parse(localStorage.getItem('pdfy.trustedFiles') ?? '[]').includes(digest), 'agent scripts saved here are trusted');
  const reopened = await A.openPdf(saved, async () => null);
  const annots = await (await reopened.pdf.getPage(1)).getAnnotations();
  ok(annots.some(a => a.titleObj?.str === 'Agent: Connector test'), 'saved author');
  ok(annots.some(a => a.pushButton && a.alternativeText.includes('Agent: Connector test')), 'saved button attribution');
  const attachments = annots.filter(a => a.subtype === 'FileAttachment');
  const got = await reopened.pdf.getAttachmentContent(attachments[0]?.fileId);
  const bytes = got instanceof Uint8Array ? got : got?.content;
  ok(attachments.length === 1 && new TextDecoder().decode(bytes) === 'video bytes', 'saved pin bytes');
  await reopened.close();
});
await test('open_document uses a supplied handle and reopened marks remain visible', async () => {
  const handle = await (await navigator.storage.getDirectory()).getFileHandle('agent-saved.pdf');
  s.dirty = false; await app.closeSession(s);
  await call('open_document', { path: 'C:\\test\\agent-saved.pdf' }, [handle]);
  const current = app.session;
  ok(current.name === 'agent-saved.pdf', 'opened document');
  await until(() => document.querySelector('.agent-badge'));
  const note = current.pages[0].annots.find(a => a.kind === 'text' && a.author === 'Agent: Connector test');
  ok(note, 'reopened text note keeps its author');
  await until(() => document.querySelector(`.annot[data-id="${note.id}"]`));
  ok(!document.querySelector(`.annot[data-id="${note.id}"] .agent-badge`), 'no badge on a reopened text note');
  ok((await read(current)).annotations.some(a => a.author === 'Agent: Connector test'), 'reopened note author');
  ok((await read(current)).file_buttons.some(a => a.label.includes('Agent: Connector test')), 'reopened button mark');
});
await test('Cancelling the app Save window reports unsaved work without adding history', async () => {
  const current = app.session;
  await call('add_note', args(current, { text: 'Still unsaved', style: 'sticky' }));
  const original = app.destination, handle = current.handle, before = current.undoLabel;
  current.handle = null;
  app.destination = async () => null;
  try {
    const r = await call('save_document', { document_id: current.id });
    ok(!r.saved && r.unsaved && current.undoLabel === before, 'cancelled Save stays dirty and keeps undo');
  } finally { app.destination = original; current.handle = handle; }
});
await test('A document closed while a pin file is read cannot receive a late edit', async () => {
  let release;
  const waiting = new Promise(r => { release = r; });
  let reading = false;
  const job = call('pin_file', args(other, { path: 'C:\\test\\late.txt' }), [{ getFile: () => { reading = true; return waiting; } }]);
  await until(() => reading);
  other.dirty = false; await app.closeSession(other);
  release(new File(['late'], 'late.txt'));
  await rejects(() => job, 'document has closed');
});
await test('Turning agent access off rejects edits immediately', async () => {
  settings({ agentAccess: false });
  await rejects(() => call('add_note', args(s, { text: 'No' })), 'access is off');
  await rejects(() => call('save_document', { document_id: s.id }), 'access is off');
});
await close();
localStorage.removeItem('pdfy.trustedFiles');
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
