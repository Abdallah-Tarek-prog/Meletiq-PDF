// Reads a document aloud, sentence by sentence: what comes next, pausing, jumping, speed and voice.
// The natural voice prepares two sentences ahead, so there is no gap between them. Text in a
// language it does not speak goes to a Windows voice for that language, if the PC has one.

import type { PDFDocumentProxy } from '../core/engine';
import type { PageRef } from '../core/model';
import { forgetNatural, NATURAL_VOICES, naturalState, restNatural, speakNatural } from './natural';
import { spokenPage, type Spoken } from './pagetext';

export interface Passage extends Spoken { page: PageRef }
export type ReadPhase = 'off' | 'preparing' | 'playing' | 'paused';
export interface ReadSource { pages(): PageRef[]; pdfOf(page: PageRef): PDFDocumentProxy | null }
export interface ReadHooks {
  phase(p: ReadPhase): void;
  /** The sentence now being read, or null when none is. */
  passage(p: Passage | null): void;
  settings(): { voice: string; speed: number };
  problem(kind: 'no-text' | 'no-voice' | 'failed', detail: string): void;
}

const AHEAD = 2;

export class Reader {
  phase: ReadPhase = 'off';
  current: Passage | null = null;
  private run = 0;
  private list: Passage[] = [];
  private at = 0;
  private jump: number | null = null;
  private held = false;
  private audio: HTMLAudioElement | null = null;
  private clips = new Map<number, Promise<Blob[]>>();
  /** Ends whatever is being waited for: the sound, a pause between sentences, or "paused". */
  private wake: (() => void) | null = null;

  constructor(private hooks: ReadHooks) {}

  get on() { return this.phase !== 'off'; }

  /** Reads from a page to the end of the document. "from" picks the first sentence on that page. */
  async start(source: ReadSource, first: PageRef, from?: (list: Spoken[]) => number): Promise<void> {
    this.stop();
    const run = ++this.run, live = () => run === this.run;
    this.list = []; this.at = 0; this.jump = null; this.held = false;
    this.set('preparing');
    const seen = new Set<string>(), done = new Set<string>();
    let more = true;
    /** Reads page text until enough sentences are known, or the document ends. */
    const load = async (upTo: number) => {
      while (more && live() && this.list.length <= upTo) {
        const pages = source.pages();
        const start = Math.max(0, pages.findIndex(p => p.id === first.id));
        const page = pages.slice(start).find(p => !done.has(p.id));
        if (!page) { more = false; break; }
        done.add(page.id);
        const pdf = source.pdfOf(page);
        if (!pdf) continue;
        const spoken = await spokenPage(pdf, page.index, seen);
        if (!live()) return;
        const skip = page.id === first.id && from ? Math.max(0, from(spoken)) : 0;
        if (page.id === first.id) this.at = skip;
        this.list.push(...spoken.map(s => ({ ...s, page })));
      }
    };
    try {
      await load(0);
      while (live()) {
        await load(this.at);
        if (!live()) return;
        const p = this.list[this.at];
        if (!p) { if (!this.list.length) this.hooks.problem('no-text', ''); break; }
        this.current = p;
        this.hooks.passage(p);
        const ahead = load(this.at + AHEAD).then(() => { if (live()) this.prepare(); });
        ahead.catch(() => { /* Met again, and reported, when its turn comes. */ });
        await this.say(p, live);
        if (!live()) return;
        if (this.jump !== null) { this.at = this.jump; this.jump = null; continue; }
        await this.wait(p.pause / this.hooks.settings().speed);
        if (!live()) return;
        if (this.jump !== null) { this.at = this.jump; this.jump = null; } else this.at++;
      }
    } catch (err) {
      if (live()) this.hooks.problem('failed', (err as Error)?.message ?? String(err));
    } finally {
      if (live()) this.finish();
    }
  }

  stop() { if (this.on) { this.run++; this.finish(); } }

  toggle() { if (this.held) this.resume(); else this.pause(); }

  pause() {
    if (!this.on || this.held) return;
    this.held = true;
    this.audio?.pause();
    if (!this.audio) speechSynthesis.pause();
    this.set('paused');
  }

  resume() {
    if (!this.on || !this.held) return;
    this.held = false;
    if (this.audio) { void this.audio.play().catch(() => this.wake?.()); this.set('playing'); }
    else { speechSynthesis.resume(); this.set('playing'); if (this.waitingForResume) this.wake?.(); }
  }

  /** To the sentence before or after. */
  step(by: number) {
    if (!this.on) return;
    this.jump = Math.max(0, this.at + by);
    // Prepared sentences near the new place stay; anything else would only delay it.
    if (!this.clips.has(this.jump)) this.forget();
    this.interrupt();
  }

  /** The voice or speed changed: this sentence starts again with it. */
  restyle() {
    if (!this.on) return;
    this.forget();
    this.jump = this.at;
    this.interrupt();
  }

  // ---- One sentence ----

  private async say(p: Passage, live: () => boolean) {
    const { voice, speed } = this.hooks.settings();
    if (this.isNatural(p)) {
      let blobs: Blob[];
      const at = this.at;
      const clip = this.clip(at)!;
      const ready = await Promise.race([clip.then(() => true, () => true), new Promise<false>(r => setTimeout(() => r(false), 60))]);
      if (!ready && live() && !this.held) this.set('preparing');
      const stopped = new Promise<'stopped'>(r => { this.wake = () => r('stopped'); });
      let got: Blob[] | 'stopped';
      try { got = await Promise.race([clip, stopped]); }
      catch (err) { if (!live() || this.jump !== null) return; throw err; }
      finally { this.wake = null; }
      if (got === 'stopped' || !live()) return;
      blobs = got;
      for (const b of blobs) {
        await this.play(b);
        if (!live() || this.jump !== null) return;
      }
      this.clips.delete(at - 1);
      return;
    }
    await this.windows(p, voice, speed);
  }

  private isNatural(p: Spoken) { return p.lang === 'en' && naturalState().installed && NATURAL_VOICES.some(v => v.id === this.hooks.settings().voice); }

  private clip(i: number): Promise<Blob[]> | undefined {
    const p = this.list[i];
    if (!p || !this.isNatural(p)) return undefined;
    let c = this.clips.get(i);
    if (!c) {
      const { voice, speed } = this.hooks.settings();
      c = speakNatural(p.text, voice, speed);
      c.catch(() => { if (this.clips.get(i) === c) this.clips.delete(i); });
      this.clips.set(i, c);
    }
    return c;
  }

  private prepare() {
    for (let i = this.at; i <= this.at + AHEAD; i++) this.clip(i);
    for (const i of [...this.clips.keys()]) if (i < this.at - 1 || i > this.at + AHEAD + 1) this.clips.delete(i);
  }

  private async play(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const audio = this.audio = new Audio(url);
    try {
      await new Promise<void>((res, rej) => {
        this.wake = res;
        audio.onended = () => res();
        audio.onerror = () => rej(new Error('Windows could not play the sound.'));
        if (this.held) this.set('paused');
        else audio.play().then(() => { if (this.audio === audio && !this.held) this.set('playing'); }, err => { if (this.audio === audio && !this.held && (err as Error).name !== 'AbortError') rej(err as Error); });
      });
    } finally {
      audio.onended = audio.onerror = null;
      audio.pause();
      if (this.audio === audio) this.audio = null;
      this.wake = null;
      URL.revokeObjectURL(url);
    }
  }

  private async windows(p: Passage, wanted: string, speed: number) {
    const voice = await windowsVoice(wanted, p.lang);
    if (!this.on || this.jump !== null) return;
    // Reading Arabic with an English voice gives nothing useful, so it says so and stops.
    if (!voice && p.lang !== 'en') { this.hooks.problem('no-voice', p.lang); this.stop(); return; }
    await this.untilResumed();
    if (!this.on || this.jump !== null) return;
    this.set('playing');
    await new Promise<void>(res => {
      const u = new SpeechSynthesisUtterance(p.text);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = speed;
      // Stop ends this wait itself: Windows does not always report a cancelled voice.
      const end = () => { u.onend = u.onerror = null; if (this.wake === end) this.wake = null; res(); };
      this.wake = end;
      u.onend = end;
      u.onerror = end;
      speechSynthesis.speak(u);
    });
  }

  // ---- Waiting ----

  private waitingForResume = false;
  private async untilResumed() {
    if (!this.held) return;
    this.waitingForResume = true;
    await new Promise<void>(res => { this.wake = res; });
    this.waitingForResume = false;
    this.wake = null;
  }

  private async wait(ms: number) {
    await new Promise<void>(res => { const t = setTimeout(res, ms); this.wake = () => { clearTimeout(t); res(); }; });
    this.wake = null;
    if (this.on && this.jump === null) await this.untilResumed();
  }

  private interrupt() {
    const wake = this.wake;
    this.audio?.pause();
    speechSynthesis.cancel();
    if (this.held) { this.held = false; speechSynthesis.resume(); }
    wake?.();
  }

  private forget() { this.clips.clear(); forgetNatural(); }

  private finish() {
    this.held = false;
    this.interrupt();
    this.forget();
    restNatural();
    this.current = null;
    this.list = [];
    this.set('off');
    this.hooks.passage(null);
  }

  private set(p: ReadPhase) { if (this.phase !== p) { this.phase = p; this.hooks.phase(p); } }
}

// ---- Windows voices ----

let askedVoices = false;
/** The voices Windows has, once it has listed them; asking too early gives none. */
export async function windowsVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return [];
  const now = speechSynthesis.getVoices();
  if (now.length || askedVoices) return now;
  askedVoices = true;
  return new Promise(res => {
    const done = () => { clearTimeout(t); speechSynthesis.removeEventListener('voiceschanged', done); res(speechSynthesis.getVoices()); };
    const t = setTimeout(done, 700);
    speechSynthesis.addEventListener('voiceschanged', done);
  });
}

/** The chosen Windows voice if it speaks the language, otherwise the best other one that does. */
async function windowsVoice(wanted: string, lang: string): Promise<SpeechSynthesisVoice | null> {
  const all = (await windowsVoices()).filter(v => v.lang.toLowerCase().startsWith(lang));
  return all.find(v => `windows:${v.name}` === wanted) ?? all.find(v => /natural/i.test(v.name)) ?? all[0] ?? null;
}
