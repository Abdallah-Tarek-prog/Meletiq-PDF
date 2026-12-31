// Exercise the installed host through its WebView2 debug port and its real MCP stdio.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';

if (process.env.CI !== 'true') throw new Error('Installer tests run only in CI.');
const [exe, pdf] = process.argv.slice(2);
assert.ok(exe && pdf, 'Expected installed executable and PDF paths.');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, name) => { assert.ok(value, name); console.log('ok ' + name); };
const deadline = (promise, name, ms = 30000) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out: ' + name)), ms);
  })]).finally(() => clearTimeout(timer));
};
let host, mcp, socket, seq = 0;
const pending = new Map();
async function debug(method, params = {}) {
  const id = ++seq;
  try {
    return await deadline(new Promise((resolve, reject) => {
      pending.set(id, m => m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result));
      socket.send(JSON.stringify({ id, method, params }));
    }), method);
  } finally { pending.delete(id); }
}
async function evaluate(expression) {
  const reply = await debug('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
  return reply.result.value;
}
async function poll(expression) {
  for (let i = 0; i < 200; i++) {
    if (await evaluate(expression)) return;
    await wait(150);
  }
  throw new Error('Timed out: ' + expression);
}
try {
  // Binding first prevents attaching to a different host that already owns the test port.
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(9351, '127.0.0.1', resolve);
  });
  await new Promise(resolve => probe.close(resolve));
  host = spawn(exe, ['--veloapp-firstrun', pdf], { stdio: 'ignore', windowsHide: true });
  host.on('error', error => { throw error; });
  for (let i = 0; i < 200 && !socket; i++) {
    assert.equal(host.exitCode, null, 'Installed host exited before loading.');
    try {
      const pages = await (await fetch('http://127.0.0.1:9351/json', { signal: AbortSignal.timeout(1000) })).json();
      const page = pages.find(p => p.type === 'page' && p.url.startsWith('https://pdfy.local/'));
      if (page) {
        const candidate = new WebSocket(page.webSocketDebuggerUrl);
        try {
          await deadline(new Promise((resolve, reject) => { candidate.onopen = resolve; candidate.onerror = reject; }), 'debug connection', 3000);
          socket = candidate;
          socket.onmessage = event => {
            const message = JSON.parse(event.data);
            pending.get(message.id)?.(message);
          };
        } catch (error) { candidate.close(); throw error; }
      }
    } catch { /* The debug endpoint appears after WebView2 starts. */ }
    if (!socket) await wait(150);
  }
  assert.ok(socket, 'Installed WebView2 host did not start.');
  await poll("typeof __pdfy !== 'undefined' && document.readyState === 'complete'");
  check(await evaluate('__pdfy.ready.then(() => true)'), 'installed page loads with an isolated profile');
  await poll('__pdfy.sessions.length === 1 && __pdfy.session?.pages.length > 0');
  check(await evaluate("__pdfy.session.name === 'normal.pdf' && __pdfy.session.pages.length === 12"), 'normal.pdf opens through the native file bridge');
  check(await evaluate("fetch('/vendor/pdf.sandbox.min.mjs').then(async r => r.ok && (await r.text()).length > 1000)"), 'PDF sandbox module is served');

  mcp = spawn(exe, ['--mcp'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '', protocolError, rpcSeq = 0;
  const replies = new Map();
  mcp.stderr.on('data', bytes => { stderr += bytes; });
  const fail = error => { protocolError = error; for (const reply of replies.values()) reply.reject(error); };
  mcp.on('error', fail);
  mcp.on('exit', code => fail(new Error('MCP exited: ' + code)));
  createInterface({ input: mcp.stdout }).on('line', line => {
    try {
      const message = JSON.parse(line);
      assert.equal(message.jsonrpc, '2.0', 'MCP stdout must contain only JSON-RPC.');
      assert.ok(replies.has(message.id), 'Unexpected MCP output.');
      replies.get(message.id).resolve(message);
    } catch (error) { fail(error); }
  });
  async function request(method, params = {}) {
    if (protocolError) throw protocolError;
    const id = ++rpcSeq;
    try {
      const reply = await deadline(new Promise((resolve, reject) => {
        replies.set(id, { resolve, reject });
        mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      }), method);
      assert.equal(reply.error, undefined, JSON.stringify(reply));
      return reply.result;
    } finally { replies.delete(id); }
  }
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Installer test', version: '1' } });
  check(init.serverInfo.name === 'meletiq-pdf' && init.protocolVersion === '2025-11-25', 'installed MCP initializes over JSON-RPC');
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = (await request('tools/list')).tools.map(tool => tool.name);
  check(new Set(tools).size === tools.length && ['list_documents', 'read_page', 'add_note', 'draw_elements', 'save_document'].every(name => tools.includes(name)), 'installed MCP advertises its tools');
  await wait(100);
  if (protocolError) throw protocolError;
  check(!stderr, 'MCP startup emits no diagnostics');
} finally {
  socket?.close();
  for (const child of [mcp, host]) {
    if (child?.pid && child.exitCode === null) {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    }
  }
}
