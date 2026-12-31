// Video notes: record yourself (camera) or your screen while you explain, then pin the video to the
// page. In the saved PDF it is an ordinary embedded file, so other PDF apps list it and open it in
// the PC's video player; Meletiq PDF plays it in place.

import { openDialog } from './dialogs';
import { h, icon, toast } from './dom';

const clock = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
};
const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** MP4 first: every PC and phone plays it. WebM where MP4 cannot be recorded. */
function videoType(): string {
  const want = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return want.find(t => MediaRecorder.isTypeSupported?.(t)) ?? '';
}

export const videoExtension = (mime: string) => (/mp4/i.test(mime) ? 'mp4' : 'webm');

type Source = 'camera' | 'screen';

async function openSource(source: Source): Promise<MediaStream> {
  if (source === 'camera') {
    return navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  }
  const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
  // Your voice, explaining what is on screen.
  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    mic.getAudioTracks().forEach(t => screen.addTrack(t));
  } catch { toast('The microphone could not be used, so this video has no sound.', 'info'); }
  return screen;
}

/** Records a video note. Returns the recording, or null if cancelled. */
export async function recordVideo(): Promise<{ blob: Blob; seconds: number } | null> {
  const source = await openDialog<Source | null>('Video note',
    h('div', { class: 'rec-box' }, h('p', null, 'Record yourself with the camera, or record the screen while you talk it through. The video is saved inside the PDF.')),
    [{ label: 'Cancel', value: null }, { label: 'Record screen', value: 'screen' }, { label: 'Record with camera', value: 'camera', primary: true }], null);
  if (!source) return null;

  let stream: MediaStream;
  try { stream = await openSource(source); }
  catch (err) {
    if ((err as Error).name !== 'NotAllowedError' && (err as Error).name !== 'AbortError') toast(`Recording could not start. ${(err as Error).message}`, 'error');
    return null;
  }
  const release = () => stream.getTracks().forEach(t => t.stop());

  const type = videoType();
  let rec: MediaRecorder;
  const chunks: Blob[] = [];
  let bytes = 0;
  let ended: Promise<void>;
  try {
    // About 1.2 Mbit/s for camera and screen alike: a minute is roughly 9 MB.
    rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 64_000 });
    rec.ondataavailable = e => { if (e.data.size) { chunks.push(e.data); bytes += e.data.size; } };
    ended = new Promise<void>(res => { rec.onstop = () => res(); });
    rec.start(1000);
  } catch (err) {
    release();
    toast(`Recording could not start. ${(err as Error).message}`, 'error');
    return null;
  }

  const live = h('video', { class: `rec-video${source === 'camera' ? ' mirror' : ''}`, autoplay: true, playsInline: true, muted: true });
  live.srcObject = stream;
  const badgeTime = h('span', null, '0:00');
  const badge = h('div', { class: 'rec-badge' }, h('span', { class: 'rec-dot' }), badgeTime);
  const sizeLine = h('div', { class: 'rec-size' }, '');
  const pauseBtn = h('button', { class: 'btn' }, 'Pause');
  const body = h('div', { class: 'rec-box' }, h('div', { class: 'rec-live' }, live, badge), sizeLine, h('div', { class: 'rec-actions' }, pauseBtn));

  // The clock moves once a second, and nothing else on this window is redrawn while recording.
  let elapsed = 0, last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    if (rec.state === 'recording') elapsed += now - last;
    last = now;
    badgeTime.textContent = clock(elapsed / 1000);
    sizeLine.textContent = bytes ? `${size(bytes)} so far` : '';
  }, 1000);
  pauseBtn.addEventListener('click', () => {
    if (rec.state === 'recording') { rec.pause(); pauseBtn.textContent = 'Resume'; badge.classList.add('paused'); }
    else if (rec.state === 'paused') { rec.resume(); pauseBtn.textContent = 'Pause'; badge.classList.remove('paused'); }
  });

  let closeDialog: ((v: boolean) => void) | null = null;
  // Stopping the screen share from Windows' own bar ends the recording, as Stop would.
  let stopped = false;
  stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (closeDialog) { stopped = true; closeDialog(true); } });
  const keep = await openDialog('Recording video note', body, [{ label: 'Cancel', value: false }, { label: 'Stop', value: true, primary: true }], false, close => { closeDialog = close; });
  closeDialog = null;
  clearInterval(timer);
  if (rec.state !== 'inactive') rec.stop();
  await ended;
  release();
  live.srcObject = null;
  if (stopped && source === 'camera') toast(chunks.length ? 'The camera stopped, so the recording ended there.' : 'The camera stopped before anything was recorded.', 'error');
  if (!keep || !chunks.length) return null;
  const blob = new Blob(chunks, { type: (rec.mimeType || type || 'video/webm').split(';')[0] });
  const seconds = elapsed / 1000;

  const url = URL.createObjectURL(blob);
  try {
    const player = h('video', { class: 'rec-video', controls: true, src: url, playsInline: true });
    const choice = await openDialog<'keep' | 'again' | 'cancel'>('Keep this video note?',
      h('div', { class: 'rec-box' }, player, h('p', { class: 'muted' }, `${clock(seconds)} recorded, ${size(blob.size)}. It will be saved inside the PDF, so the file grows by that much.`)),
      [{ label: 'Discard', value: 'cancel' }, { label: 'Record again', value: 'again' }, { label: 'Keep', value: 'keep', primary: true }], 'cancel');
    player.pause();
    if (choice === 'again') return recordVideo();
    return choice === 'keep' ? { blob, seconds } : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

let open: { close(): void } | null = null;
export function closeVideoPlayer() { open?.close(); }

export interface VideoActions {
  save?(): void;
  remove?(): void;
  /** For a video linked to the page rather than pinned in the PDF. That player stays while you work on the page. */
  change?(): void;
  /** The player closed, whatever closed it. */
  closed?(): void;
}

/** A floating player beside the note: the video with its own controls, save a copy, delete. Returns how to close it. */
export function showVideoPlayer(blob: Blob, title: string, at: { x: number; y: number }, actions: VideoActions): () => void {
  open?.close();
  const url = URL.createObjectURL(blob);
  const video = h('video', { controls: true, src: url, playsInline: true });
  const card = h('div', { class: 'video-player', role: 'dialog', 'aria-label': title },
    h('div', { class: 'vp-head' }, icon('video', 14), h('span', { class: 'vp-title' }, title),
      h('button', { class: 'icon-btn small', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, icon('close', 13))),
    video,
    h('div', { class: 'vp-row vp-tools' },
      actions.change ? h('button', { class: 'btn small', onclick: () => { close(); actions.change?.(); } }, 'Change video…') : null,
      actions.save ? h('button', { class: 'btn small', onclick: () => actions.save?.() }, 'Save a copy') : null,
      actions.remove ? h('button', { class: 'btn small danger', onclick: () => { close(); actions.remove?.(); } }, 'Delete') : null));
  document.body.append(card);
  const place = () => {
    const r = card.getBoundingClientRect();
    card.style.left = `${Math.max(8, Math.min(at.x, innerWidth - r.width - 8))}px`;
    card.style.top = `${Math.max(8, Math.min(at.y + 8, innerHeight - r.height - 8))}px`;
  };
  place();
  video.addEventListener('loadedmetadata', place, { once: true });
  video.addEventListener('error', () => toast(actions.change ? 'This video could not be played here. Choose an MP4 or WebM copy of it instead.' : 'This video could not be played here. Use Save a copy to open it in another player.', 'error'), { once: true });

  // Before the first click or key press in the app, the engine only lets a video start silently. That
  // first press then brings the sound, unless it is on the player, whose own controls decide.
  let silent = false;
  const sound = () => { if (silent && navigator.userActivation?.hasBeenActive) { silent = false; video.muted = false; } };
  video.play().catch(err => {
    if ((err as Error).name !== 'NotAllowedError' || !card.isConnected) return;
    silent = video.muted = true;
    return video.play();
  }).catch(() => { /* It can still be started by hand. */ });

  const away = (e: PointerEvent) => {
    if (card.contains(e.target as Node)) silent = false;
    else if (actions.change) sound();
    else close();
  };
  const key = (e: KeyboardEvent) => {
    sound();
    // A window opened over a video that stays takes Escape first.
    if (e.key !== 'Escape' || (actions.change && document.querySelector('.overlay-bg'))) return;
    e.stopPropagation(); close();
  };
  function close() {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    card.remove();
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', key, true);
    if (open?.close === close) open = null;
    actions.closed?.();
  }
  open = { close };
  setTimeout(() => {
    if (!card.isConnected) return; // Closed already.
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
  }, 0);
  return close;
}
