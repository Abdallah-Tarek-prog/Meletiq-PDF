# PDFy — Feature List

Goal: everything Xodo does, plus PDFy's own features, without crashing and with low memory use.
Adobe Acrobat is listed as the reference for what a full editor can do.

**Status key**

| Mark | Meaning |
|---|---|
| ✅ | Built and tested by running it |
| 🟡 | Works, with a limit stated in the row |
| 🔵 | Built, but no test has clicked through it yet |
| ⬜ | Not built yet |
| ☁️ | Needs an outside service, so not built |

Last updated 2026-11-17. The November source changes are not installed or released. See "How this was checked" at the end.


## November 17 owner batch (source only)

Built and checked in isolated browser/native tests. See [the batch report](OWNER-BATCH-2026-11-17.md)
for exact counts, remaining baseline test failures, measurements and disk changes.

| Addition | Behaviour |
|---|---|
| Last session | On by default; continuously stores file links, tab order, each pane's selected tab and reading state. Skips missing files with a notice; a file that takes over 8 s keeps opening in the background and its tab appears when ready; unsaved work still uses crash recovery |
| Tab closing | Right-click tabs or empty strip → Close all in that pane; Close others/right stop at a cancelled save prompt |
| Zoom | Auto fit and percentage remain visible. The pages follow the wheel, a pinch or the zoom keys smoothly, each already where it will end up, and are drawn sharp about 0.25 s after you stop. Nothing moves then, and the window does not freeze: on a heavy lecture page the longest pause after a zoom went from 483 ms to 33 ms (2026-12-31). Off in Settings, the page jumps from size to size |
| Text selection | Coincident duplicate PDF text is filtered from the selectable layer, preventing stacked selection backgrounds and duplicated copied words |
| Eraser | Whole stroke or partial stroke, with a Size slider (4–120 px on screen) and a ring pointer of that size; swept cuts split paths, and a gesture is one undo step. Mode and size persist |
| Space scrolling | A tap of Space glides (about 0.3 s) to the top of the next page at the same zoom, so the whole page shows; a page taller than the window goes a screen at a time. Shift+Space goes back. The wheel or a click stops a glide |
| Pages that are slow to draw | The page before and the page after are drawn while you read this one. Pages are drawn beside the window (`draw.worker.js`), so a page with heavy effects, such as soft shadows, never holds up scrolling or zooming, and the pages after it are drawn meanwhile. The two nearest such pages stay drawn, using up to 48 MB each, so coming back is instant. If that worker cannot start, the window draws the pages itself, and heavy ones wait for a pause in scrolling |
| Temporary ink | Edit → More, or Ctrl+I (changeable in Shortcuts); one bounded overlay canvas per visible page, no PDF/save/recovery/undo changes, clear/erase, discarded on tab close |
| Tool sliders | Opacity and thickness with live stroke preview, stored per tool |
| Edge editors | Text and Markdown editors are bounded horizontally to the page and viewport, using the earlier vertical fix's approach |
| Highlights | Click to select, recolour/delete; explicit dictionary double-click still works over them |
| New pages | Paper and page theme (same/light/dark/sepia, ten suggested colour swatches, or any colour from the spectrum picker), same-document default, saved theme metadata; context insertion before/after uses the clicked page's dimensions |
| Windows discovery | Installer/app repair writes searchable description/keywords and the stable AppUserModelID. Disposable shortcut verified; live Start search/index not modified or verified |

---

## 1. PDFy's own features (the reason this app exists)

| Feature | What the user sees | Status |
|---|---|---|
| Paste image directly | Ctrl+V puts the image on the page under the pointer, otherwise the most visible page of the side you are working in; never on another page. Tested with the real Windows clipboard in the real app | ✅ |
| Paste with no document open | A new document is created around the image | ✅ |
| Current-page pasting | Captures the focused document/page before decoding; pointer page wins within that pane, otherwise the most visible page. Images can overlap when full and never flow to another page | ✅ |
| Dark → Light | A dark screenshot becomes a real light version, on exact target colours | ✅ |
| Light → Dark | The same in the other direction | ✅ |
| Style targets | Gemini, ChatGPT, Claude, GitHub, VS Code, Neutral, Sepia. Gemini checked against its real public page. The others are from memory, not measured | 🟡 |
| Custom colours | Choose your own background, panel and text colours | ✅ |
| Match page | Picks light or dark from the page behind the image and matches its background | ✅ |
| Colours keep their meaning | Blue stays blue and red stays red, with readable contrast. Not a negative-photo invert | ✅ |
| Looks like the real theme | Compared with real sites in their real light mode. See the scores below | ✅ |
| Photos stay untouched | Photos inside a screenshot are found and left alone, including on JPEG screenshots | ✅ |
| Non-destructive | One click returns to the exact original until the document is saved | ✅ |
| Hold to compare | Hold a button to see the original | ✅ |
| Convert automatically on paste | Choose Keep, Match page, Light or Dark for all future pastes | ✅ |
| Convert all images at once | One step, one undo | ✅ |
| Theme snip | Drag over anything on a PDF page and convert that area | ✅ |
| Convert whole pages | Light or dark for a page range. Text underneath stays searchable | ✅ |
| Crop pasted image | Theme conversion still works afterwards | ✅ |

**How close a conversion gets to the real thing.** Real sites were captured in their real dark and light modes. PDFy converted one to the other, using the target's colours, and the result was compared pixel by pixel. The number is the average colour error from 0 to 255, where lower is better.

| Site | Before converting | Dark to light | Light to dark |
|---|---|---|---|
| Python docs | 207 | 3.2 | 2.7 |
| Gemini (public start page) | 217 | 4.6 | 11.3 |
| TypeScript handbook | 193 | 14.7 | 14.5 |
| MDN docs | 206 | 16.0 | 14.9 |
| GitHub | 209 | 23.0 | 27.8 |

What is left is mostly design choices no converter can guess, such as GitHub's folder icons being grey in dark mode and blue in light mode, or its header staying black in both. Gemini's conversation screen needs a sign-in, so only its start page has been compared.

---

## 1a. Layout, keys, window and themes (2026-11-06)

Laid out like the Xodo app installed on this PC (Xodo 6.3.4, the Microsoft Store version).

| Feature | What the user sees | Status |
|---|---|---|
| Xodo's layout | One toolbar row with icons and labels. **Read** has Open, Save, Print, Actions, Undo, Edit, the panels (Pages, Outline, Bookmarks, Comments, Search), View and More. **Edit** has the markup and drawing tools, then Figures and Insert, the study tools, shapes, and pictures and signing. Close or Escape goes back to Read | ✅ |
| One Actions menu | Every document tool in one menu, grouped by task (insert, pages, whole file, save as, protect, forms and more). Ctrl+K opens it, and its search finds every tool in the app | ✅ |
| Excalidraw figures | F, the Edit toolbar, Actions or a right-click opens a window to search figures, browse them by topic, or reuse recent ones. They come in as editable shapes or one picture. Get more from the public libraries, open and export Excalidraw files, keep your own figures, and paste or drop drawings on a page. Checked by command-line tests, not yet in the app window | 🔵 |
| Formatting bar | Colours, thickness, angle and the rest for what you select take the place of the file name in the title bar, so nothing covers the page. It is hidden when there is nothing to change. Settings can put it below the tabs, at the bottom or over the page. In each, controls that belong together sit together, the ones for that kind of object first, and thickness, opacity, corners, sizes and angle can be typed. What does not fit goes under More. Checked by command-line tests, not yet in the app window | 🔵 |
| Your own toolbars and favourites | Settings → Window and toolbars, or a right-click on any tool. Checked by command-line tests, not yet in the app window | 🔵 |
| Nothing cut off | Tools that do not fit the window move into More, in the same groups. Actions, Figures and Insert stay on the Edit toolbar | ✅ |
| Xodo's keyboard shortcuts | The same keys as the installed Xodo, read from its own shortcut list: H highlight, U underline, G squiggly, C sticky, I ink, M marker, E eraser, T text box, R square, O oval, L line, A arrow, S signature, K stamper, P pan, Ctrl+M multi-select, Ctrl+L lasso, Ctrl+R read aloud, Ctrl+1 to 9 for documents, F11 full screen | ✅ |
| Changing the shortcuts | F1 lists every shortcut, grouped as in Xodo. Change any key, see clashes, and reset to Xodo's keys | ✅ |
| Keys with an Arabic layout | Shortcuts follow the key's position, so they work while typing Arabic | ✅ |
| Multi-select and lasso | Drag a box, or draw a loop, around objects to select them together | ✅ |
| No Windows title bar | PDFy's own header holds minimise, maximise and close. All four edges and corners resize. Maximised, it fills the screen exactly. Checked in the real app on this PC at 125% scaling | ✅ |
| Moving and snapping the window | Drag the header to move it, double-click to maximise, Snap to screen edges. Built on Windows' own support, but not yet tried with a real mouse | 🔵 |
| Reading controls | Page navigation, Auto fit and zoom percentage. Settings → Window and toolbars → Page number and zoom controls: Hidden (default; Ctrl+G shows them, Ctrl+G again hides them), In the corners, or Bottom bar. Style options appear for the selected tool/object | ✅ |
| Interface themes | 13 rebuilt palettes: Graphite (default dark), Carbon, Slate, Midnight, Mocha, Dracula, Nord, Forest, Ember, Daylight (default light), Paper, Lilac and Sage. Choose under View or Settings → Appearance. Theme text and secondary labels meet 4.5 to 1; focus outlines meet 3 to 1 | ✅ |
| Livelier note themes | Refreshed dark Markdown note themes, plus Tokyo Night, Catppuccin, Dracula and Nord | ✅ |

## 1c. The 2026-11-06 update

| Feature | What the user sees | Status |
|---|---|---|
| Full-screen page editor | The Pages button fills the window with large pages. Tick pages to rotate, duplicate, extract or delete. Drag to reorder (see the 2026-11-10 update). A round + inserts a PDF, a picture or new pages. Settings can switch the button back to the side list | ✅ |
| Create document | The + beside the tabs: Browse file or Create document. Blank, lined, narrow lined, grid, dotted, graph, Cornell notes or music staff; A4, Letter, A5, A3, Legal or Tabloid; portrait or landscape; up to 500 pages. Or a PDF from pictures. The lines are sharp vector lines | ✅ |
| Insert pages | The same papers, inserted before or after a page, or at the end. Right-click > Insert page after gives the new page the colour that is under the pointer | ✅ |
| Pen shortcut from Read | I opens Edit with the pen, even right after typing a thickness | ✅ |
| Colours keep their size | Each colour of each tool keeps its own thickness and opacity | ✅ |
| Pen and tablet settings | Pointer while drawing (cross, dot, pen-size ring, arrow, hidden), only the pen draws, side button (erase, select, move, menu), eraser end, write straight away in Read, smoothing, Shift for straight lines, a test pad that shows what Windows reports | ✅ simulated pen events; 🔵 not yet tried with a real tablet |
| Moving around | Ctrl+wheel and touchpad pinch zoom at the pointer, hold the wheel and move to scroll (let go to stop), or click it once and click again to stop, one-finger move and two-finger pinch on touch screens, optional wheel-zooms setting | ✅ simulated events; 🔵 not yet tried on a real touchpad or touch screen |
| Settings window | Seven sections. Interface themes as live pictures, applied with one click. Make your own theme from five colours, with a readability warning | ✅ |
| Feature guide | Twelve illustrated steps on what PDFy does differently. Opens on the first start and once after each update. Also in Settings and More | ✅ |
| Collections | Named, coloured collections on Home also appear as collapsible tab groups. Rename or recolour a group, drag documents between groups, or close a group while keeping its saved file links. Only a link is kept, never a copy | ✅ |
| Wording | Status texts are full sentences | ✅ |

## 1d. The 2026-11-10 update

| Feature | What the user sees | Status |
|---|---|---|
| Curved, double and control arrows | Edit → Shapes → Lines and arrows: Line, Arrow, Double arrow, Curved line, Curved arrow and Control arrow. A curve is drawn by dragging from start to end; a diamond in its middle bends it (double-click it to straighten). Any line or arrow can be bent the same way. The control arrow passes smoothly through points you click; each point can be dragged afterwards. Saved as curves other PDF apps show | ✅ |
| Line styles and arrowheads | The style bar has Line (solid, dashed, dotted) for lines, arrows and outlined shapes, and Arrow (none, end, start, both) for any line, curve or polyline. Saved so other apps show them too | ✅ |
| Text that does not fit | A text box or callout made too small shows the lines that fit and ends the last one in "…", on screen, when printed and in the saved file | ✅ |
| Word lookup only when asked | Selecting text never opens the dictionary. With Word lookup on, a double-click does; the book button over a selection and D always do | ✅ |
| Page editor reordering | Press a page and move it, with a mouse, pen or (after holding a moment) a finger. The page lifts and follows the pointer, the others slide aside to show where it lands, and the list scrolls near its edges. Tick several to move them together. Keyboard: arrows move between pages, Space ticks, Ctrl+arrows move the ticked pages, Ctrl+Home/End send them to the start or end. "Move to…" sends them to a page number | ✅ |
| Pan and text selection | The page's invisible text sat squashed at the top of each newly shown page until the next zoom, so presses on words panned instead of selecting. Fixed. Pressing in the gap between words or just beside a line now selects text; a lost mouse release can no longer leave Pan stuck; pen strokes and lines only take clicks on themselves, so words under a circled passage stay selectable | ✅ |
| Words in text boxes | With Pan, dragging over the words of a text box, callout or Markdown note selects them; the bar over them copies, looks up, highlights, underlines or strikes them. The marking tools work there too. A mark stays on its words when the box is moved, turned, resized, copied, edited, saved and reopened; the same mark again takes it off. A click chooses the box; its edge or the empty space beside its words moves it. Words of flattened and locked boxes can be selected and marked too | ✅ |
| Flatten some objects | Right-click an object → Flatten into the page, or the Flatten button when objects are chosen. Actions → Flatten some… flattens chosen kinds (pen drawings, lines and arrows, shapes, text boxes, highlights, pictures, notes, measurements) on this page or every page, including annotations from other apps. The rest stay editable. Undo works until saving | ✅ |
| Pictures from other apps | A picture another PDF app placed (usually as a stamp) stays a picture when moved or resized, instead of turning into a "Stamp" box, and is saved with its original look at full quality | ✅ |
| Auto-correct | Fixes common slips as you type in text boxes, callouts, comments, replies and Markdown notes: misspellings ("teh"), missing apostrophes ("dont"), a lone "i", "THe", and a capital at the start of each sentence. English words only; Arabic is left as typed. Backspace straight after a correction puts back what was typed and that word is left alone from then on. Settings → Typing and auto-correct turns each part off | ✅ |
| Two panes: resize and float | A bar between the two panes drags to share the space (double-click for half and half; arrow keys when it has the keyboard). The layout button on the second pane's tab bar, or View, chooses Side by side, Top and bottom, or Floating window: the second document in a window that moves by its tab bar and resizes from any edge or corner. Double-click its tab bar to dock it again. Remembered | ✅ |
| Keyboard navigation | Arrows and Page Up/Down scroll even when a toolbar button has the keyboard. Left and Right turn the page when it is not wider than the window. Tap Space for a screen down (Shift+Space up), hold it to pan. Ctrl+G goes to a page number. Alt+Left and Alt+Right go back and forward through the pages you read in this document: a page counts after 5 seconds on screen without a break, so pages you only pass do not. With an object chosen, Tab and Shift+Tab move to the next or previous one and Enter edits it. In One page view the arrows carry on to the next page | ✅ |

## 1b. Study tools (added 2026-11-05)

All of these are on the **Edit** toolbar, beside the text tools (they had their own Study toolbar until 2026-11-06).

| Feature | What the user sees | Status |
|---|---|---|
| Equations | Type LaTeX with a live preview and a palette of symbols. It lands on the page as a movable, resizable object. Double-click to edit. Saved as sharp vector drawing, and stays editable after reopening | ✅ |
| Markdown notes | Edit formatted text with a toolbar: bold, italic, underline, text colours, headings, bullets, numbering, tasks and highlights. Import .md or switch to Source for Markdown, tables, callouts and equations. Done shows the finished note; double-click to edit again. Formatting survives PDF save/reopen | ✅ |
| Note themes | 12 ready-made looks. Every font, size, spacing and colour can be changed. Editing a ready-made one makes your own copy | ✅ |
| Notes in the saved file | The desktop app saves notes and equations as real vector text, the same as on screen. In testing, three boxes took 0.9 s to save, and 4 ms when unchanged | ✅ |
| Arabic in saved notes | Shows correctly, right to left, as real text. Copying it out of the saved PDF gives the joined letter shapes in display order, because that is how the print engine writes Arabic | 🟡 |
| Any installed font | The font picker lists every font on this PC, 365 on this one, each shown in its own letters. Star to keep at the top. Add your own font files; they are kept and embedded in saved files | ✅ |
| Any colour | Colour field, hue bar, hex and RGB codes, eyedropper for anywhere on screen, ready-made palettes, recent and starred colours | ✅ |
| Quick setups | One click sets fonts, colours, note look, page colours and word lookup: Study notes, Exam revision, Clean report, Night reading, Arabic notes. Save your own. They never change the interface theme | ✅ |
| Word lookup | Turn it on, then double-click a word. Selecting text alone never opens it. A pop-up shows UK and US pronunciation with play buttons, Arabic meanings right to left, and English meanings with examples. Also on the selection bar, the right-click menu and D | ✅ |
| Cambridge, Oxford and Longman inside the pop-up | When online, the pop-up reads each publisher's own page for the word and lays it out in tabs: headword, part of speech, level, UK and US pronunciation, numbered meanings with signposts, and examples. Cambridge English–Arabic adds an Arabic translation for each meaning. Oxford's other entries (such as the verb) are one click. In the real app each page took 0.45 to 0.75 s | ✅ |
| Open the publisher's page | One click opens the full page in a small PDFy window, plus Reverso example sentences and whole-sentence translation | ✅ |
| Pin to the side | The pop-up can stay open at the side of the window while you read | ✅ |
| Read text from a picture | Drag over a pasted screenshot, a scan or any part of a page. The words become invisible text right where they sit: select and copy them, double-click one to look it up, find them with Ctrl+F. Nothing is drawn on the page. Dark screenshots work: 84 words read from the test screenshot | ✅ |
| Hearing words | Online: the publisher's own recordings, including Longman's spoken example sentences; tested playing in the real app. Then Wiktionary's recordings. Offline: a Windows voice. This PC has US English and Arabic voices but no UK voice, so offline UK uses the US voice | ✅ |
| If a publisher changes its page layout | That tab shows "could not read this page" and offers to open it. The reader for that site then needs updating | 🟡 |

**How good the offline dictionary is.** Measured against lists of the most common English words.
Word forms such as "running" and "went" count as found when they lead to the right word.

| Words | Found | Pronunciation (IPA) | Real recording | Arabic from a translation table | Any Arabic |
|---|---|---|---|---|---|
| Top 1,000 | 99% | 98% | 97% | 86% | 90% |
| Top 5,000 | 98% | 94% | 92% | 73% | 81% |
| Top 10,000 | 95% | 89% | 86% | 65% | 74% |

- 497,000 entries in 23 MB. Built from Wiktionary (CC BY-SA 4.0) on 2026-11-05.
- "Any Arabic" adds meanings found by reading Wiktionary's Arabic entries backwards. The pop-up marks those as less certain.
- Words tagged with a dialect, such as Egyptian or Gulf, are shown apart from standard Arabic.
- **Accuracy, checked by reading.** In 40 random words from the top 5,000: 35 were clearly right,
  4 partly right (the right word with a weaker one first, or an untagged dialect form), and 1 wrong.
  This was my own reading, not a formal check.
- The Cambridge English–Arabic button, one click away, is the most reliable source for any single word.

---

## 2. Xodo features

Source: xodo.com tool list and the Xodo app store listings.

### Viewing and reading
| Feature | Status |
|---|---|
| Open with Windows "Open with" or the command line | ✅ |
| One window: a PDF opened from Explorer while PDFy runs becomes a tab in the open window | ✅ real exe, 14 checks |
| Files opened or dropped together open A–Z ("Part 2" before "Part 10") | ✅ real exe; drop tested with a simulated drop, not a real mouse drag |
| Open by file dialog and by drag and drop | ✅ dialog; 🔵 drag and drop with a real mouse |
| Multiple documents in tabs, each retaining its page, both scroll offsets, zoom and layout when switching | ✅ |
| Side-by-side document panes with separate tab bars; move tabs between halves, edit/save either pane, and merge back without closing files | ✅ |
| Natural A–Z tab order from every opening route, including separate Explorer opens, file pickers, drops, collections, history and recovery | ✅ |
| Tabs arranged by hand keep their order: new tabs go at the end instead of re-sorting A–Z; A–Z returns once every tab is closed | ✅ (2026-11-17, browser test) |
| Two arrows left of the tabs slide them along without leaving the open file; they show only when the tabs do not all fit | 🔵 Checked by command-line tests, not yet in the app window |
| Ctrl+Tab goes to the last tab used, like Alt+Tab; hold Ctrl and press Tab again to go further back; Ctrl+Shift+Tab goes the other way; stays within the focused split side | ✅ (2026-11-17, browser test with real key presses) |
| GitHub Releases updates: automatic checks/downloads, checksum verification, installation after the normal save/close flow, and a previous-release backup | ✅ |
| Continuous, single-page and two-page views | ✅ |
| Zoom: fit width, fit page, custom | ✅ |
| Zoom with Ctrl+wheel | ✅ |
| Rotate pages | ✅ |
| Thumbnails panel, click to jump, drag to reorder | ✅ |
| Outline (table of contents) | ✅ |
| User bookmarks, saved into the file's contents list. Ctrl+B toggles, a ribbon marks bookmarked pages, a Bookmarks button on the toolbar | ✅ |
| Text search with highlighted results | ✅ |
| Text selection and copy | ✅ |
| Clickable links and internal jumps | ✅ |
| Night and sepia reading modes | ✅ |
| Reflow (text-only reading) view | ✅ |
| Read aloud | ✅ Natural offline English voice (one 91 MB download), pause, sentence jumps, speed, page marking; other languages use Windows voices |
| Full screen | ✅ |
| Right-click menus on pages, objects and thumbnails | ✅ |
| Right-click on selected text: only Copy text, Look up, Highlight, Underline, Strikeout and Read aloud from here | 🔵 Checked by command-line tests, not yet in the app window |
| Copy image: right-click a picture in the PDF or one you added, and paste it into any program at its own full size | 🔵 Checked by command-line tests with a simulated clipboard, not yet in the app window. A picture the PDF stores in strips copies one strip |
| Shortcuts list (F1), Home, End, Space to pan or scroll, Ctrl+G, Alt+Left and Alt+Right for pages read, Ctrl+A for page text | ✅ |
| Recent files, recently closed (kept 7 days, reopen at the same page, Ctrl+Shift+T) and collections, on the Home screen | ✅ |
| Print | Prepares every page with your edits. Sending to a real printer is not tested | 🟡 |
| Password-protected PDFs open | ✅ |
| Layers show and hide | ✅ |

### Annotating
| Feature | Status |
|---|---|
| Highlight, underline, strikeout, squiggly | ✅ |
| Freehand pen and marker | ✅ |
| Eraser | ✅ |
| Rectangle, ellipse, line, arrow, double arrow, curved line and arrow, control arrow | ✅ |
| Polygon, polyline, cloud | ✅ |
| Dashed and dotted lines | ✅ |
| Text box, with font, bold, italic | ✅ |
| Arabic, Cyrillic, Greek and other languages saved as real, selectable text | ✅ |
| Chinese, Japanese, Korean text saves as a sharp picture, so it is not selectable | 🟡 |
| Callout | ✅ |
| Sticky note comments | ✅ |
| Stamps, standard and custom | ✅ |
| Insert image | ✅ |
| Measure: distance, perimeter, area, with a scale | ✅ |
| Move, resize, recolour, delete | ✅ |
| Bring to front, bring forward, send backward, send to back | ✅ For one or several objects, including pictures, figures and objects already in the file. Right-click, the Order button, Ctrl+] and Ctrl+[ |
| Select several objects, move, align and delete together | ✅ |
| Turn objects freely: a round handle, any angle typed (27 or 27.5), steps only with Shift, and back to upright | 🔵 Ovals, boxes, diamonds, polygons, pen strokes, text, pictures and whole groups. A drag stops at any angle, nothing pulls it to upright or 45°. Kept in the saved file. A turned picture or stamp also reopens with its angle; one changed by another app since, or saved before 2026-12-29 with nothing else added to it, looks the same but counts from 0. Not yet tried in the app window |
| Diagrams: snapping guides, even spacing, groups, arrows that stay connected, arrowhead styles, rounded corners, diamonds | 🔵 Checked by command-line tests, not yet in the app window |
| Hold Ctrl to draw one object after another, also from the end of the last one, with nothing selected in between | 🔵 Same |
| Live preview: thickness, opacity, angle, corners, sizes and colours change on the page while you adjust them. On by default, in Settings → Window and toolbars | 🔵 Same |
| Layers panel for the page's objects: order, rename, lock, hide, animate | 🔵 Same |
| Present full screen (F5), with animations click by click | 🔵 Same |
| Interactive lessons on the page: click through steps with captions, Back and Restart, kept in the PDF | 🔵 Pictures or simple shapes per step. The three buttons also work in Edit with Pan (2026-12-30), where the rest of the lesson is still chosen and moved. Checked by command-line tests and with real clicks in a hidden browser, not yet in the app window |
| Videos that play in their place on the page, with an option to fill the page or start silently by themselves | 🔵 Same. MP4, MOV or WebM up to 100 MB |
| Eyedropper: a colour from anywhere on screen | 🔵 Same |
| Rescale page and Add space, in Actions, for this page or every page | 🔵 Same. They replace the bars at the page edges |
| Comment replies and review status, saved with the file | ✅ |
| Quick bar over selected text | ✅ Look up, read aloud from there, mark, redact, copy |
| Edit annotations made in other apps | ✅ |
| Undo and redo | ✅ |
| Comments list | ✅ |
| Export and import annotations (XFDF) | ✅ |
| Flatten annotations, including ones from other apps: all at once, chosen ones, or chosen kinds | ✅ |
| Add web link | ✅ |
| File attachments, for the whole document | ✅ |
| File attachment pinned to a spot on a page | ✅ |
| Sound annotations | Voice notes record with a level meter, can be heard before keeping, and pin to the page. One click opens a player (play, seek, speed, save a copy, delete), also after saving and reopening. Stored as attached files, not the old PDF sound format, so other PDF apps open them as files | 🟡 |
| Video notes | Record with the camera or the screen plus microphone, watch back, keep, and pin to the page. Stored inside the PDF as an attached file (MP4 where possible, about 9 MB a minute) and played in a small player. Tested with the test browser's fake camera, not yet with a real one | 🟡 |
| AI agents (MCP connector): read pages, add notes, buttons, page actions and files, draw connected diagrams, group, align, turn and animate objects, use Excalidraw figures, present, arrange the toolbars, save. Off until turned on, this PC and Windows account only, every change marked and undoable | ✅ |
| Real-time collaboration | ☁️ |

### Edit and pages
| Feature | Status |
|---|---|
| Edit PDF text. Covers a line with its background and types over it, in the closest standard font. The old text stays underneath unless redacted | 🟡 |
| Merge PDFs | ✅ |
| Split PDF, into a zip | ✅ |
| Delete, rearrange, rotate, duplicate pages | ✅ |
| Insert blank page, insert from PDF or image | ✅ |
| Extract pages | ✅ |
| Crop pages | ✅ |
| Compress PDF. 1.6 MB picture file became 0.2 MB in testing | ✅ |
| Compress, Smart level (first in the list): each picture in the smallest form that still looks the same, saved as a copy | 🔵 Exact forms are tried first, then fewer flat colours, then JPEG. A changed picture is compared with the original in blocks of 16 by 16 pixels, and left as it is when nothing matches, so a picture never gets bigger. One that was changed is marked and never reduced again. Print colours, one see-through colour and turned-round colours are left alone. Checked on made-up pictures in a hidden browser; not yet tried on real files. Batch still uses the Medium level |
| Redact, including search and redact. The page becomes a picture, so the text is truly gone | ✅ |

### Forms and signing
| Feature | Status |
|---|---|
| Fill in forms: text, checkbox, radio, dropdown, list | ✅ |
| Create form fields. Fillable straight away in Read, and what is filled in is saved as the field's value and drawn into the page. Radio choices with one name are one question. "How forms work" explains filling and making | ✅ |
| Form answers in Chinese, Japanese or Korean | Stored in the field, but not drawn into the page, because the font used has no such letters. Apps that draw fields themselves show them | 🟡 |
| Auto-detect fields from blank lines and boxes | ✅ |
| Flatten forms | ✅ |
| Sign: draw, type or image, saved for reuse | ✅ |
| Certificate digital signature. Checked with openssl, which also rejects a tampered copy. Not yet tried in Acrobat | ✅ |
| Create your own digital ID | ✅ |
| Send for e-signature (Xodo Sign) | ☁️ |

### Convert
| Feature | Status |
|---|---|
| JPG, PNG and other images to PDF | ✅ |
| PDF to JPG or PNG | ✅ |
| PDF to Text | ✅ |
| PDF to HTML, with tables and pictures | ✅ |
| PDF to Word: headings, paragraphs, tables, pictures, in reading order. Page layout is simplified, so complex multi-column pages will not match exactly | 🟡 |
| PDF to Excel. Finds columns by where text lines up | 🟡 |
| PDF to PowerPoint. Each page is a picture on a slide, so text is not editable | 🟡 |
| Word to PDF. Headings, styles, lists, tables, pictures, right-to-left. Tested on a hand-built file, not yet on a file from Word itself | 🟡 |
| Excel to PDF. Tested the same way | 🟡 |
| PowerPoint to PDF. Text, pictures, shapes, layouts. No charts or SmartArt yet | 🟡 |
| OCR: scanned to searchable. English only so far | English, Arabic, French, German, Spanish, and Arabic with English. Arabic and English tested | ✅ |
| HEIC to PDF, JPG, PNG. Built, needs a real HEIC photo to test | ✅ |
| DICOM to PDF. Uncompressed scans only | 🟡 |
| PDF to PDF/A. Adds the label and colour profile. Fonts are not embedded yet, so strict validators may object | Adds the label and colour profile, and text you add uses embedded fonts. Fonts already in the original file are not changed, and no formal validator has checked it | 🟡 |
| Validate PDF/A. A quick check of the common requirements, not a formal validator | 🟡 |

### Compare, security, other
| Feature | Status |
|---|---|
| PDF compare: words and pictures, page by page | ✅ |
| Text compare | ✅ |
| Add or remove password (AES-256) | ✅ |
| Scan to PDF with a camera. Built, no camera to test with | Tested with a simulated camera only | 🟡 |
| Office viewer. Office files open as a converted PDF | 🟡 |
| DOCX editor | Text, headings, lists, tables, pictures, right-to-left. Page headers, footnotes and tracked changes are not kept | 🟡 |
| ASK PDF (AI questions about a document) | ☁️ |

---

## 3. Adobe Acrobat features beyond Xodo

Source: Adobe comparison material and third-party Acrobat Standard vs Pro comparisons.
Adobe's own matrix could not be fully read, so treat this list as close, not exhaustive.

| Feature | Status |
|---|---|
| Header, footer and page numbers | ✅ |
| Watermark | ✅ |
| Bates numbering | ✅ |
| Remove hidden information (metadata clean) | ✅ |
| Search and redact | ✅ |
| Edit document properties | ✅ |
| Batch actions on many files | ✅ |
| Form field auto-detect | ✅ |
| Create PDF from a web page | ✅ |
| Accessibility check. A quick check, no auto-tagging | 🟡 |
| Scripts, buttons and page-open actions in PDFs. Runs page-open actions, push buttons, links and form calculations (pdf.js script engine, loaded only when needed). Settings: all PDFs (default since 0.6.0), only PDFs saved on this PC (others ask first), or off. Scripts run in a background worker: one that never ends is stopped after a few seconds and never freezes the window, messages come one at a time with a way to stop them, and one that opens page after page is asked about. They cannot read files. They can open a web page by themselves, also with what was typed into a form; a switch, off by default, shows the address and asks first. Make your own: Button tool and "When this page opens…" (play a video or voice note, go to a page, open a link, show a message, or a hand-written script). Form totals, trust and blocking are tested. Once saved and reopened, a button can be pressed but no longer edited; Adobe Acrobat may not find a video pinned to a page; and a script that never ends can freeze the window | 🟡 |
| Preflight and PDF/X print production | ⬜ |
| PDF portfolios | ⬜ |
| Certificate-based encryption | ⬜ |
| Shared review tracking | ☁️ |
| AI assistant and generative summaries | ☁️ |

---

## 4. Reliability and memory

| Promise | Measured result | Status |
|---|---|---|
| Huge files open fast and are not loaded whole | 3,000 pages open in about 0.3 s. A 144 MB file opens in about 0.1 s | ✅ |
| Only visible pages use image memory | At most 4 pages live, 5.4 megapixels, while jumping around 3,000 pages. Page memory did not grow | ✅ |
| Extreme zoom stays safe | Whole-page canvas capped at 12 megapixels. Visible area is rendered sharply; tested at 6400%. Zoom is limited by browser coordinate safety rather than a fixed 800% cap | ✅ |
| Interface never freezes on heavy work | Longest pause 7 ms during repeated theme conversion. 4K screenshot converts in about 70 ms | ✅ |
| Opening and closing returns memory | Memory did not grow over 12 open and close cycles | ✅ |
| Damaged files give a message, not a crash | Empty, fake and cut-off PDFs refused. Scrambled PDF repaired and opened | ✅ |
| Saved output is checked before replacing a file | Reopened, page count compared, and 4 pages (20 if the file looks damaged), edited ones first, compared with the original without what was added on top. A difference is checked again against a freshly opened original, so a stale screen picture is no longer a reason to refuse a good file | ✅ |
| A save always keeps the real content | If the normal way does not work, the page engine writes a clean copy with the real text and pictures and the save uses that, offered as Save as with the reason shown. The original stays as it is. Pictures of pages are never made unless "Save as pictures when nothing else works" is turned on in Settings (off, marked not recommended), and then only into a separate file. Since 2026-12-30, after a lecture became 67 pictures and 19 MB | ✅ |
| Other programs may touch an open file | Its bytes are kept in memory from the moment it opens (files over 48 MB: from the first edit), so a file that another program rewrites, moves or deletes still saves. If the version on disk really changed, saving asks first: Save as, Replace or Cancel | ✅ |
| Real-world PDFs | 1,055 odd and broken PDFs from the PDF.js test collection: 0 crashes, 0 hangs. 1,038 went through open, edit, save, reopen and compare. 11 need a password, 5 refused as broken, 1 page cannot be drawn. That full run was before the last two small fixes, which were rechecked on 15 of the files | ✅ |
| Files the save engine cannot read | Saved as page pictures with searchable text, and a note. Links, forms and bookmarks from the original are not kept | 🟡 |
| Failed save loses nothing | Tested by forcing a save to fail. Work stays safe, and it offers another place | ✅ |
| Work is recovered after a crash | Forced a crash in the real exe. The document came back, marked unsaved | ✅ |
| Engine crash is survived | Window stays open and reloads | ✅ |
| Error log | `logs\meletiq.log` beside the installed program (`%LOCALAPPDATA%\MeletiqPDF\logs`), outside the folder updates replace: errors and warnings in the page and its background workers, failed saves with the reason, how long each save took, engine crashes with memory at the time, a window that stops responding for 8 seconds, failed starts, and sessions that did not close normally with Windows' own crash note. Each error is written once in full with the last commands used, then counted. No document names or text. Under 4 MB on disk; crash dumps kept to the newest 4. Settings, General and help, opens the folder | ✅ real exe |
| Closing asks about unsaved work | Tested in the real exe | ✅ |
| Save all when several unsaved documents close | One answer saves every document that is closing, one after another. A cancelled chooser, a failed save or a newer edit stops the closing. Checked by command-line tests, not yet in the app window | 🔵 |

**Honest numbers on size and memory**

- The app folder is about 49 MB. 23 MB of that is the offline dictionary and 2 MB the equation engine, both loaded only when used. It uses the WebView2 engine already in Windows 11.
- Memory for all of PDFy's processes together, not counting memory shared with Windows and other apps: 117 MB with nothing open, 160 MB with a normal document, 393 MB at peak with a 144 MB file, back to 150 MB after closing it.
- Settings, "Scrolling and zoom", says whether you have the recommended choices and puts them back in one click. Each choice has a short film of off beside on: Smooth zoom (on), Fast night and sepia (on), Use the graphics card (off, takes effect at the next start) and Save memory (off). Line pages up with the screen (on) is under Rarely needed. The films and pictures take 6 MB and are made by `scripts/settings-clips` from the real app.
- Measured on 2026-12-31 in a real window of 1522 x 794 at 125% on a 165 Hz screen, with an ordinary document: scrolling shows 165 pictures a second with or without the graphics card, night mode 165 (94 with Fast night and sepia off), and zooming 108 (157 with the graphics card).
- The app normally draws without the graphics card, which saves a lot of memory: 314 MB against 1,162 MB with a 67-page lecture of full-page pictures (2026-12-30). It follows the screen's refresh rate, 165 Hz here. In a full-size window it averages 155 frames a second in normal scrolling, 145 in night mode, 147 in sepia and 141 at 300% zoom. Before pages sat on whole screen pixels and night and sepia were painted once per page (2026-12-30), the same file gave 112 to 122, 44, 38 and about 120. With the graphics card on it held 162 to 165, and 152 in very fast scrolling.
- A fully native app would use less memory, but this was the way to get this many features tested in reasonable time.

---

## How this was checked

- **Theme engine and geometry:** 26 automatic tests (`npm test`).
- **Every toolbar and menu command through its real dialog:** 22 tests, with stand-ins only for Windows' own file pickers (`node tests/browser-run.mjs --commands`).
- **One window, A–Z order, crash log, minimise:** 14 tests in the real exe, beside an open PDFy (`node tests/instance-test.mjs`).
- **Features:** 60 tests run inside the app in a hidden Edge window. Most save a real file and read it back with a fresh engine (`node tests/browser-run.mjs`).
- **The real PDFy.exe:** 22 tests, including a forced crash, saving back to disk, and Office files through the real print engine (`node tests/host-test.mjs`).
- **By eye:** screenshots of the tabs, dialogs, panels and themes.
- **Real clipboard:** 6 tests of real Ctrl+V in the real app, for pictures and words (`node tests/clipboard-test.mjs`).
- **Signatures:** verified with openssl.

- **Memory and smoothness:** `node tests/bigfile-test.mjs` and `node tests/scroll-test.mjs`.
- **Real websites:** the theme scores above (`node tests/real-web-test.mjs`).
- **Real mouse and keyboard:** 25 tests that move the mouse, drag and type as a person would, including on rotated pages (`node tests/browser-run.mjs --ui`).
- **The 2026-11-06 update:** 22 tests in a hidden Edge window (`node tests/browser-run.mjs --update`), plus screenshots of every new screen (`--update-visual`). Pen, touch and touchpad input are simulated events, not a real tablet.
- **The 2026-11-10 update:** 10 tests with real mouse and keyboard input in a hidden Edge window, each saving and reading back where it matters (`node tests/browser-run.mjs --fixture new-features-tests.js`). `node tests/make-stamp-fixture.mjs` makes the test file with another app's picture stamp.
- **Study tools:** 26 tests in a hidden Edge window (`node tests/browser-run.mjs --study`), including reading the three publishers' live pages, and 18 in the real exe, including vector saving, the Windows font list, the publishers' pages and recordings, and the reference window (`node tests/study-host-test.mjs`). The live-page tests need the internet.

---

## The look

The layout now follows Xodo's, as asked on 2026-11-06: the same tool layout, the same keys and the same kind of window. The colours are PDFy's own themes. [DESIGN.md](DESIGN.md) records the earlier idea of a page margin for notes, which is not built.
