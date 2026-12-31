// The natural voice as the page sees it: whether its files are on this PC, fetching or removing
// them, and one sentence of text in, sound out. The sound itself is made by the Windows app
// (host/NaturalVoice.cs), so nothing that is read ever leaves the PC.

import type { SpeechJob, SpeechResult } from '../workers/speech.worker';

export interface NaturalState { supported: boolean; installed: boolean; downloading: boolean; done: number; total: number; error: string | null }

export const NATURAL_VOICES: { id: string; name: string }[] = [
  { id: 'af_heart', name: 'Heart (woman)' }, { id: 'af_bella', name: 'Bella (woman)' }, { id: 'af_sarah', name: 'Sarah (woman)' },
  { id: 'am_michael', name: 'Michael (man)' }, { id: 'am_fenrir', name: 'Fenrir (man)' }, { id: 'am_puck', name: 'Puck (man)' },
];

let state: NaturalState = { supported: false, installed: false, downloading: false, done: 0, total: 0, error: null };
const listeners = new Set<(s: NaturalState) => void>();
const send = (message: unknown) => window.chrome?.webview?.postMessage(message);

export const naturalState = () => state;
export function onNaturalState(fn: (s: NaturalState) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }

let nextId = 0;
const waiting = new Map<number, { ok(b: Blob): void; no(e: Error): void }>();

/** Messages from the Windows app. Others are ignored. */
export function onVoiceMessage(data: unknown) {
  const m = data as { type?: string; id?: number; audio?: string; error?: string } | null;
  if (m?.type === 'voice-state') {
    state = { ...(m as unknown as NaturalState), supported: true };
    for (const fn of listeners) fn(state);
  } else if (m?.type === 'voice-audio' && typeof m.id === 'number') {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (!w) return;
    if (m.audio) w.ok(new Blob([Uint8Array.from(atob(m.audio), c => c.charCodeAt(0))], { type: 'audio/wav' }));
    else w.no(new Error(m.error ?? 'cancelled'));
  }
}

export const askNaturalState = () => send({ type: 'voice-state' });
export const downloadNatural = () => send({ type: 'voice-download' });
export const cancelNaturalDownload = () => send({ type: 'voice-download-cancel' });
export const removeNatural = () => send({ type: 'voice-remove' });

let worker: Worker | null = null, closing = 0, jobs = 0;
const asked = new Map<number, { ok(p: number[][]): void; no(e: Error): void }>();

function phonemes(text: string): Promise<number[][]> {
  clearTimeout(closing);
  if (!worker) {
    worker = new Worker('speech.worker.js', { type: 'module' });
    worker.onmessage = (e: MessageEvent<SpeechResult>) => {
      const a = asked.get(e.data.id);
      asked.delete(e.data.id);
      if (e.data.parts) a?.ok(e.data.parts); else a?.no(new Error(e.data.error ?? 'No answer'));
    };
    worker.onerror = () => { for (const a of asked.values()) a.no(new Error('The pronunciation step stopped.')); asked.clear(); worker?.terminate(); worker = null; };
  }
  const id = ++jobs;
  return new Promise((ok, no) => { asked.set(id, { ok, no }); worker!.postMessage({ id, text } satisfies SpeechJob); });
}

/** The sound for one sentence, usually a single recording. */
export async function speakNatural(text: string, voice: string, speed: number): Promise<Blob[]> {
  const parts = await phonemes(text);
  return Promise.all(parts.map(tokens => new Promise<Blob>((ok, no) => {
    const id = ++nextId;
    waiting.set(id, { ok, no });
    send({ type: 'voice-speak', id, tokens, voice, speed });
  })));
}

/** Drops sentences asked for but not spoken yet, after a stop, a jump or a change of voice. */
export function forgetNatural() {
  for (const w of waiting.values()) w.no(new Error('cancelled'));
  waiting.clear();
  send({ type: 'voice-forget', upTo: nextId });
}

/** Reading has stopped: the lists are let go soon, unless it starts again. */
export function restNatural() {
  clearTimeout(closing);
  closing = window.setTimeout(() => { worker?.terminate(); worker = null; }, 60_000);
}
