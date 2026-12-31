// The Windows app decides how to draw its window before the page exists, so it keeps this one choice itself.

import { getSettings } from '../core/settings';

export function tellGraphics() {
  try { window.chrome?.webview?.postMessage({ type: 'graphics', on: getSettings().graphicsCard }); } catch { /* Not in the desktop app. */ }
}
