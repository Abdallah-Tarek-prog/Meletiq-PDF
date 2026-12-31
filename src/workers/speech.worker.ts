/// <reference lib="webworker" />
import { encode, Fallback, MAX_TOKENS, Phonemizer, type VoiceData } from '../speech/g2p';

// The pronunciation lists take about 40 MB once unpacked. They live here, and closing the worker
// when reading stops gives all of it back.

export interface SpeechJob { id: number; text: string }
export interface SpeechResult { id: number; parts?: number[][]; error?: string }

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function unpack(name: string): Promise<ArrayBuffer> {
  const r = await fetch(new URL(`vendor/voice/${name}`, scope.location.href).href);
  if (!r.ok) throw new Error('The pronunciation lists are missing.');
  return new Response((await r.blob()).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const ready: Promise<Phonemizer> = (async () => {
  const [words, net] = await Promise.all([unpack('words.json.gz'), unpack('names.bin.gz')]);
  const lists = JSON.parse(new TextDecoder().decode(words)) as Omit<VoiceData, 'net'>;
  return new Phonemizer({ ...lists, net: new Fallback(net) });
})();
ready.catch(() => { /* Reported with the first sentence. */ });

scope.onmessage = async (e: MessageEvent<SpeechJob>) => {
  const { id, text } = e.data;
  try {
    let ids = encode((await ready).say(text));
    const parts: number[][] = [];
    // The voice takes a limited length at a time; a longer sentence is shared out between words.
    while (ids.length > MAX_TOKENS) {
      const space = ids.lastIndexOf(16, MAX_TOKENS), cut = space > 50 ? space : MAX_TOKENS;
      parts.push(ids.slice(0, cut));
      ids = ids.slice(cut);
    }
    if (ids.length) parts.push(ids);
    scope.postMessage({ id, parts } satisfies SpeechResult);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies SpeechResult);
  }
};
