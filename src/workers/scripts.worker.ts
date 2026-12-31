/// <reference lib="webworker" />
// Runs a PDF's own scripts away from the window. A script that never ends only keeps this worker busy, and the page
// stops it (features/scripts.ts). The script engine expects a window, so the few parts it uses are given here.

import { reportFrom } from './report';

export type ToScripts = { start: { engine: string; wasm: string; data: unknown } } | { event: unknown } | { ping: number };
export type FromScripts = { ready: true } | { failed: string } | { update: Record<string, unknown> } | { pong: number } | { flood: true };

interface Sandbox { create(data: unknown): void; dispatchEvent(event: unknown): void }

const scope = self as unknown as DedicatedWorkerGlobalScope & Record<string, unknown>;
const post = (m: FromScripts) => scope.postMessage(m);
/** More than this in a second is a script gone wrong, and would keep the window too busy to answer. */
const MOST_A_SECOND = 3000;

reportFrom(scope);
scope.window = scope;
// Questions need an answer at once, which only the window can give. Messages take another way (see PRELUDE).
scope.alert = () => {};
scope.confirm = () => false;
scope.prompt = () => null;

let since = 0, sent = 0;
scope.addEventListener('updatefromsandbox', e => {
  const now = performance.now();
  if (now - since > 1000) { since = now; sent = 0; }
  if (++sent > MOST_A_SECOND) { if (sent === MOST_A_SECOND + 1) { post({ flood: true }); scope.close(); } return; }
  post({ update: (e as CustomEvent).detail as Record<string, unknown> });
});

let sandbox: Sandbox | null = null;
scope.onmessage = async (e: MessageEvent<ToScripts>) => {
  const m = e.data;
  if ('ping' in m) { post({ pong: m.ping }); return; }
  if ('event' in m) { sandbox?.dispatchEvent(m.event); return; }
  try {
    const { QuickJSSandbox } = await import(/* @vite-ignore */ m.start.engine) as { QuickJSSandbox(wasm: string): Promise<Sandbox> };
    const made = await QuickJSSandbox(m.start.wasm);
    made.create(m.start.data);
    sandbox = made;
    post({ ready: true });
  } catch (err) { post({ failed: String((err as Error)?.message ?? err) }); }
};
