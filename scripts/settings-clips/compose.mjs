// Turns what record.mjs filmed into the clips and pictures of Settings: node scripts/settings-clips/compose.mjs <film folder> <out folder>
// Off is on the left and on is on the right. The words over them are the app's own, so they are not in the film.
import { createServer } from 'node:http'; import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'; import { join, resolve } from 'node:path'; import { tmpdir } from 'node:os';
const [film, out] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms)); mkdirSync(out, { recursive: true });

/** look: how tall a part of the window is shown, in its own pixels, and where its middle is. slow: how many times slower than it happened. */
const CLIPS = [
  { name: 'smooth-zoom', left: 'smooth-zoom-off', right: 'smooth-zoom-on', tall: 620, poster: .45 },
  { name: 'memory', left: 'memory-off', right: 'memory-on', tall: 330, poster: 1.7 },
  { name: 'night', left: 'night-off', right: 'night-on', tall: 620, slow: 3, poster: 2 },
  { name: 'graphics-card', left: 'card-off', right: 'card-on', tall: 620, slow: 3, poster: 1.2 },
  { name: 'wheel-scrolls', left: 'wheel-scrolls', tall: 560, wheel: 'scroll', poster: .55 },
  { name: 'wheel-zooms', left: 'wheel-zooms', tall: 560, wheel: 'zoom', poster: 1.3 },
];
const PICTURES = [['colour-normal', 'colour-normal'], ['colour-night', 'colour-night'], ['colour-sepia', 'colour-sepia']];

/** Runs in the page. */
async function work(CLIPS, PICTURES) {
  const load = async name => {
    const info = await (await fetch(`/film/${name}/times.json`)).json(), kind = info.length ? 'jpg' : 'png', cache = new Map();
    const at = async i => { if (!cache.has(i)) { if (cache.size > 3) { const [k, v] = cache.entries().next().value; v.close(); cache.delete(k); } cache.set(i, await createImageBitmap(await (await fetch(`/film/${name}/${i}.${kind}`)).blob())); } return cache.get(i); };
    return { ...info, at };
  };
  const save = (name, blob) => fetch(`/save/${name}`, { method: 'POST', body: blob });
  /** One part of the window, filling w x h. */
  const draw = (g, picture, film, x, w, h, tall) => {
    const k = picture.width / (film.box[0] ? film.box[0] * 2 + film.box[2] : film.box[2]), wide = tall * w / h, cx = film.box[0] + film.box[2] * .5, cy = film.box[1] + film.box[3] * .45;
    g.drawImage(picture, (cx - wide / 2) * k, Math.max(film.box[1], cy - tall / 2) * k, wide * k, tall * k, x, 0, w, h);
  };
  /** A mouse with a turning wheel, in the corner. */
  const mouse = (g, x, y, turn) => {
    g.save(); g.translate(x, y); g.lineWidth = 5; g.strokeStyle = '#fff'; g.fillStyle = 'rgb(20 24 26 / .86)';
    g.beginPath(); g.roundRect(-34, -50, 68, 100, 34); g.fill(); g.stroke();
    g.save(); g.beginPath(); g.roundRect(-10, -34, 20, 40, 10); g.clip(); g.fillStyle = '#9ac5ae'; g.fillRect(-10, -34, 20, 40); g.fillStyle = '#15251d';
    for (let i = -4; i < 5; i++) g.fillRect(-10, -14 + i * 12 + ((turn % 12) + 12) % 12, 20, 4); g.restore(); g.restore();
  };
  // A WebM file with one VP9 track.
  const size = n => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n) | (1n << 56n)); return b; };
  const el = (id, ...parts) => { const body = parts.flat(), len = body.reduce((n, p) => n + p.byteLength, 0), hex = id.match(/../g).map(h => parseInt(h, 16)); return [new Uint8Array(hex), size(len), ...body]; };
  const uint = n => { const b = []; do { b.unshift(n & 255); n = Math.floor(n / 256); } while (n); return new Uint8Array(b); }, text = s => new TextEncoder().encode(s), float = n => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n); return b; };
  const webm = (blocks, w, h, ms) => {
    const clusters = []; let c = null;
    for (const b of blocks) { if (!c || (b.key && b.t - c.t > 1500)) clusters.push(c = { t: b.t, list: [] }); const head = new Uint8Array(4); head[0] = 0x81; new DataView(head.buffer).setInt16(1, b.t - c.t); head[3] = b.key ? 0x80 : 0; c.list.push(el('a3', head, b.data)); }
    return new Blob([...el('1a45dfa3', el('4286', uint(1)), el('42f7', uint(1)), el('42f2', uint(4)), el('42f3', uint(8)), el('4282', text('webm')), el('4287', uint(4)), el('4285', uint(2))),
      ...el('18538067', el('1549a966', el('2ad7b1', uint(1000000)), el('4489', float(ms)), el('4d80', text('Meletiq')), el('5741', text('Meletiq'))),
        el('1654ae6b', el('ae', el('d7', uint(1)), el('73c5', uint(1)), el('83', uint(1)), el('86', text('V_VP9')), el('e0', el('b0', uint(w)), el('ba', uint(h))))),
        ...clusters.map(k => el('1f43b675', el('e7', uint(k.t)), ...k.list)))], { type: 'video/webm' });
  };
  const log = [];
  for (const clip of CLIPS) {
    const left = await load(clip.left), right = clip.right ? await load(clip.right) : null, w = right ? 880 : 720, h = 360, slow = clip.slow ?? 1;
    const canvas = new OffscreenCanvas(w, h), g = canvas.getContext('2d', { alpha: false }), ms = Math.max(left.length, right?.length ?? 0) * slow, blocks = [];
    const encoder = new VideoEncoder({ output: c => { const data = new Uint8Array(c.byteLength); c.copyTo(data); blocks.push({ t: Math.round(c.timestamp / 1000), key: c.type === 'key', data }); }, error: e => log.push(`${clip.name}: ${e}`) });
    encoder.configure({ codec: 'vp09.00.31.08', width: w, height: h, bitrate: 1_600_000, framerate: 60, latencyMode: 'quality' });
    const index = (f, t) => { let i = 0; while (i + 1 < f.times.length && f.times[i + 1] <= t) i++; return i; };
    let last = '', turn = 0, was = 0;
    for (let n = 0; n * 1000 / 60 < ms; n++) {
      const t = n * 1000 / 60, i = index(left, t / slow), j = right ? index(right, t / slow) : 0;
      if (clip.wheel) { const half = left.length / 2, moving = left.times.some(x => Math.abs(x - t) < 90 && x > 100); if (moving) turn += (t < half ? 1 : -1) * (clip.wheel === 'zoom' ? -1.1 : 1.1); }
      const now = `${i} ${j} ${turn}`;
      if (now !== last) {
        g.fillStyle = '#141718'; g.fillRect(0, 0, w, h);
        if (right) { draw(g, await left.at(i), left, 0, 438, h, clip.tall); draw(g, await right.at(j), right, 442, 438, h, clip.tall); } else draw(g, await left.at(i), left, 0, w, h, clip.tall);
        if (clip.wheel) mouse(g, w - 62, h - 74, turn);
        last = now;
      }
      if (t >= clip.poster * 1000 && was !== 1) { was = 1; await save(`${clip.name}.webp`, await canvas.convertToBlob({ type: 'image/webp', quality: .86 })); }
      const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1000), duration: 16667 }); encoder.encode(frame, { keyFrame: n % 120 === 0 }); frame.close();
      if (encoder.encodeQueueSize > 8) await new Promise(r => { encoder.addEventListener('dequeue', r, { once: true }); });
    }
    await encoder.flush(); encoder.close();
    const file = webm(blocks, w, h, ms); await save(`${clip.name}.webm`, file); log.push(`${clip.name}: ${(ms / 1000).toFixed(1)} s, ${Math.round(file.size / 1024)} KB`);
  }
  for (const [name, from] of PICTURES) {
    const film = await load(from), picture = await film.at(0), w = 440, h = 250, g = new OffscreenCanvas(w, h).getContext('2d', { alpha: false }), k = picture.width / (film.box[0] * 2 + film.box[2]), wide = 560;
    g.drawImage(picture, (film.box[0] + film.box[2] / 2 - wide / 2) * k, (film.box[1] + 40) * k, wide * k, wide * h / w * k, 0, 0, w, h);
    const blob = await g.canvas.convertToBlob({ type: 'image/webp', quality: .86 }); await save(`${name}.webp`, blob); log.push(`${name}: ${Math.round(blob.size / 1024)} KB`);
  }
  if (PICTURES.length) {
    // The same words as real text, and as they come back from a page saved as a picture (200 dots an inch), both at 500%.
    const film = await load('words'), picture = await film.at(0), w = 880, h = 220, g = new OffscreenCanvas(w, h).getContext('2d', { alpha: false }), k = picture.width / (film.box[0] * 2 + film.box[2]), from = [(film.box[0] + film.box[2] * .2) * k, (film.box[1] + film.box[3] * .3) * k], small = 200 / 72 / (5 * k), sw = 438 * k * .9, sh = h * k * .9;
    g.drawImage(picture, ...from, sw, sh, 0, 0, 438, h);
    const s = new OffscreenCanvas(Math.round(sw * small), Math.round(sh * small)).getContext('2d'); s.imageSmoothingQuality = 'high'; s.drawImage(picture, ...from, sw, sh, 0, 0, s.canvas.width, s.canvas.height);
    g.fillStyle = '#141718'; g.fillRect(438, 0, 4, h); g.drawImage(await createImageBitmap(await s.canvas.convertToBlob({ type: 'image/jpeg', quality: .92 })), 442, 0, 438, h);
    const blob = await g.canvas.convertToBlob({ type: 'image/webp', quality: .9 }); await save('words.webp', blob); log.push(`words: ${Math.round(blob.size / 1024)} KB`);
  }
  return log.join('\n');
}

const server = createServer((q, r) => {
  const p = decodeURIComponent(q.url);
  if (q.method === 'POST') { const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => { writeFileSync(join(out, p.slice(6).replace(/[^\w.-]/g, '')), Buffer.concat(parts)); r.end(); }); return; }
  const f = p.startsWith('/film/') && !p.includes('..') ? join(resolve(film), p.slice(6)) : null;
  if (f && existsSync(f)) { r.writeHead(200, { 'cache-control': 'no-store' }); r.end(readFileSync(f)); } else { r.writeHead(p === '/' ? 200 : 404, { 'content-type': 'text/html' }); r.end('<title>compose</title>'); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const port = server.address().port, cdp = 20000 + Math.floor(Math.random() * 20000), profile = mkdtempSync(join(tmpdir(), 'pdfy-film-'));
spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--mute-audio', '--disable-gpu', `--remote-debugging-port=${cdp}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-renderer-backgrounding', `http://localhost:${port}/`], { stdio: 'ignore' });
try {
  let target; for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${cdp}/json`)).json()).find(x => x.type === 'page' && x.url.includes(`:${port}`)); } catch { /* Starting. */ } await wait(200); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
  let id = 0; const pending = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); };
  // The clips do not depend on each other, so they are made at the same time.
  const run = expression => new Promise(a => { const n = ++id; pending.set(n, m => a(m.result?.exceptionDetails ? m.result.exceptionDetails.exception?.description : m.result?.result?.value)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
  for (let i = 0; i < 50 && !(await run('document.title === "compose"')); i++) await wait(100);
  console.log((await Promise.all([...CLIPS.map(c => run(`(${work})(${JSON.stringify([c])}, [])`)), run(`(${work})([], ${JSON.stringify(PICTURES)})`)])).join('\n'));
} finally {
  try { const v = await (await fetch(`http://127.0.0.1:${cdp}/json/version`)).json(), b = new WebSocket(v.webSocketDebuggerUrl); await new Promise(r => { b.onopen = r; }); b.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* Gone. */ }
  await wait(900); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Windows clears it later. */ }
}
server.close(); process.exit(0);
