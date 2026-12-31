import { rememberSaved } from './features/scripts';
import { tellGraphics } from './ui/graphics';
import { App } from './app';
import { installAgentConnector } from './features/agents';
import * as jobs from './core/jobs';
import { pixelsOf } from './view/pageColour';
import * as engine from './core/engine';
import { Session } from './core/session';
import * as recovery from './features/recovery';
import * as images from './features/images';
import * as decor from './features/decor';
import * as convert from './features/convert';
import * as compare from './features/compare';
import * as xfdf from './features/xfdf';
import * as search from './features/search';
import * as decoders from './features/decoders';
import * as detect from './features/detect';
import * as ocr from './features/ocr';
import * as batch from './features/batch';
import { onHostMessage } from './features/office';
import { installNativePickers, onLocationMessage, rememberLocation } from './features/location';
import * as office from './features/office';
import * as sign from './features/sign';
import * as docmodel from './features/docmodel';
import * as docxEditor from './features/docx-editor';
import { unzipSync, strFromU8 } from 'fflate';
import { logConsole, logError, reportError, toast } from './ui/dom';
import { applyUiTheme, currentUiTheme } from './ui/themes';
import { onFontMessage, restoreAddedFonts, installedFonts, addFontFiles } from './study/fonts';
import { ensureRichCss } from './study/mdthemes';
import { onPageMessage } from './study/publishers';
import * as study from './study/testing';
import * as library from './features/library';
import { makePaperPdf } from './ui/createdoc';
import { GUIDE_VERSION } from './ui/guide';
import { onUpdateMessage } from './features/updates';
import { getSettings, saveSettings } from './core/settings';
import { askNaturalState, onVoiceMessage } from './speech/natural';
import { readWorkspace } from './features/workspace';
import { erasePath } from './core/ink';

logConsole();
// Last line of defence. An unexpected error shows a message and the app carries on.
window.addEventListener('error', e => {
  if (e.message?.includes('ResizeObserver')) return;
  logError(`Uncaught (${e.filename?.split('/').pop() ?? '?'}:${e.lineno})`, e.error ?? new Error(e.message));
  toast(`Something went wrong, but your work is safe: ${e.message}`, 'error');
});
window.addEventListener('unhandledrejection', e => {
  const reason = e.reason as Error | undefined;
  if (reason?.name === 'RenderingCancelledException' || reason?.name === 'AbortError') return;
  reportError('A background task', reason);
});
// A picture, script or style of the app itself that could not be loaded. Such errors do not bubble.
window.addEventListener('error', e => {
  const el = e.target as (HTMLElement & { src?: string; href?: string }) | null;
  if (!(el instanceof HTMLElement)) return;
  const from = el.src || el.href || '';
  logError('Could not load', new Error(`${el.tagName.toLowerCase()} ${from.startsWith('data:') || from.startsWith('blob:') ? from.slice(0, 5) : from.split('/').pop()}`));
}, true);

// The interface theme goes on before anything is drawn, so there is no flash of the wrong colours.
applyUiTheme(currentUiTheme());

ensureRichCss();
void restoreAddedFonts();
// In the Windows app, Open and Save use Windows' own file windows, so each file's path is known.
installNativePickers();
const app = new App(document.getElementById('app')!);
const agentConnector = installAgentConnector(app);

// The Windows app hands over files opened with "Open with" or passed on the command line.
let openQueue: Promise<unknown> = Promise.race([app.ready, new Promise(resolve => setTimeout(resolve, 2000))]);
window.chrome?.webview?.addEventListener('message', e => {
  onHostMessage(e.data as Parameters<typeof onHostMessage>[0]);
  onFontMessage(e.data as Parameters<typeof onFontMessage>[0]);
  onPageMessage(e.data as Parameters<typeof onPageMessage>[0]);
  onLocationMessage(e.data, e.additionalObjects);
  onUpdateMessage(e.data);
  onVoiceMessage(e.data);
  const type = (e.data as { type?: string } | null)?.type;
  // Only "Open with" hands over a file to open; a located file's fresh handle goes to whoever asked.
  const handle = type === 'open' ? e.additionalObjects?.[0] as FileSystemFileHandle | undefined : undefined;
  const path = (e.data as { path?: unknown } | null)?.path;
  if (handle && typeof path === 'string') void rememberLocation(handle, path);
  // One after another, so tabs keep the order the files were handed over in.
  if (handle) openQueue = openQueue.then(() => app.openHandle(handle)).catch(err => reportError('Opening', err));
  if (type === 'close-request') {
    app.closeAllForExit().then(ok => window.chrome?.webview?.postMessage({ type: ok ? 'close-ok' : 'close-cancel' })).catch(err => {
      window.chrome?.webview?.postMessage({ type: 'close-cancel' }); reportError('Closing', err);
    });
  }
});
window.chrome?.webview?.postMessage({ type: 'ready' });
tellGraphics();
askNaturalState();

// Used by the automated tests.
if (location.hostname === 'localhost' || new URLSearchParams(location.search).has('test')) {
  Object.assign(window, { __agentConnector: agentConnector, __fileLocations: { onLocationMessage, installNativePickers, rememberLocation } });
  Object.assign(window, { __naturalVoice: { onVoiceMessage }, __appUpdates: { onUpdateMessage }, __ownerBatch: { getSettings, saveSettings, readWorkspace, erasePath } });
  Object.assign(window, { __pdfy: app, __api: { ...jobs, ...engine, pixelsOf, ...recovery, ...images, ...decor, ...convert, ...compare, ...xfdf, ...search, ...decoders, ...detect, ...batch, ...ocr, ...office, ...sign, ...docmodel, ...docxEditor, ...study, ...library, makePaperPdf, rememberSaved, GUIDE_VERSION, installedFonts, addFontFiles, applyUiTheme, unzipSync, strFromU8, Session } });
}
