# Meletiq PDF

A PDF editor for Windows. Everything Xodo does is the goal, plus pasting images and converting
their theme between light and dark, and study tools: a dictionary with Arabic, equations, and
Markdown notes. See [FEATURES.md](FEATURES.md) for what works today.

**[Download the Windows installer](https://github.com/Abdallah-Tarek-prog/Meletiq-PDF/releases/latest/download/Meletiq-PDF-Setup.exe)** (Windows 10 and 11, 64-bit).
See [what is new](https://github.com/Abdallah-Tarek-prog/Meletiq-PDF/releases/latest) or [how installing works](#run-it).

## How it is laid out

Like the Xodo app: a title bar with the window buttons (there is no Windows title bar), one toolbar row
with two modes, Read and Edit, and an Actions menu with every document tool and a search box. Edit holds
the markup tools and the study tools together (Markdown notes, equations, Read picture, word lookup).
The keyboard shortcuts are Xodo's, and F1 lists and changes them.

Beside the document tabs: the house button opens Home (recent files, documents closed in the last 7 days,
and collections), and the + opens a file or creates a document. Settings (under More) has Appearance,
Scrolling and zoom, Window and toolbars, Pen and tablet, Opening and saving, Study tools, Typing and auto-correct,
Quick setups, and General and help, with a search box over all of them. A feature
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
zoom and reading positions (Settings → Opening and saving). Settings → Window and toolbars has **Page number and zoom controls**
(Hidden by default; In the corners or Bottom bar on request; Ctrl+G shows or hides them), and Settings → Scrolling and zoom has
**Smooth zoom** (on by default). Right-click a tab or empty tab strip
for Close all; tabs also offer Close the others and Close tabs to the right, with normal save prompts.

Edit → More has **Temporary ink** (Ctrl+I) and **Clear temporary ink**. Temporary strokes are screen-only and
last until the tab closes. The eraser's style bar chooses whole or partial strokes and a size (a ring shows it); thickness and
opacity sliders preview and remember each drawing tool. New paper pages offer a theme (suggested colours or any colour from the picker) and paper
style, defaulting to the current document's pages; page right-click menus insert before/after at the
same size. Pasted images always stay on the page targeted at paste time, even during a tab switch.
They may overlap when the page is full; pasting no longer moves them to another page.

**Which object is on top**: right-click an object, or press **Order** on the bar that appears when you select
it, for Bring to front, Bring forward, Send backward and Send to back. The keys are Ctrl+Shift+], Ctrl+],
Ctrl+[ and Ctrl+Shift+[. Several selected objects move together. The order is kept in the saved file, and
objects stay editable. The page itself is always underneath, form fields are always on top, and white-out
and flattened objects are part of the page.

**The formatting bar** has the colours, thickness, angle and other choices for what you select or draw with. It takes
the place of the file name in the title bar while it is in use; a dot beside the logo still shows unsaved changes.
With nothing to change (no drawing tool, nothing selected, or only something locked) it is gone in every place, and
the file name or the page has its room back.
What does not fit goes under its **More** button. Settings → Window and toolbars puts it in a strip below the
tabs or at the bottom instead, or floating over the page. **Live preview**, in the same place and on by default, shows a
change on the selected object while you drag a slider or type a number. Letting go or pressing Enter keeps it, as one
Undo step, and Escape puts it back.

**Drawing one after another**: hold Ctrl while you draw lines, arrows, curves or shapes, and the tool stays in hand. The
next one can start on the end of the last, and nothing gets selected or moved by accident. Let go of Ctrl to go back to
normal. A shape made of many clicks is finished with Enter or a double-click.

**Copy image**: right-click a picture in the PDF, or one you added, and paste it into any program. It is copied at its
own full size, not as a screenshot. Words over it are left out, while boxes, white-out and redactions over it stay. It
is grey where there is no picture, and a PDF that does not allow copying refuses it. Right-click selected text for a
short menu about only that text.

**Words in text boxes**: with Pan, drag over the words of a text box, callout or Markdown note to select them, as on the
page itself, then copy, look up, highlight, underline or strike them from the bar over the selection. The Highlight,
Underline, Strikeout and Squiggly tools work there too. The mark belongs to the words: it goes with them when the box is
moved, turned, resized, copied or typed in, and marking the same words again takes it off. A click chooses the box, and
its edge or the empty space beside its words moves it. Flattened and locked boxes can be selected from as well; a mark
there lies on top, as on the page.

**Turning**: drag the round handle over a selected object or group. It stops at any angle, and Shift goes in steps
of 15°. The bar takes any angle you type, such as 27 or 27.5, and has a button to put it upright, which a double-click on
the handle does too. A straight line is turned by its ends. A turned object is resized along its own sides.

**Drawing diagrams**: dragged objects line up with each other and the page (Ctrl leaves them free, Shift keeps them
level). Arrows hold on to the shapes they are drawn to and follow them. Ctrl+Alt+G groups and Ctrl+Alt+Shift+G
ungroups; a double-click goes into a group. **Align** lines up and spaces evenly. The **Layers** panel lists the page's
objects to reorder, rename, lock, hide and animate, and **Present** (F5) plays the animations click by click. For more
room to draw, use **Add space** in Actions.

**Lessons and videos on the page** (Insert → **Interactive lesson** or **Video on the page**): a lesson is a list of
steps, each with a caption and a picture or simple shapes. In Read, each click on it goes one step on; Back and Restart
go back. A video plays in its place with its own controls, and can start by itself without sound when its page comes
into view, repeat, or fill the page while it plays. It stops when you leave the page. Both grow with the zoom, work
while presenting, and are kept inside the PDF; other PDF apps show a picture of them. In Edit they are moved and resized
like pictures, and a double-click changes them. A lesson is only data, so nothing in it can run.

**Excalidraw figures** (press F, **Figures** on the Edit toolbar, first in Actions, or right-click a page): search
by name, or pick a topic on the left and then one of its libraries. The figures you used last come first. Click
one, or press Enter for the best match. It lands in the middle of what you see of the page, or where you
right-clicked, as shapes you can edit one by one or as one picture. **Get more** adds public libraries from the internet,
**Open file** reads `.excalidraw` and `.excalidrawlib` files, and **Export** copies or saves drawings for Excalidraw or
keeps them as figures of your own. Drawings copied in Excalidraw can be pasted on a page, and their files dropped on
the window. The libraries are files on this PC; see [Local figure library](#local-figure-library).

**Actions** (Ctrl+K) groups the document tools by task, with Insert and Pages first. Its search finds every tool in
the app, also by everyday words such as "resize" or "combine", and shows where each one lives.

**Rescale page** (Actions, or right-click a page) makes this page or every page the most common size in the PDF, the
same size as another page, a standard size or your own. Everything on a page is scaled evenly and centred. A page with
form fields, a signature or embedded media is refused rather than damaged, and so is a file over 100 MB. When every
page is chosen, such pages are left as they were, the rest change in one undo step, and a message says how many were left.

**Add space** (Actions) adds blank room at any side of this page or of every page, for notes and drawings. What is on
the page keeps its size and place. A minus number takes away space added before, and never cuts the page itself.

**Contents and Bookmarks colours**: the palette button at the top of either list chooses a set of colours, and
the dot on a row colours just that chapter or bookmark. The choice stays on this PC, for a document with the
same name and number of pages. The PDF is not changed, so other people and other PCs do not see it.

**Play video on page entry** (Actions, or Edit → Insert) links a video on this PC to a page, and it plays by
itself when you stop there. Save the document first. Only the link is kept, on this PC: the video is not
copied or put in the PDF, so keep the file where it is, and use a video note to share a video.

**Video notes** (Insert, or right-click a page) record the camera or the screen with your voice. The
recording is saved inside the PDF as an attached file, and plays in the app when its pin is clicked.

**Buttons and page actions**: the Button tool and **When this page opens…** (Insert and Forms) can play a
pinned video or voice note, go to a page, open a link, show a message, or run a script. Scripts run
in any PDF, wherever it came from. They run apart from the window, so one that never ends is stopped and cannot
freeze it, and they cannot read files. They can open web pages by themselves, with an address that may carry what
you typed into a form; **Ask before a PDF opens a web page** in the same settings shows you the address first.
Settings → Opening and saving → **Scripts in PDFs** limits them to PDFs this app saved on
this PC, or turns them off. "Saved on this PC" is a private list of file fingerprints, so a PDF from elsewhere
cannot claim it.

## Run it

**To install it**, download `Meletiq-PDF-Setup.exe` from the
[latest release](https://github.com/Abdallah-Tarek-prog/Meletiq-PDF/releases/latest) and run it. It installs for
your Windows user only, and adds the .NET 10 Desktop Runtime and WebView2 from Microsoft if they are
missing (Windows may ask for permission for those two). Setup is not signed with a paid certificate, so Windows may
show "Windows protected your PC": choose More info, then Run anyway. Remove it in Windows Settings → Apps.

**From source**, follow [Build](#build) first, then double-click `app/Meletiq PDF.exe`. It needs the .NET 10 Desktop Runtime and WebView2.

Updates work from version 0.3.0 on. If your installed version still uses `PDFy.exe`, the update adds `Meletiq PDF.exe` beside it.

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
| Error log | Every kind of failure, with memory at the time, in `logs\meletiq.log` beside the installed program (`%LOCALAPPDATA%\MeletiqPDF\logs`) | `host/CrashLog.cs` |
| Page drawing | pdf.js, reads files in pieces on demand | `src/core/engine.ts`, `src/view/viewer.ts` |
| Saving | pdf-lib, in a background worker that stops when idle | `src/workers/edit.worker.ts` |
| Drawing pages | pdf.js in a worker of its own, with clips smoothed as on a page | `src/workers/draw.worker.ts`, `src/workers/smoothclips.ts` |
| Night and sepia | painted once for each page, in a worker | `src/view/looks.ts`, `src/workers/look.worker.ts` |
| Films in Settings | filmed from the real app in a hidden Edge | `scripts/settings-clips` → `public/settings` |
| Theme conversion | Our own engine, in a background worker | `src/theme/engine.ts` |
| Crash recovery | Writes edits to a local database a few seconds after each change | `src/features/recovery.ts` |
| OCR | Tesseract, loaded only while it runs | `src/features/ocr.ts` |
| Toolbars and menus | The Xodo-style rows, the More overflow, the Actions menu with search. `menus.ts` says which tool goes where | `src/ui/chrome.ts`, `src/ui/menus.ts`, `src/app.ts` |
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
| Order of objects | Which one is on top, on screen and in the saved file | `src/core/stack.ts`, `src/features/looks.ts` |
| Figures, page sizes, list colours, page videos | Excalidraw figures, Rescale page, Contents and Bookmarks colours, videos linked to pages | `src/features/figures.ts`, `src/features/rescale.ts`, `src/ui/navigationColors.ts`, `src/features/pageVideo.ts` |
| AI agents | The MCP connector and its page and drawing tools | `host/Agents.cs`, `host/AgentPages.cs`, `host/AgentDrawing.cs`, `host/AgentObjects.cs`, `host/AgentWindow.cs`, `src/features/agents.ts`, `src/features/agentPages.ts`, `src/features/agentDrawing.ts`, `src/features/agentObjects.ts`, `src/features/agentFigures.ts`; without the app, `scripts/offline-mcp/` |
| Objects and diagrams | Groups, connected arrows, turning, snapping, animation steps, layers, presenting, and the formatting bar | `src/core/objects.ts`, `src/core/steps.ts`, `src/core/records.ts`, `src/view/diagram.ts`, `src/view/snap.ts`, `src/ui/layerlist.ts`, `src/ui/present.ts`, `src/ui/selectionbar.ts` |
| Lessons and videos on the page | What a lesson is and how it is drawn, playing on the page, the windows that make them, and the connector's tools | `src/core/lesson.ts`, `src/features/media.ts`, `src/view/media.ts`, `src/ui/mediaEditor.ts`, `src/features/agentMedia.ts`, `host/AgentMedia.cs` |
| Moving around | Ctrl+wheel and pinch zoom, wheel-click auto-scroll, touch | `src/view/gestures.ts` |
| Pen and tablet | Pen buttons, pen-only drawing, pointer shapes, per-colour sizes | `src/view/tools.ts` |
| Notes and equations in saved files | Printed by the engine into a small PDF, placed as real vector text | `src/study/box.ts`, `host/Program.cs` |
| Offline dictionary | Wiktionary data, split into small files that load on demand | `vendor-dict/`, built by `scripts/build-dictionary.mjs` |
| Publishers' pages | The Windows app reads the Cambridge, Oxford or Longman page for a looked-up word. Meletiq PDF takes out the words, pronunciations and recording addresses and lays them out again | `host/Program.cs`, `src/study/publishers.ts` |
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

Agents can read and edit PDFs in the running app. Like HopDrop, `"Meletiq PDF.exe" --mcp` speaks MCP over
standard input/output and forwards tools through a Windows named pipe restricted to the current
Windows user. It opens no network listener, needs no token or pairing, and does not start the app.
Access is **off by default**: enable **Settings → General and help → AI agents** in the app you use.
Turning it off blocks further requests, including reads and saves.

The agent first lists documents, reads the requested page, then adds an explanation, button or file.
Edits appear immediately, including on background tabs, without changing the selected tab. Notes
and file pins retain the author `Agent: <MCP client name>`. Text and Markdown notes appear without
a badge. Sticky notes and pins show an **Agent** badge. Button captions include `[Agent]` and their
tooltip identifies the client. These settings also apply when you reopen the PDF.
Page-action changes leave an agent-authored sticky note. Each editing call is one undo step with
an `Agent: …` label. Reading, opening and saving do not create dummy undo steps; saving preserves
the edit history and uses the usual safe write and file windows. A cancelled save reports unsaved work.

| Tool | What it does |
|---|---|
| `list_documents` | Names, ids, page counts, front tab and unsaved state |
| `read_page` | PDF and OCR text, annotations from back to front, bounds, rotation and actions. Use `layout: true` for text positions |
| `search_document` | Find a phrase across up to 100 pages at a time, with snippets and a continuation page |
| `render_page` | Preview the page including unsaved edits as a JPEG, without triggering PDF actions |
| `create_document`, `insert_page` | Create a document or add a page with a choice of paper pattern, color and size |
| `duplicate_page`, `move_page`, `rotate_page` | Organize pages in the working document |
| `crop_page`, `extend_page` | Adjust the visible area or add writing space on any edge. Check for previously clipped content |
| `rescale_page` | Match the most common page size, a specific page or custom dimensions |
| `add_bookmark` | Bookmark a page by title |
| `get_navigation_colors`, `set_navigation_colors` | Read or change the Contents and Bookmarks colours: a palette, or one chapter or bookmark. Kept in the app on this PC, outside the PDF, so there is nothing to save or undo |
| `draw_elements` | Add up to 100 styled text boxes, equations, highlights, arrows or shapes in one undo step |
| `add_image` | Fit a local PNG or JPEG up to 20 MB into a rectangle |
| `search_figures`, `inspect_figure`, `preview_figure`, `insert_figure` | Find, read, see and place an offline Excalidraw figure by library and index, as shapes or a picture. Without a rectangle it goes in the middle of the page, even over what is there |
| `get_more_figures`, `add_figures` | Add public libraries from the internet, a library file, or a drawing from a page to the app's own figures. Removing one is only done in the Figures window |
| `insert_excalidraw`, `edit_excalidraw`, `export_excalidraw` | Add a drawing from elements or an `.excalidraw` file, change its elements, and give a page's drawings back as an Excalidraw scene |
| `group_annotations`, `align_annotations` | Group and ungroup; line up or space evenly, with each other or the page |
| `transform_annotations` | Move, scale or turn several annotations or a group as one. `turn` is by some degrees and `angle` is exact, counter-clockwise; 0 puts them upright |
| `animate_annotations`, `present_document` | Set how annotations are revealed, and control a presentation in the app |
| `inspect_media` | List a page's lessons, videos, pinned files, buttons and page-open action with their ids. With `saved` it reads the saved file from the disk instead, to check what was written |
| `add_lesson`, `update_lesson`, `read_lesson`, `preview_lesson` | Put an interactive lesson on a page from data or a `.lesson.json` file, change it, read it and see any step |
| `add_video`, `update_video` | Put an MP4, MOV or WebM on a page to play in its place, set how it plays, or turn a pinned video into one |
| `replaces` in `add_lesson` and `add_video` | Take away an older way to play one file in the same undo step: the page-open action, its note, its button and its pin, each named by id. Refused when one does anything else, was made by the owner, or is still needed |
| `read_color` | Read the colour the page shows at a point |
| `read_toolbars`, `arrange_toolbar` | Read and change the toolbars, the favourites and where the formatting bar sits |
| `update_annotation`, `remove_annotation` | Revise or remove a supported agent annotation by ID. Owner marks and active controls are protected |
| `reorder_annotations` | Put agent annotations over or under the others by ID: `front`, `forward`, `backward` or `back`, such as a picture over a rectangle. The same protections apply |
| `add_note` | Plain text, sticky or Markdown explanation |
| `add_button` | Caption plus page, http(s) link, pinned-file playback, message or JavaScript action |
| `set_page_open_action` | Set an action or remove it with `null`; its attribution note undoes with it |
| `pin_file` | Embed a local video, audio or other file, up to 50 MB per call |
| `save_document` | Normal app Save for the specified document; the owner completes any file window |
| `open_document` | Open a PDF from a full local disk path; may ask for its password |

Use document ids from `list_documents`, page numbers starting at 1, and optional rectangles
`[left, bottom, right, top]` in PDF points before rotation, with a bottom-left origin. Without a
rectangle, notes, buttons and pinned files go to a free spot that avoids text and existing annotations.
If no suitable space fits, the connector asks for a position or a smaller sticky note. Use a distinct pinned filename for playback actions.
JavaScript runs in the existing PDF sandbox; other languages can be explanation text or pinned files.
Agent scripts saved on this PC follow the same fingerprint trust as scripts written by the owner.
Saving a PDF with previously untrusted scripts does not silently trust those pre-existing scripts.

### Local figure library

To populate **Actions → Excalidraw figures**, run `node scripts/import-figures.mjs "<library folder>"`
after building. Alternatively set `MELETIQ_FIGURES` to the folder before running `npm run build`.
Only `.excalidrawlib` files are read. The catalog and compressed data live in `dist/figures`.
Leave the variable unset for releases that should not contain your personal library.

### Connect Claude Code

1. In Meletiq PDF, open **Settings → General and help** and turn on **AI agents**.
2. Press **Copy the setup line**, paste it into a terminal and press Enter. It looks like this, with the
   path of your copy of the app:

   ```powershell
   claude mcp add --scope user --transport stdio meletiq-pdf -- "<path>\Meletiq PDF.exe" --mcp
   ```

3. Start Claude Code again and check `/mcp`. Keep Meletiq PDF open while the agent works.

Then ask, for example: “Read page 1 of my open PDF and add a Markdown explanation. Leave it unsaved.”
Review the marked result, undo if needed, and save normally or ask the agent to save. If the app is
closed, tools say so. After a disconnection or engine restart, inspect the document before repeating an
edit: a call may have applied before its reply was lost.

To try the connector from source without touching an installed copy, run `scripts/build-connector.ps1`, then
start `host/bin/Release/net10.0-windows/Meletiq PDF.exe` with `PDFY_DEV=1` and `PDFY_TEST_DATA_DIR` set to an empty folder,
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
release stays in a `.previous-release` folder beside the program; documents and the local data folder are preserved.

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
| `node tests/stack-unit.mjs` | Order of objects: every move, undo, saving, reopening, flattening and the agent tool, checked on drawn pages. No browser or window; so are all the other `-unit` tests |
| `node tests/objects-unit.mjs`, `node tests/rotation-unit.mjs` | Groups, connected arrows, arrowheads and turning, and what a saved file brings back |
| `node tests/canvas-unit.mjs`, `node tests/snap-unit.mjs` | Dragging, turning, resizing, lining up, connecting, drawing one after another with Ctrl, live preview and adding room to a page, with pointer events on a stand-in page |
| `node tests/selection-bar-unit.mjs`, `node tests/toolbar-unit.mjs` | The formatting bar in each place, when it is hidden, its sliders and numbers and its More button; arranging the toolbars |
| `node tests/close-unit.mjs` | Closing the window or several tabs with unsaved edits: Save all, one by one, cancelled choosers, failed saves, edits made meanwhile and closing twice, with stand-in files |
| `node tests/copy-image-unit.mjs`, `node tests/text-menu-unit.mjs` | Copy image on real small PDFs with a simulated clipboard; the right-click menu on selected text and elsewhere |
| `node tests/marks-unit.mjs`, `node tests/browser-run.mjs --fixture box-words-tests.js` | Highlighted words in text boxes: marking, unmarking, typing around them and reading them back; and with a real mouse, selecting and marking in live, turned, flattened, locked and reopened boxes, notes, callouts and Arabic |
| `node tests/integration-unit.mjs` | How the window uses all this: copies, copied pages, locked objects, keys, and pasted or dropped Excalidraw drawings |
| `node tests/layers-unit.mjs`, `node tests/present-unit.mjs`, `node tests/excalidraw-unit.mjs` | The Layers panel, presenting, and Excalidraw drawings in and out |
| `node tests/lesson-unit.mjs`, `node tests/media-unit.mjs`, `node tests/page-lessons-unit.mjs` | Lessons and videos on the page: the connector and saved files, clicking and playing, and the windows that make them |
| `node tests/agent-objects-unit.mjs`, `node tests/offline-unit.mjs` | The connector's diagram tools, and the offline connector |
| `node tests/agent-model.mjs` | The agent's drawing and page tools on a live document |
| `node tests/rescale-unit.mjs`, `node tests/rescale-ui-unit.mjs` | Rescale page, for one page and for every page: the file it writes, undo and refusals; its window and the Add space window |
| `node tests/figures-unit.mjs` | Reading, drawing, finding and placing Excalidraw figures |
| `node tests/menu-unit.mjs` | Toolbars, the Actions menu and its search, shortcuts and the Figures window, on a small stand-in for the page |
| `node tests/owner-batch-run.mjs` | November owner regressions and relevant existing suites; writes a combined result file, including known baseline failures |
| `PDFY_EXE=<isolated test exe> node tests/owner-session-host-test.mjs` | Real process crash/restart and normal-close session restoration; never use the installed app |
| `dotnet run --project tests/native-shell/ShellTests.csproj` | Five shortcut properties on a disposable link; does not touch the live Start menu |
| `node tests/browser-run.mjs --fixture open-order-tests.js` | A–Z tabs from pickers, drops, separate opens, collections, history and recovery; selected theme is preserved |
| `node tests/browser-run.mjs --fixture split-view-tests.js` | Independent panes, toolbar focus, editing/saving, tab moves, collections, empty-pane opening and narrow-window layout |
| `node tests/browser-run.mjs --fixture slow-pages-tests.js` | Pages drawn ahead, slow pages kept once drawn, and no heavy drawing while scrolling when the window has to draw them itself |
| `node tests/browser-run.mjs --fixture zoom-tests.js` | Nothing moves when a zoom ends, the wheel is followed smoothly, words stay under their text, and pages drawn beside the window look the same |
| `node tests/browser-run.mjs --fixture settings-tests.js` | Every setting is in one place, says what we recommend and can be found by a word, and the films play |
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
| `node tests/study-host-test.mjs` | Study tools in `Meletiq PDF.exe`: vector saving, Windows fonts, the reference window |
| `node tests/browser-run.mjs --visual` | Screenshots of each screen and every theme, into `tests/output/shots` |
| `node scripts/check-themes.mjs` | Readability contrast of every theme |
| `node tests/host-test.mjs` | The Windows app, including a forced crash |
| `node tests/instance-test.mjs` | One window, A–Z order, crash log and minimise in the real exe. Runs beside an open PDFy. `PDFY_EXE=<path>` tests another build (also for the two tests above) |
| `node tests/clipboard-test.mjs` | Real Ctrl+V in the real exe. Briefly uses your clipboard, then restores it |
| `node tests/real-web-test.mjs` | Theme conversion scored against real websites |
| `node tests/bigfile-test.mjs` | Real memory on a 144 MB file, which is deleted afterwards |
| `node tests/scroll-test.mjs` | Scrolling smoothness in the real exe |

Copy `dist` to `app/web` before the two exe tests. `node tests/make-fixtures.mjs` and
`node tests/make-office-fixtures.mjs` recreate the test files.
The host and study-host tests use temporary profiles to preserve your settings, recent files and recovery data.
