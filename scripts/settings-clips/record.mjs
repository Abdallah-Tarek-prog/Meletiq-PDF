// Films the real app for the clips in Settings, in a hidden, muted Edge drawn without a graphics card, as the app usually is.
// node scripts/settings-clips/record.mjs <web folder> <sample.pdf> <out folder> [scene ...]
// A scene with play is filmed as it happens: the pictures Edge showed, with the time each one appeared. That is too slow for
// scrolling, so a scene with measured is put together from measured.json instead: when each picture appeared in a real
// window (1536 x 830 at 125%, 165 Hz), and the place or zoom it showed. The app is set to each of those and photographed.
import { createServer } from 'node:http'; import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'; import { join, extname, resolve } from 'node:path'; import { tmpdir } from 'node:os';
import { SCENES } from './scenes.mjs';

const measured = JSON.parse(readFileSync(new URL('./measured.json', import.meta.url), 'utf8'));

const [web, pdf, out, ...only] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
const server = createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = p === '/__doc.pdf' ? resolve(pdf) : join(resolve(web), p === '/' ? 'index.html' : p);
  if (p.includes('..') || !existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); r.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));

for (const [name, scene] of Object.entries(SCENES).filter(([n]) => !only.length || only.some(o => n.startsWith(o)))) {
  const port = server.address().port, cdp = 20000 + Math.floor(Math.random() * 20000), profile = mkdtempSync(join(tmpdir(), 'pdfy-film-'));
  spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--mute-audio', ...(scene.card ? [] : ['--disable-gpu', '--disable-software-rasterizer']), `--remote-debugging-port=${cdp}`, `--user-data-dir=${profile}`,
    `--window-size=${scene.size ?? '1536,864'}`, '--force-device-scale-factor=1.25', '--no-first-run', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-renderer-backgrounding', `http://localhost:${port}/?test=1`], { stdio: 'ignore' });
  try {
    let target; for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${cdp}/json`)).json()).find(x => x.type === 'page' && x.url.includes(`:${port}`)); } catch { /* Starting. */ } await wait(200); }
    const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
    let id = 0, frames = null; const pending = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
      else if (m.method === 'Page.screencastFrame') { frames?.push([m.params.metadata.timestamp * 1000, m.params.data]); ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } })); }
      else if (m.method === 'Runtime.exceptionThrown') console.log(name, m.params.exceptionDetails.exception?.description?.slice(0, 200));
    };
    const send = (method, params = {}) => new Promise((a, b) => { const n = ++id; pending.set(n, m => (m.error ? b(new Error(m.error.message)) : a(m.result))); ws.send(JSON.stringify({ id: n, method, params })); });
    const run = async x => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
    await send('Runtime.enable'); await send('Page.enable');
    for (let i = 0; i < 60; i++) { if (await run('return !!window.__pdfy').catch(() => 0)) break; await wait(200); }
    await run(`window.wait=ms=>new Promise(r=>setTimeout(r,ms)); __ownerBatch.saveSettings(${JSON.stringify({ styleBar: 'title', pageControls: 'hidden', ...scene.settings })}); __api.applyUiTheme(${JSON.stringify(scene.theme ?? 'graphite')});
      const b=await (await fetch('/__doc.pdf')).blob(); await __pdfy.openFile(new File([b],'Reading the Tide.pdf',{type:'application/pdf'})); for(let i=0;i<100&&!document.querySelector('.page canvas.base');i++) await wait(50);
      document.querySelectorAll('.overlay-bg').forEach(x=>x.remove()); ${scene.before ?? ''}; await wait(1500);`);
    const box = await run('const r=__pdfy.viewer.scroller.getBoundingClientRect(); return [r.left,r.top,r.width,r.height]');
    const wheel = (dy, ctrl = false, x = .5, y = .45) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0] + box[2] * x, y: box[1] + box[3] * y, deltaX: 0, deltaY: dy, modifiers: ctrl ? 2 : 0 });
    const ctrl = down => send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: down ? 2 : 0 });
    const folder = join(out, name); mkdirSync(folder, { recursive: true });
    if (scene.measured) {
      const list = measured[name], clip = { x: box[0], y: box[1], width: box[2], height: box[3], scale: 1 };
      for (let i = 0; i < list.length; i++) {
        await run(`const v=${list[i][1]}; ${scene.measured}; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
        writeFileSync(join(folder, `${i}.jpg`), Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 92, clip })).data, 'base64'));
      }
      writeFileSync(join(folder, 'times.json'), JSON.stringify({ times: list.map(l => l[0]), length: list.at(-1)[0] + 120, box: [0, 0, box[2], box[3]] }));
      console.log(`${name}: ${list.length} pictures put together`);
    } else if (scene.play) {
      frames = []; await send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 }); await wait(400);
      const from = Date.now(); await scene.play({ wheel, ctrl, run, wait, send, box }); await wait(300); const till = Date.now();
      await send('Page.stopScreencast');
      const kept = frames.filter(f => f[0] <= till); let first = 0; for (let i = 0; i < kept.length; i++) if (kept[i][0] <= from) first = i;
      const list = kept.slice(first).map(([t, d], i) => { writeFileSync(join(folder, `${i}.jpg`), Buffer.from(d, 'base64')); return Math.max(0, Math.round(t - from)); });
      writeFileSync(join(folder, 'times.json'), JSON.stringify({ times: list, length: till - from, box }));
      console.log(`${name}: ${list.length} pictures in ${((till - from) / 1000).toFixed(1)} s, longest wait ${Math.max(...list.slice(1).map((t, i) => t - list[i]))} ms`);
    } else { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(folder, '0.png'), Buffer.from(s.data, 'base64')); writeFileSync(join(folder, 'times.json'), JSON.stringify({ times: [0], length: 0, box })); console.log(`${name}: one picture`); }
  } catch (err) { console.log(`${name} failed: ${err.message}`); } finally {
    try { const v = await (await fetch(`http://127.0.0.1:${cdp}/json/version`)).json(), b = new WebSocket(v.webSocketDebuggerUrl); await new Promise(r => { b.onopen = r; }); b.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* Gone. */ }
    await wait(900); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Windows clears it later. */ }
  }
}
server.close(); process.exit(0);
