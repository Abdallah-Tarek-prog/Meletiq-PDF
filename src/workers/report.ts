// Errors and warnings inside a background worker, passed on to the page, which writes them to the error log.

export interface WorkerLog { log: string }

export function reportFrom(scope: DedicatedWorkerGlobalScope) {
  // The offline connector runs the same engine outside a browser, where nobody listens for these.
  if (typeof scope.addEventListener !== 'function') return;
  const send = (what: string, args: unknown[]) => {
    const text = args.map(a => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'object' ? '' : String(a))).filter(Boolean).join(' ').slice(0, 600);
    scope.postMessage({ log: `${what}: ${text}` } satisfies WorkerLog);
  };
  for (const level of ['error', 'warn'] as const) {
    const own = console[level].bind(console);
    console[level] = (...args: unknown[]) => { own(...args); send(level === 'error' ? 'Error' : 'Warning', args); };
  }
  scope.addEventListener('unhandledrejection', e => send('Unhandled', [(e as PromiseRejectionEvent).reason]));
}
