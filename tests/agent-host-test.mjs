// A real MCP client talks to an isolated source host. Only disposable fixture copies are edited.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

const exe = resolve(process.env.PDFY_EXE ?? 'host/bin/Release/net10.0-windows/Meletiq PDF.exe');
const output = resolve('tests/output');
mkdirSync(output, { recursive: true });
const work = mkdtempSync(join(output, 'agent-host-'));
const profile = join(work, 'profile');
const pdf = join(work, 'explanation.pdf'), media = join(work, 'explanation.mp4');
copyFileSync('tests/fixtures/normal.pdf', pdf);
writeFileSync(media, 'agent media bytes');
const port = 9349;
const env = { ...process.env, PDFY_DEV: '1', PDFY_TEST_DATA_DIR: profile, PDFY_DEBUG_PORT: String(port), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disk-cache-size=10485760 --media-cache-size=1048576 --disable-component-update --disable-background-networking' };
const wait = ms => new Promise(r => setTimeout(r, ms));
let host, mcp, socket, seq = 0, rpcSeq = 0, passed = 0;
const cdp = new Map(), rpc = new Map();
const check = (value, name) => { assert.ok(value, name); passed++; console.log('ok ' + name); };
async function evaluate(expression) {
  const result = await debug('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
function debug(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { cdp.delete(id); reject(new Error('Debug request timed out: ' + method)); }, 30000);
    cdp.set(id, m => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function poll(expression) {
  for (let i = 0; i < 100; i++) { if (await evaluate(expression).catch(() => false)) return; await wait(100); }
  throw new Error('Timed out: ' + expression);
}
function request(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    const timer = setTimeout(() => { rpc.delete(id); reject(new Error('MCP timed out: ' + method)); }, 60000);
    rpc.set(id, m => { clearTimeout(timer); resolve(m); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function tool(name, args = {}, expectError = false) {
  const reply = await request('tools/call', { name, arguments: args });
  assert.equal(reply.error, undefined, JSON.stringify(reply));
  assert.equal(reply.result.isError, expectError, JSON.stringify(reply));
  const text = reply.result.content[0].text;
  return expectError ? text : JSON.parse(text);
}
const bytes = path => readdirSync(path, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? bytes(join(path, f.name)) : statSync(join(path, f.name)).size), 0);
try {
  // An unused debugging port prevents accidentally attaching to another session.
  let occupied = false;
  try { await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(500) }); occupied = true; } catch { }
  assert.ok(!occupied, 'The test debug port is already occupied.');
  mcp = spawn(exe, ['--mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  mcp.stderr.on('data', b => { stderr += b; });
  createInterface({ input: mcp.stdout }).on('line', line => {
    const m = JSON.parse(line); rpc.get(m.id)?.(m); rpc.delete(m.id);
  });
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Native test', version: '1' } });
  check(init.result.serverInfo.name === 'meletiq-pdf' && init.result.protocolVersion === '2025-11-25', 'MCP handshake over exe stdio');
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const names = (await request('tools/list')).result.tools.map(t => t.name);
  check(new Set(names).size === names.length && ['read_page', 'save_document', 'add_note', 'draw_elements', 'render_page', 'search_figures', 'rescale_page', 'reorder_annotations'].every(n => names.includes(n)), 'connector schemas advertised without duplicates');
  check((await tool('list_documents', {}, true)).includes('not running'), 'closed app gives a plain error without launching it');
  check((await request('missing-method')).error.code === -32601, 'unknown protocol methods return JSON-RPC errors');
  check((await request('tools/call', { name: 'missing', arguments: {} })).error.code === -32602, 'unknown tools rejected');
  check((await request('tools/call', { name: 'add_note', arguments: [] })).error.code === -32602, 'invalid tool arguments rejected');
  host = spawn(exe, [], { env, stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 120 && !socket; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = pages.find(p => p.type === 'page' && p.url.includes('pdfy.local'));
      if (page) {
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej; });
        socket.onmessage = e => { const m = JSON.parse(e.data); cdp.get(m.id)?.(m); cdp.delete(m.id); };
      }
    } catch { socket = undefined; }
    if (!socket) await wait(100);
  }
  assert.ok(socket, 'Isolated host did not start. Run scripts/build-connector.ps1 first.');
  await poll("typeof __pdfy !== 'undefined'");
  await evaluate('__pdfy.ready.then(() => true)');
  check((await tool('list_documents', {}, true)).includes('access is off'), 'host enforces access off by default');
  await evaluate('__ownerBatch.saveSettings({agentAccess:true,reopenSession:false}); true');
  await wait(150);
  check((await tool('list_documents')).documents.length === 0, 'enabled host reports no open documents');
  const opened = await tool('open_document', { path: pdf });
  const id = opened.document_id;
  check(typeof id === 'string', 'open_document crosses the native file-handle bridge');
  let docs = (await tool('list_documents')).documents;
  check(docs.length === 1 && docs[0].id === id && docs[0].in_front && !docs[0].unsaved, 'list_documents reads the live model');
  const pageArgs = { document_id: id, page: 1 };
  check((await tool('read_page', pageArgs)).text.length > 20, 'read_page returns real PDF text');
  const note = await tool('add_note', { ...pageArgs, text: 'Agent explanation from MCP', rect: [40, 620, 290, 730] });
  check(note.author === 'Agent: Native test' && await evaluate('__pdfy.session.undoLabel') === 'Agent: add note', 'add_note is attributed to the negotiated client and undoable');
  await evaluate('__pdfy.session.undo(); true');
  check(!(await tool('read_page', pageArgs)).annotations.some(a => a.id === note.annotation_id), 'one undo removes the entire MCP note');
  await evaluate('__pdfy.session.redo(); true');
  const button = await tool('add_button', { ...pageArgs, caption: 'Explain', rect: [40, 565, 290, 601], action: { kind: 'script', js: 'var n=6*7; app.alert("Agent answer " + n);' } });
  check(button.author === 'Agent: Native test', 'add_button embeds an agent-authored script');
  const pin = await tool('pin_file', { ...pageArgs, path: media, rect: [305, 600, 329, 628] });
  check((await tool('read_page', pageArgs)).annotations.some(a => a.id === pin.annotation_id && a.file === 'explanation.mp4'), 'pin_file reads the native local file into the model');
  rmSync(media);
  await tool('set_page_open_action', { ...pageArgs, action: { kind: 'play', file: 'explanation.mp4' } });
  check((await tool('read_page', pageArgs)).open_action.kind === 'play' && await evaluate('__pdfy.session.undoLabel') === 'Agent: set page open action', 'page action and author note share one undo label');
  await evaluate('__pdfy.session.undo(); true');
  check((await tool('read_page', pageArgs)).open_action === null, 'undo restores the original page action');
  await tool('set_page_open_action', { ...pageArgs, action: null });
  check((await tool('read_page', pageArgs)).open_action === null, 'explicit action removal works through MCP');
  check((await tool('save_document', { document_id: id })).saved, 'save_document writes through the app safe Save');
  docs = (await tool('list_documents')).documents;
  check(!docs[0].unsaved && statSync(pdf).size > 1000, 'save clears dirty state on the fixture copy');
  await debug('Page.enable');
  const shot = await debug('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(output, 'agent-connector.png'), Buffer.from(shot.data, 'base64'));
  await evaluate('__pdfy.closeSession(__pdfy.session).then(() => true)');
  const again = await tool('open_document', { path: pdf });
  const reread = await tool('read_page', { document_id: again.document_id, page: 1 });
  check(reread.annotations.some(a => a.author === 'Agent: Native test') && reread.file_buttons.some(a => a.label.includes('Agent: Native test')), 'agent marks persist after disk save and reopen');
  check(reread.annotations.some(a => a.file === 'explanation.mp4'), 'pinned media survives deleting its source file, disk save and reopen');
  check(await evaluate("JSON.parse(localStorage.getItem('pdfy.trustedFiles')).length > 0"), 'agent script is trusted by saved-file fingerprint');
  await poll("!!document.querySelector('.pdf-push')");
  await evaluate("document.querySelector('.pdf-push').click(); true");
  await poll("[...document.querySelectorAll('.dialog')].some(d=>d.textContent.includes('Agent answer 42'))");
  check(true, 'saved agent JavaScript runs through the PDF sandbox without a trust prompt');
  await evaluate("document.querySelectorAll('.overlay-bg').forEach(d=>d.remove()); __ownerBatch.saveSettings({agentAccess:false}); true");
  await wait(100);
  check((await tool('add_note', { document_id: again.document_id, page: 1, text: 'blocked' }, true)).includes('access is off'), 'disabling access immediately blocks the native bridge');
  check(!stderr, 'MCP stdout contains only JSON-RPC and no startup diagnostics');
} finally {
  socket?.close();
  mcp?.kill();
  if (host?.exitCode === null) execFileSync('taskkill', ['/PID', String(host.pid), '/T', '/F'], { stdio: 'ignore' });
  await wait(1200);
  const path = relative(output, work);
  if (!path || path.startsWith('..') || resolve(output, path) !== work) throw new Error('Refusing cleanup outside the test directory.');
  const removedBytes = bytes(work);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(`Removed isolated profile and fixture copies: ${removedBytes} bytes`);
  console.log(`${passed} native MCP checks passed`);
}
