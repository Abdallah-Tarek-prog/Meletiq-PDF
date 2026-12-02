# November 17 owner batch — source verification

Branch: `UI_Enhance`. Source and tests updated. Nothing committed, pushed, released or installed.
The owner's running app was not closed. No new npm dependencies.

| # | Request | Result and verification |
|---|---|---|
| 1 | Reopen last session | **Done.** Eight real-process checks cover crash restart, normal close, tab order, focused pane, both reading positions/zoom levels, missing-file skipping, preferences and opt-out. Browser checks also cover selected tabs and persisted state. File links only; unsaved edits retain the normal recovery flow. |
| 2 | Close all from tab bar | **Done.** Tab and empty-strip menus; Close others/right. Browser checks verify save prompts and stopping the batch on Cancel. Close all applies to that pane. |
| 3 | Hide floating corner tools | **Done.** Default status bar; settings toggle and desktop/narrow screenshots checked. |
| 4 | Auto zoom and zoom access | **Done.** Visible Auto menu (fit page/width/100%) and percentage field; fit action clicked in browser tests. |
| 5 | Remove low zoom cap | **Done.** 6400% tested, with bounded base/detail canvases. The remaining limit depends on document dimensions and safe browser coordinates. |
| 6 | Immediate zoom | **Done.** Compositor preview during gestures, delayed sharp redraw, stale-detail cancellation, optional neighbour cache. Settings on/off and response timing measured below. |
| 7 | Grey selection gaps | **Done for reproduced overlapping-text case.** Coincident duplicate PDF text created stacked selection backgrounds and duplicated copied words. Filtering the selectable stream fixes both; PDF bitmap remains unchanged. Synthetic overlapping-text fixture and zoom checks pass. The owner's exact problematic PDF was not available, so an unrelated cause in that file is not ruled out. |
| 8 | Partial eraser | **Done.** Sparse strokes, swept cuts, whole/partial mode, one undo per gesture, redo, temporary ink and remembered mode checked. Geometry tests include repeated points and tangencies. |
| 9 | Paste on current page | **Done.** Reproduced page 6 flowing to page 7 and tab-switch redirection before fixing. Regression checks cover later pages, high zoom, focused split pane, tab changes during decode, pointer outside pages, immediate scroll, partially visible pointer page and rapid pastes. Real Windows Ctrl+V also passes. |
| 10 | Windows search | **Done, actual Start-search result unverified.** Installer/app now refresh description, searchable keywords, dedicated icon and stable AppUserModelID. Five properties verified on a disposable shortcut. Read-only inspection of the live shortcut found correct name/identity, old description and no keywords. No live shortcut or index was changed. |
| 11 | Horizontal editor overflow | **Done.** Applied the bounding approach from bottom-edge fix `ec688de`. Plain text and Markdown editors checked at both edges: no page widening or internal horizontal scroll. |
| 12 | Select highlights | **Done.** Real click, colour change, delete and undo pass. Explicit lookup double-click still works over highlighted words. |
| 13 | Temporary ink | **Done.** Edit → More. Canvas-only display, no annotation/dirty/undo/PDF/recovery changes, eraser, clear, and tab-close disposal checked. |
| 14 | Opacity/thickness sliders | **Done.** Pen, marker and temporary ink ranges, live stroke preview, exact opacity display, separate stored values and persistence across processes checked. Applicable shape tools also use them. |
| 15 | Choose added-page theme | **Done.** New paper/create dialogs offer paper and page theme, with same-document defaults. Selected dark background rendered; paper/theme metadata survives PDF save/reopen. Narrow dialog checked by eye. Imported PDF/image content keeps its own content. |
| 16 | Insert same-size page | **Done.** Before/after context actions, clicked page dimensions, placement and chosen paper/theme checked. |
| 17 | Keyboard navigation | **Verified working.** Real keyboard navigation test plus UI/input suites. |
| 18 | Indicate hidden text | **Fixed now / verified.** Existing plain text/callout ellipsis and saved output pass; added a visible overflow indicator for shortened Markdown notes. Saved Markdown continues fitting the full content. |
| 19 | Curved/control arrows and lines | **Verified working.** Mouse drawing, control points, bending, dashes and PDF save/reopen. |
| 20 | Explicit word lookup only | **Verified working.** Text selection does not open lookup; deliberate double-click with lookup enabled and explicit lookup actions do. |
| 21 | Page ordering UI | **Verified working.** Mouse drag, keyboard moves and Move to action; editor/update tests. |
| 22 | Panning/text-selection glitch | **Fixed now / verified.** Existing text-layer/lost-release regressions pass; margin panning now listens on the full scroller, and focus-loss/next-drag checks pass. |
| 23 | Flatten individual items | **Verified working.** Single object, by kind, imported annotations and saved PDF output; other objects remain editable. |
| 24 | Imported images move as images | **Verified working.** Other-editor stamp fixture moves as a picture and retains its saved appearance. |
| 25 | Auto-correct switch | **Verified working.** Real typing, Backspace reversal and Settings on/off. |
| 26 | Resizable/floating split panes | **Verified working.** Divider mouse/keyboard, stacked panes, floating movement/resizing, independent state and 17 split-view checks. |

## Where the controls live

Settings → **Pages and moving around**: **Reopen last session** (on), **Show floating page controls**
(off), **Smoother zoom (uses more memory)** (on). Status bar: page navigation, **Auto**, percentage.
Edit → **More**: **Temporary ink**, **Clear temporary ink**. Eraser style bar: **Whole stroke** or
**Partial stroke**. Drawing style bars: thickness/opacity ranges and preview.

Pastes stay on their captured page and preserve the reading position. When the page is full,
images can overlap; they no longer flow onto another page.

## Zoom measurement

Same hidden Edge runner, eight-page lined PDF, 40 wheel events, each followed by an animation frame.
These are software response proxies, not physical hand-to-display measurements.

| Measurement | Before, median / p95 | After, median / p95 |
|---|---:|---:|
| Wheel event handler | 1.00 / 1.50 ms | 0.10 / 0.30 ms |
| First animation frame after input | 8.30 / 26.60 ms | 6.00 / 6.20 ms |

A physical touchpad, touch screen and graphics tablet were not available for hands-on verification.

## Test results

`npm run typecheck`: pass. `npm run build`: pass, about 45.9 MiB. `npm test`: **28/28**.
Windows publish succeeded (existing WindowsBase assembly-version warning).

Browser suites: **270/276** functional checks passed, plus one screenshot-capture check.

| Suite | Passed / total |
|---|---:|
| Features | 60/60 |
| Owner batch | 21/21 |
| Earlier new features | 12/12 |
| Update/settings/pages/gestures | 22/22 |
| Split view | 17/17 |
| Tab reading state | 3/3 |
| Session identity | 2/2 |
| Tool review | 12/12 |
| Editing/save review | 18/18 |
| Markdown editor / colours | 9/9 + 5/5 |
| Input review | 6/6 |
| Mouse/keyboard UI | 30/30 |
| Commands | 20/22 |
| Study | 23/26 |
| Recovery review | 6/7 |
| Page context menu | 4/4 |

Native host **22/22**, full-process session restart **8/8**, real clipboard **6/6**, disposable
shortcut metadata **5/5**. Theme contrast: **588/588** pairs pass.

All six remaining browser failures reproduce with untouched HEAD bundles/CSS:
- Commands: Open's fake-handle history error; the assertion that saving clears undo history.
- Study: immediate font choice, immediate colour-code choice, Enter choosing a font.
- Recovery: fixture waits for more imported annotations than its PDF contains.

The HEAD run also fails the updated page-theme chooser test because HEAD has no such chooser;
that is expected, and the current source passes it. No new regression remains in the exercised checks.
Results: `tests/output/owner-batch-results.json`, `tests/output/owner-baseline-results.json`.
The initial tab test used alphabetical-position assumptions/stale DOM, the pan test sent the middle
button with left-button flags, and gesture tests assumed immediate layout. Those checks now use
the actual intended interaction. Tests expecting automatic paste flow were updated for request 9.

## Windows search limit

Windows Search queries are documented as case-insensitive, so changing capitalization alone is not
a reliable app-side repair. The app can supply correct shortcut metadata and notify the shell; it
cannot guarantee Start's index refresh or ranking for ?pdf?. See Microsoft's
[case-sensitivity documentation](https://learn.microsoft.com/en-us/windows/win32/search/-search-sql-casesensitivityinsearches)
and [keywords property](https://learn.microsoft.com/en-us/windows/win32/properties/props-system-keywords).
Actual Start queries remain to be checked after the owner next runs the updated installer/app.

## Disk changes

No action added 200 MB or more. No dependencies downloaded. No pre-existing user files deleted.
All disposable browser/native profiles created for this batch were removed; browser profiles were
about 17?35 MB each, native restart profiles about 8?9 MB. The real clipboard was restored.

Removed our temporary outputs (bytes measured before removal):

| Path, relative to repository | Removed bytes |
|---|---:|
| `.owner-test-host` | 50,499,385 |
| `tests/output/owner-baseline` | 2,740,925 |
| `tests/native-shell/bin` | 221,811 |
| `tests/native-shell/obj` | 258,380 |
| `tests/output/owner-first-pass.json` | 4,419 |

Retained net changes, measured against the initial folder sizes:

| Path/group | Net added |
|---|---:|
| Task-related source, tests and Markdown documentation | about 103 KiB |
| `dist/` | 20,972 bytes (48,117,198 bytes total) |
| `tests/output/` | 270,463 bytes; results and screenshots retained |
| `host/bin/` | 1,024 bytes |
| `host/obj/` | 2,664 bytes |

Net retained growth is about **0.4 MiB**. Cleanup reclaimed 53,724,920 bytes of disposable build/
baseline outputs that this batch created; this is temporary space returned, not deletion of older
owner files. No test profile created during the batch remains.

No owner decision is needed to keep these source changes. Installation/release remains a separate,
explicit request; actual Start search and physical-device feel remain checks for that later run.
