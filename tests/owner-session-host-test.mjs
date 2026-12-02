// Real process restarts, with its own executable/profile/files. Never uses the owner's app/data.
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const exe = process.env.PDFY_EXE;
if (!exe || resolve(exe).includes(`${String.fromCharCode(92)}app${String.fromCharCode(92)}`)) throw new Error('Set PDFY_EXE to an isolated test build');
const work = mkdtempSync(join(tmpdir(), 'pdfy-owner-session-'));
const files = mkdtempSync(join(resolve('tests/output'), 'owner-session-'));
const port = 9338, wait = ms => new Promise(r => setTimeout(r, ms));
let child, socket, next = 0, passed = 0;
const pending = new Map();
const check = (v, name) => { if (!v) throw new Error(name); passed++; console.log('ok ' + name); };
async function start(args = []) {
  child = spawn(exe, args, { stdio: 'ignore', env: { ...process.env, PDFY_DEV: '1', PDFY_TEST_DATA_DIR: work, PDFY_DEBUG_PORT: String(port), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disk-cache-size=10485760 --media-cache-size=1048576 --disable-component-update --disable-background-networking' } });
  for (let i = 0; i < 120; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const target = pages.find(p => p.type === 'page' && p.url.includes('pdfy.local'));
      if (target) {
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej; });
        socket.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const resolve = pending.get(m.id); pending.delete(m.id); resolve(m); } };
        await poll(`typeof __pdfy !== 'undefined'`); await evaluate('__pdfy.ready.then(() => true)'); return;
      }
    } catch { /* Starting. */ }
    await wait(100);
  }
  throw new Error('Test executable did not start');
}
async function evaluate(expression) {
  const id = ++next;
  const message = new Promise((res, rej) => { const timer = setTimeout(() => { pending.delete(id); rej(new Error('CDP timed out')); }, 20000); pending.set(id, m => { clearTimeout(timer); res(m); }); });
  socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }));
  const m = await message; if (m.error || m.result.exceptionDetails) throw new Error(JSON.stringify(m.error ?? m.result.exceptionDetails)); return m.result.result.value;
}
async function poll(expression) { for (let i=0;i<100;i++) { if (await evaluate(expression).catch(() => false)) return; await wait(100); } throw new Error('Timed out: '+expression); }
async function stop() {
  socket?.close();
  if (child?.exitCode === null) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio:'ignore' });
  await wait(800);
}
function size(path) { return readdirSync(path,{withFileTypes:true}).reduce((n,f)=>n+(f.isDirectory()?size(join(path,f.name)):statSync(join(path,f.name)).size),0); }
try {
  const paths = ['Z.pdf','A.pdf','Missing.pdf'].map(name => { const path=join(files,name); copyFileSync('tests/fixtures/normal.pdf',path); return path; });
  await start(paths); await poll('__pdfy.sessions.length === 3');
  await evaluate(`(async()=>{
    const a=__pdfy, z=a.sessions.find(s=>s.name==='Z.pdf'), right=a.sessions.find(s=>s.name==='A.pdf');
    a.activate(z);a.moveTab(z,0);a.viewer.setScale(1.5);a.viewer.goTo(5);a.moveSessionToPane(right,1);a.viewer.setScale(2);a.viewer.goTo(6);a.focusPane(0);
    __ownerBatch.saveSettings({eraserMode:'partial',smootherZoom:false});a.tools.setStyle({width:4.25,opacity:.63},'temporary-ink');
    await new Promise(r=>setTimeout(r,6000));await a.persistWorkspace();
  })()`);
  await stop(); // Simulate a process crash, not a cooperative close.
  rmSync(paths[2]);
  await start();
  const state = await evaluate(`({names:__pdfy.sessions.map(s=>s.name),active:__pdfy.session?.name,pane:__pdfy.activePane,left:__pdfy.panes[0].viewer.viewState(),right:__pdfy.panes[1]?.viewer.viewState(),dialog:document.querySelector('.overlay-bg')?.textContent,settings:__ownerBatch.getSettings(),style:__pdfy.tools.style('temporary-ink')})`);
  check(state.names.join(',')==='Z.pdf,A.pdf','Crash restart preserves tab order and quietly skips missing file');
  check(state.active==='Z.pdf' && state.pane===0,'Selected tab and focused pane survive process restart');
  check(state.left.page===5 && state.left.scale===1.5 && state.right.page===6 && state.right.scale===2,'Both reading positions and zoom levels survive process restart');
  check(!state.dialog,'No missing-file prompt blocks automatic reopening');
  check(state.settings.eraserMode==='partial' && !state.settings.smootherZoom && state.style.width===4.25 && state.style.opacity===.63,'Eraser mode, zoom option and tool sliders persist across processes');
  await evaluate(`window.chrome.webview.postMessage({type:'win',action:'close'})`);
  for(let i=0;i<100&&child.exitCode===null;i++)await wait(100);
  check(child.exitCode===0,'Native normal close completes');
  socket.close(); await wait(500); await start();
  check(await evaluate(`__pdfy.sessions.map(s=>s.name).join(',')==='Z.pdf,A.pdf'&&__pdfy.session.name==='Z.pdf'`),'Normal close keeps last-session tabs and selection');
  await evaluate(`__ownerBatch.saveSettings({reopenSession:false});window.chrome.webview.postMessage({type:'win',action:'close'})`);
  for(let i=0;i<100&&child.exitCode===null;i++)await wait(100);
  socket.close();await wait(500);await start();
  check(await evaluate('__pdfy.sessions.length===0'),'Session option disables automatic reopening on a real restart');
  console.log(`${passed} passed, 0 failed`);
} finally {
  await stop();
  for(const dir of [work,files]){const bytes=size(dir);rmSync(dir,{recursive:true,force:true});console.log(`Removed ${dir}: ${bytes} bytes`);}
}
