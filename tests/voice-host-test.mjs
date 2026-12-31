// Read aloud's natural voice in the real Windows app: the download (about 95 MB, cancelled and resumed
// once), then real speech. Everything is muted and kept in a test data folder.
// Usage: PDFY_VOICE_EXE=<path to Meletiq PDF.exe> node tests/voice-host-test.mjs [--keep]
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = join(root, 'tests', 'output');
mkdirSync(output, { recursive: true });
const data = process.env.PDFY_VOICE_DATA ?? mkdtempSync(join(output, 'voice-host-'));
const exe = resolve(process.env.PDFY_VOICE_EXE ?? join(root, 'app', 'Meletiq PDF.exe'));
const port = 9347, wait = ms => new Promise(r => setTimeout(r, ms));
const app = spawn(exe, [join(root, 'tests', 'fixtures', 'reading.pdf')], { stdio: 'ignore', windowsHide: true, env: { ...process.env, PDFY_DEV: '1', PDFY_DEBUG_PORT: String(port), PDFY_TEST_DATA_DIR: data } });
let ws, code = 1;
try {
  let target;
  for (let i = 0; i < 100 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && t.url.includes('pdfy.local')); } catch { /* Starting. */ } if (!target) await wait(200); }
  assert(target, 'the app did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const evaluate = expression => new Promise((ok, no) => { const id = ++n; pending.set(id, m => m.result?.exceptionDetails ? no(new Error(m.result.exceptionDetails.exception?.description ?? 'error')) : ok(m.result?.result?.value)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); });
  const until = async (expression, ms, what) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await evaluate(expression).catch(() => null); if (v) return v; await wait(150); } throw new Error(`Timed out: ${what}. Bar: ${await evaluate('document.querySelector(".speech-bar")?.textContent').catch(() => '?')} Toasts: ${await evaluate('[...document.querySelectorAll(".toast")].map(t=>t.textContent).join("|")').catch(() => '?')}`); };
  await until('!!window.__pdfy?.session && __pdfy.viewer.views.size > 0', 20000, 'the document');
  await evaluate(`document.querySelectorAll('.overlay-bg').forEach(e => e.remove()); window.__clips = []; { const A = window.Audio; window.Audio = function (u) { const a = new A(u); a.muted = true; a.addEventListener('loadedmetadata', () => __clips.push({ s: a.duration, text: __pdfy.speech.reader.current?.text })); return a; }; }
    window.__state = null; chrome.webview.addEventListener('message', e => { if (e.data?.type === 'voice-state') __state = e.data; if (e.data?.type === 'voice-audio') (window.__wavs ??= []).push(e.data); }); chrome.webview.postMessage({ type: 'voice-state' });`);
  await until('window.__state', 5000, 'the voice state');
  const folder = join(data, 'voice');
  if (!(await evaluate('__state.installed'))) {
    await evaluate('void __pdfy.readAloud()');
    await until(`!!document.querySelector('.dialog .btn.primary')`, 4000, 'the offer');
    await evaluate(`document.querySelector('.dialog .btn.primary').click()`);
    await until('__state.downloading && __state.done > 4e6', 60000, 'the download to begin');
    await evaluate(`document.querySelector('.speech-bar [data-act=stop]').click()`);
    await until('!__state.downloading', 5000, 'the cancel');
    const part = readdirSync(folder).find(f => f.endsWith('.part')), had = statSync(join(folder, part)).size;
    assert(had > 4e6 && !(await evaluate('__state.installed')), 'cancel left a wrong state');
    console.log(`ok cancelled at ${(had / 1048576).toFixed(0)} MB`);
    const t0 = Date.now();
    await evaluate('void __pdfy.readAloud()');
    await until(`!!document.querySelector('.dialog .btn.primary')`, 4000, 'the offer again');
    await evaluate(`document.querySelector('.dialog .btn.primary').click()`);
    const first = await until('__state.downloading && __state.done', 20000, 'the resumed download');
    assert(first >= had, `the download started over (${first} of ${had})`);
    await until('__state.installed', 200000, 'the whole download');
    console.log(`ok resumed and finished in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    assert(!readdirSync(folder).some(f => f.endsWith('.part')), 'part files stayed');
  } else await evaluate('void __pdfy.readAloud()');
  const t1 = Date.now();
  await until(`__pdfy.speech.reader.phase === 'playing'`, 25000, 'speech');
  console.log(`ok speaking ${((Date.now() - t1) / 1000).toFixed(1)} s after the start`);
  await until(`__clips.length >= 4`, 40000, 'four sentences');
  const clips = await evaluate('__clips');
  for (const c of clips) console.log(`   ${c.s.toFixed(1)} s  ${c.text}`);
  assert(clips.every(c => c.s > 0.5 && c.s < 15), 'a sentence has a strange length');
  assert.equal(await evaluate(`document.querySelectorAll('.reading-now').length > 0`), true);
  const wavs = await evaluate('__wavs.slice(0, 5).map(w => w.audio)');
  if (process.env.PDFY_VOICE_WAVS) wavs.forEach((w, i) => writeFileSync(join(process.env.PDFY_VOICE_WAVS, `native${i}.wav`), Buffer.from(w, 'base64')));
  await evaluate('__pdfy.stopReading()');
  assert.equal(await evaluate(`document.querySelector('.speech-bar').hidden`), true);
  console.log('ok stop');
  if (!process.argv.includes('--keep')) {
    await evaluate(`chrome.webview.postMessage({ type: 'voice-remove' })`);
    await until('!__state.installed', 10000, 'the removal');
    assert(!existsSync(folder), 'voice files stayed after Remove');
    console.log('ok removed, disk space given back');
  }
  code = 0;
} catch (err) { console.log('FAIL', err.message); }
finally {
  ws?.close();
  spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  await wait(1500);
  if (!process.env.PDFY_VOICE_DATA && !process.argv.includes('--keep')) try { rmSync(data, { recursive: true, force: true }); } catch (err) { console.log(`Test folder stays: ${data}: ${err.message}`); }
}
process.exit(code);
