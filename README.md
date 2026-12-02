# Meletiq PDF

A PDF editor for Windows. Everything Xodo does is the goal, plus pasting images and converting
their theme between light and dark, and study tools: a dictionary with Arabic, equations, and
Markdown notes. See [FEATURES.md](FEATURES.md) for what works today.

## How it is laid out

Like the Xodo app: a title bar with the window buttons (there is no Windows title bar), one toolbar row
with two modes, Read and Edit, and an Actions menu with every document tool and a search box. Edit holds
the markup tools and the study tools together (Markdown notes, equations, Read picture, word lookup).
The keyboard shortcuts are Xodo's, and F1 lists and changes them.

Beside the document tabs: the house button opens Home (recent files, documents closed in the last 7 days,
and collections), and the + opens a file or creates a document. Settings (under More) has Appearance,
Pen and tablet, Pages and moving around, Study tools, Quick setups, and General and help. A feature
guide opens on the first start and once after each update.

Each document tab keeps its page, scroll position, zoom and layout when you switch away and return.
Once you drag tabs into your own order, that order is kept and new tabs go at the end (A–Z returns after every tab is closed).
Ctrl+Tab goes to the last tab you used, like Alt+Tab; hold Ctrl and press Tab again to go further back.

New file opening routes insert tabs in natural A–Z order (Part 2 before Part 10), including Explorer,
pickers, drops, history and recovery. Collection members remain together and alphabetized.
Collections appear as coloured, collapsible tab groups. Right-click a group to rename it, change its
colour or close its open tabs; drag a document into a group to add it.

Use the split button beside the tabs, or **View → Side by side**, for two document panes with
independent tab bars. Right-click a tab and choose **Open beside** or **Move to other pane**, or
drag it between halves. Click a pane to control its zoom, page, editing tools and side panels.
Drag the bar between the panes to share the space. The layout button on the second tab bar (or View)
shows them side by side, top and bottom, or the second as a floating window that moves by its tab
bar and resizes from any edge. The split button merges both tab bars again without closing
documents or losing edits.

The source build now reopens the last session by default, including tab order, selected panes,
zoom and reading positions. Settings → Pages and moving around controls this, **Page and zoom controls** (Hidden by default; Floating
or Bottom bar on request; Ctrl+G shows or hides them), and **Smoother zoom (uses more memory)** (on by default). Right-click a tab or empty tab strip
for Close all; tabs also offer Close the others and Close tabs to the right, with normal save prompts.

Edit → More has **Temporary ink** (Ctrl+I) and **Clear temporary ink**. Temporary strokes are screen-only and
last until the tab closes. The eraser's style bar chooses whole or partial strokes and a size (a ring shows it); thickness and
opacity sliders preview and remember each drawing tool. New paper pages offer a theme (suggested colours or any colour from the picker) and paper
style, defaulting to the current document's pages; page right-click menus insert before/after at the
same size. Pasted images always stay on the page targeted at paste time, even during a tab switch.
They may overlap when the page is full; pasting no longer moves them to another page.

**Video notes** (Insert, or right-click a page) record the camera or the screen with your voice. The
recording is saved inside the PDF as an attached file, and plays in the app when its pin is clicked.

**Buttons and page actions**: the Button tool and **When this page opens…** (Insert and Forms) can play a
pinned video or voice note, go to a page, open a link, show a message, or run a script. Scripts run
only in PDFs this app saved on this PC; other files ask first. Settings → Pages and moving around →
**Scripts and actions in PDFs** allows all PDFs or none. "Saved on this PC" is a private list of file
fingerprints, so a PDF from elsewhere cannot claim it.

## Run it

**To install it**, download `Meletiq-PDF-Setup.exe` from the
[latest release](https://github.com/Abdallah-Tarek-prog/Meletiq-PDF/releases/latest) and run it. It installs for
your Windows user only, and adds the .NET 10 Desktop Runtime and WebView2 from Microsoft if they are
missing (Windows may ask for permission for those two). Setup is not signed with a paid certificate, so Windows may
show "Windows protected your PC": choose More info, then Run anyway. Remove it in Windows Settings → Apps.

**From source**, double-click `app/PDFy.exe`. It needs the .NET 10 Desktop Runtime and WebView2.

To add Meletiq PDF to the Start menu and to "Open with" for PDF files, for your Windows user only:

```bash
powershell -ExecutionPolicy Bypass -File scripts/install.ps1
```

`scripts/uninstall.ps1` removes that again.

## Which part does what

| Part | Job | Where |
|---|---|---|
| Windows window | Native window, opens files, restarts the engine after a crash | `host/` |
| One window | A second launch hands its files to the open window and quits | `host/SingleInstance.cs` |
| Crash log | Every kind of failure, with memory at the time, in `%LOCALAPPDATA%\PDFy\pdfy.log` | `host/CrashLog.cs` |
| Page drawing | pdf.js, reads files in pieces on demand | `src/core/engine.ts`, `src/view/viewer.ts` |
| Saving | pdf-lib, in a background worker that stops when idle | `src/workers/edit.worker.ts` |
| Theme conversion | Our own engine, in a background worker | `src/theme/engine.ts` |
| Crash recovery | Writes edits to a local database a few seconds after each change | `src/features/recovery.ts` |
| OCR | Tesseract, loaded only while it runs | `src/features/ocr.ts` |
| Toolbars and menus | The Xodo-style rows, the More overflow, the Actions menu with search | `src/ui/chrome.ts`, `src/app.ts` |
| Keyboard shortcuts | Xodo's keys, matched by key position, and the editor | `src/ui/shortcuts.ts` |
| Auto-correct | Fixes typing slips in text boxes, comments and notes; Settings turns it off | `src/study/autocorrect.ts` |
| Window frame | No Windows caption, resize at every edge, header buttons | `host/FramelessWindow.cs` |
| Themes | Thirteen interface themes, with matching live previews and custom themes | `public/themes.css`, `src/ui/themes.ts` |
| Study tools | Dictionary, read from picture, equations, Markdown notes, fonts, colours, quick setups | `src/study/` |
| Page editor | All pages full screen: tick, rotate, delete, insert, drag to reorder | `src/ui/pageeditor.ts` |
| New documents | Blank, lined, grid, dotted, graph, Cornell and music paper, written as a small real PDF | `src/ui/createdoc.ts` |
| Home and library | Recent files, recently closed (7 days), collections. Keeps links to files only | `src/ui/home.ts`, `src/features/library.ts` |
| Settings | The Settings window, theme gallery and your own theme | `src/ui/settings.ts`, `src/ui/themes.ts` |
| Feature guide | The illustrated tour | `src/ui/guide.ts` |
| Voice notes | Recording with a level meter, and the player | `src/ui/voice.ts` |
| Video notes | Camera or screen recording, and the player | `src/ui/video.ts` |
| Buttons, page actions, scripts | Runs them, decides which files may, and writes them when saving. pdf.js's script engine loads only when a PDF really has a script | `src/features/scripts.ts`, `src/core/actions.ts`, `src/ui/actions.ts` |
| AI agents | The MCP connector | `host/Agents.cs`, `host/AgentWindow.cs`, `src/features/agents.ts` |
| Moving around | Ctrl+wheel and pinch zoom, wheel-click auto-scroll, touch | `src/view/gestures.ts` |
| Pen and tablet | Pen buttons, pen-only drawing, pointer shapes, per-colour sizes | `src/view/tools.ts` |
| Notes and equations in saved files | Printed by the engine into a small PDF, placed as real vector text | `src/study/box.ts`, `host/Program.cs` |
| Offline dictionary | Wiktionary data, split into small files that load on demand | `vendor-dict/`, built by `scripts/build-dictionary.mjs` |
| Publishers' pages | The Windows app reads the Cambridge, Oxford or Longman page for a looked-up word. PDFy takes out the words, pronunciations and recording addresses and lays them out again | `host/Program.cs`, `src/study/publishers.ts` |
| Equation engine | MathJax, loaded the first time an equation is needed | `vendor-math/` |

## Build

```bash
npm install
```

```bash
npm run build
```

```bash
dotnet publish host/PDFy.Host.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:DebugType=none -o app
```

Then copy `dist` to `app/web`.

## AI agents (MCP connector)

Agents can read and edit PDFs in the running app. Like HopDrop, `PDFy.exe --mcp` speaks MCP over
standard input/output and forwards tools through a Windows named pipe restricted to the current
Windows user. It opens no network listener, needs no token or pairing, and does not start the app.
Access is **off by default**: enable **Settings → General and help → AI agents** in the app you use.
Turning it off blocks further requests, including reads and saves.

The agent first lists documents, reads the requested page, then adds an explanation, button or file.
Edits appear immediately, including on background tabs, without changing the selected tab. Notes
and file pins have an **Agent** badge and author `Agent: <MCP client name>`; button captions include
`[Agent]` and their tooltip identifies the client. These marks remain after saving and reopening.
Page-action changes leave an agent-authored sticky note. Each editing call is one undo step with
an `Agent: …` label. Reading, opening and saving do not create dummy undo steps; saving preserves
the edit history and uses the usual safe write and file windows. A cancelled save reports unsaved work.

| Tool | What it does |
|---|---|
| `list_documents` | Names, ids, page counts, front tab and unsaved state |
| `read_page` | PDF/OCR text, annotations, file buttons, bounds and opening action; does not run actions |
| `add_note` | Plain text, sticky or Markdown explanation |
| `add_button` | Caption plus page, http(s) link, pinned-file playback, message or JavaScript action |
| `set_page_open_action` | Set an action or remove it with `null`; its attribution note undoes with it |
| `pin_file` | Embed a local video, audio or other file, up to 50 MB per call |
| `save_document` | Normal app Save for the specified document; the owner completes any file window |
| `open_document` | Open a PDF from a full local disk path; may ask for its password |

Use document ids from `list_documents`, page numbers starting at 1, and optional rectangles
`[left, bottom, right, top]` in PDF points before rotation, with a bottom-left origin. Without a
rectangle, the connector avoids text and existing annotations. If no suitable space fits, it asks
for a position or a smaller sticky note. Use a distinct pinned filename for playback actions.
JavaScript runs in the existing PDF sandbox; other languages can be explanation text or pinned files.
Agent scripts saved on this PC follow the same fingerprint trust as scripts written by the owner.
Saving a PDF with previously untrusted scripts does not silently trust those pre-existing scripts.

### Connect Claude Code

1. In Meletiq PDF, open **Settings → General and help** and turn on **AI agents**.
2. Press **Copy the setup line**, paste it into a terminal and press Enter. It looks like this, with the
   path of your copy of the app:

   ```powershell
   claude mcp add --scope user --transport stdio meletiq-pdf -- "<path>\PDFy.exe" --mcp
   ```

3. Start Claude Code again and check `/mcp`. Keep Meletiq PDF open while the agent works.

Then ask, for example: “Read page 1 of my open PDF and add a Markdown explanation. Leave it unsaved.”
Review the marked result, undo if needed, and save normally or ask the agent to save. If the app is
closed, tools say so. After a disconnection or engine restart, inspect the document before repeating an
edit: a call may have applied before its reply was lost.

To try the connector from source without touching an installed copy, run `scripts/build-connector.ps1`, then
start `host/bin/Release/net10.0-windows/PDFy.exe` with `PDFY_DEV=1` and `PDFY_TEST_DATA_DIR` set to an empty folder,
and register the agent with the same two variables.

For another MCP client, use the same executable as `command` and `["--mcp"]` as `args`. Registration follows [Claude Code's local stdio instructions](https://code.claude.com/docs/en/mcp#option-3-add-a-local-stdio-server);
the transport follows the [MCP stdio specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio).

Connector checks (only fixture copies and disposable profiles are used):

```powershell
node tests/browser-run.mjs --fixture agent-connector-tests.js
node tests/agent-host-test.mjs
```

The native check requires `scripts/build-connector.ps1` first. That build adds about 46 MB of web
assets under `host/bin/Release/net10.0-windows/web`, plus small host binaries. No packages are added.

The dictionary in `vendor-dict` is already built. To rebuild it from the newest Wiktionary data
(streams about 3 GB, stores nothing large, takes about 30 minutes):

```bash
node scripts/build-dictionary.mjs vendor-dict
```

## GitHub release updates

Meletiq PDF checks public releases at startup and every six hours, downloads newer stable Windows
packages, and verifies GitHub's SHA-256 checksum plus every packaged file. Updates install after
the normal save/close flow; Settings → General and help also offers **Check for updates** and
**Restart to update**. Canceling an unsaved-document prompt cancels the restart. The previous
release stays in `app/.previous-release`; documents and the local data folder are preserved.

Build the release files (the update archive and `Meletiq-PDF-Setup.exe`) with `pwsh -File scripts/package-release.ps1`. After running the relevant
tests and committing/pushing the source, add `-Publish` to publish that exact version to GitHub.
Increase the matching versions in `package.json`, `package-lock.json` and `host/PDFy.Host.csproj`
before the next release. A source push alone does not distribute an app update.

## Test

```bash
npm test
```

| Command | What it tests |
|---|---|
| `npm test` | Unit checks, then the default owner browser suites |
| `node tests/owner-batch-run.mjs` | November owner regressions and relevant existing suites; writes a combined result file, including known baseline failures |
| `PDFY_EXE=<isolated test exe> node tests/owner-session-host-test.mjs` | Real process crash/restart and normal-close session restoration; never use the installed app |
| `dotnet run --project tests/native-shell/ShellTests.csproj` | Five shortcut properties on a disposable link; does not touch the live Start menu |
| `node tests/browser-run.mjs --fixture open-order-tests.js` | A–Z tabs from pickers, drops, separate opens, collections, history and recovery; selected theme is preserved |
| `node tests/browser-run.mjs --fixture split-view-tests.js` | Independent panes, toolbar focus, editing/saving, tab moves, collections, empty-pane opening and narrow-window layout |
| `node tests/browser-run.mjs --fixture auto-scroll-tests.js` | Wheel-click scrolling, cancellation, drawing safety and independent split panes |
| `node tests/browser-run.mjs --fixture markdown-editor-tests.js` | Formatted toolbar, .md import/source, safe rendering, PDF save/reopen and split-pane editing |
| `node tests/browser-run.mjs --fixture markdown-colour-tests.js` | Real mouse palette choices, custom codes, typing colours and pane changes |
| `node tests/browser-run.mjs --fixture updater-ui-tests.js` | Update settings, download/error/ready states and narrow-window layout |
| `dotnet run --project tests/native-update/UpdateTests.csproj` | Package checksums, unsafe archive paths, install backups and rollback on a locked file |
| `node tests/updater-host-test.mjs` | Published-release download and restart, including Cancel on unsaved work; requires `PDFY_OLD_EXE` pointing to an older build with the updater |
| `node tests/browser-run.mjs` | Every feature, in a hidden Edge window |
| `node tests/browser-run.mjs --ui` | Real mouse and keyboard, in a hidden Edge window |
| `node tests/browser-run.mjs --commands` | Every toolbar and menu command through its real dialog |
| `node tests/browser-run.mjs --study` | Study tools: equations, Markdown, dictionary, read from picture, fonts, colours, sets |
| `node tests/browser-run.mjs --update` | The 2026-11-06 additions: pen shortcut, colours, Read picture, voice notes, bookmarks, new documents, page editor, zoom, pen settings, Settings, forms, library, guide |
| `node tests/browser-run.mjs --fixture new-features-tests.js` | The 2026-11-10 additions with real mouse and keys: curved, double and control arrows, "…" in small text boxes, word lookup only when asked, page reordering, Pan and text selection, flattening some objects, pictures from other apps, auto-correct, resizable and floating panes, keyboard navigation. `node tests/make-stamp-fixture.mjs` makes its test file |
| `node tests/browser-run.mjs --fixture forms-review-tests.js` | Form state, radio answers across pages, blank dropdowns and saved list selections. Other review fixtures: `navigation-review-tests.js`, `input-review-tests.js`, `session-review-tests.js` |
| `node tests/browser-run.mjs --update-visual` | Screenshots of the new screens, into `tests/output/shots` |
| `node tests/browser-run.mjs --fixture ui-enhance-visual.js` | Theme and menu screenshots, plus menu/settings bounds at 640, 1024 and 1920 pixels |
| `node tests/study-host-test.mjs` | Study tools in the real `PDFy.exe`: vector saving, Windows fonts, the reference window |
| `node tests/browser-run.mjs --visual` | Screenshots of each screen and every theme, into `tests/output/shots` |
| `node scripts/check-themes.mjs` | Readability contrast of every theme |
| `node tests/host-test.mjs` | The real `PDFy.exe`, including a forced crash |
| `node tests/instance-test.mjs` | One window, A–Z order, crash log and minimise in the real exe. Runs beside an open PDFy. `PDFY_EXE=<path>` tests another build (also for the two tests above) |
| `node tests/clipboard-test.mjs` | Real Ctrl+V in the real exe. Briefly uses your clipboard, then restores it |
| `node tests/real-web-test.mjs` | Theme conversion scored against real websites |
| `node tests/bigfile-test.mjs` | Real memory on a 144 MB file, which is deleted afterwards |
| `node tests/scroll-test.mjs` | Scrolling smoothness in the real exe |

Copy `dist` to `app/web` before the two exe tests. `node tests/make-fixtures.mjs` and
`node tests/make-office-fixtures.mjs` recreate the test files.
The host and study-host tests use temporary profiles to preserve your settings, recent files and recovery data.
