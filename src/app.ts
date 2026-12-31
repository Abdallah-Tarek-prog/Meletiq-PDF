// The main window: document tabs, ribbon, file handling, and all the commands.

import { zipSync, type Zippable } from 'fflate';
import { openPdf, PdfOpenError } from './core/engine';
import { annotBounds, headsOf, noteRect, remapAnnot } from './core/geometry';
import { buildFile, inspectFile, SaveDeclined, SaveProblem, type OtherWay } from './core/jobs';
import { canChange, cloneAnnots, scaleObject, type Edit } from './core/objects';
import { placeBox, toPdf, uid, type Annot, type BuildOptions, type ImageAsset, type Kind, type PageRef, type PdfAction, type Tip } from './core/model';
import { Session } from './core/session';
import { canStack, restack, STACK_MOVES, type StackMove } from './core/stack';
import { compareFiles, diffWords } from './features/compare';
import { exportDocx, exportHtml, exportImages, exportPptx, exportText, exportXlsx, linesOf, toParagraphs, withSavedPdf, type Progress } from './features/convert';
import { addBates, addHeaderFooter, addWatermark, type Pos } from './features/decor';
import { applyRedactions, applyTheme, assetFromBlob, convertAllImages, convertPages, cropImageAnnot, ensureAnalysis, fitSize, makeImageAnnot, samplePageColour, snipRegion } from './features/images';
import { copyPicture, findPicture, type FoundPicture } from './features/copyImage';
import { convertImageFile, isDicom, isHeic, readableImage } from './features/decoders';
import { detectFields } from './features/detect';
import { runBatch } from './features/batch';
import { canPrintToPdf, OFFICE_ACCEPT, officeToPrint, printToPdf } from './features/office';
import { applySignature, createDigitalId, readDigitalId, type DigitalId } from './features/sign';
import { openDocxEditor } from './features/docx-editor';
import { runOcr } from './features/ocr';
import { printPdf } from './features/print';
import { addRecent, dropJournal, listJournals, loadAsset, rememberHandle, restoreAnnots, saveJournal, type Journal } from './features/recovery';
import { exportXfdf, importXfdf } from './features/xfdf';
import { looksToRead, readLooks } from './features/looks';
import { confirmSameFile, locateFile, locateHandle, locationProblem, readableHandle } from './features/location';
import { THEME_STYLES } from './theme/presets';
import { alertDialog, askPassword, cameraDialog, confirmDialog, formDialog, openDialog, progressDialog, signatureDialog, type Field, type ProgressHandle } from './ui/dialogs';
import { $, baseName, clear, downloadBlob, h, icon, logError, logNote, logStep, parseRanges, pickFiles, reportError, safe, toast } from './ui/dom';
import { ImageBar, pasteMode } from './ui/imagebar';
import { getSettings, lastPage, onSettings, rememberPage, saveSettings } from './core/settings';
import { closeMenu, showMenu, type MenuItem } from './ui/menu';
import { Study } from './study/ui';
import { fitMarkdown } from './study/box';
import { mathBoxSize, texToSvg } from './study/math';
import { closeDictionary } from './study/dictpopup';
import { closeWordLayer, reattachWordLayer } from './study/readpicture';
import { colourButton, pickFromScreen } from './ui/colorpicker';
import { fontButton } from './ui/fontpicker';
import { closeVoicePlayer, recordVoice, showVoicePlayer } from './ui/voice';
import { SpeechBar } from './ui/speechbar';
import type { Passage } from './speech/reader';
import type { Box } from './speech/pagetext';
import { closeVideoPlayer, recordVideo, showVideoPlayer, videoExtension } from './ui/video';
import { Panels, type PanelId } from './ui/panels';
import { closeDropdown, showDropdown, ToolRow, windowButtons, type ChromeHooks, type Cmd } from './ui/chrome';
import { actionSections, addSearchWords, everyTool, insertSections, toolbar } from './ui/menus';
import { createDocumentDialog, insertPageDialog, makePaperPdf } from './ui/createdoc';
import { PageEditor } from './ui/pageeditor';
import { Home, type HomeFile } from './ui/home';
import { openSettings, type SettingsSection } from './ui/settings';
import { maybeShowGuide, showGuide } from './ui/guide';
import { addClosed, listClosed, listCollections, listItems, moveCollectionFile, rememberTabOrder, removeClosed, updateCollection, type ClosedFile, type Collection } from './features/library';
import { keyLabel, match, shortcutsDialog } from './ui/shortcuts';
import { applyUiTheme, currentUiTheme, UI_THEMES } from './ui/themes';
import { DASHABLE, isReadingTool, REST_TOOL, ROUNDABLE, Tools, type Tool } from './view/tools';
import { ARRANGE, canPick, type Arrange } from './view/diagram';
import { installGestures } from './view/gestures';
import { toScreen, viewportFor } from './core/model';
import { Viewer, type PageView, type TabViewState } from './view/viewer';
import { pageColourAt } from './view/pageColour';
import { loadGhosts } from './view/widgets';
import { closeScripts, describeAction, fileOpenAction, fingerprint, installScripts, pageInView, rememberSaved } from './features/scripts';
import { actionDialog } from './ui/actions';
import { showAddSpace } from './ui/addSpace';
import { showRescale } from './ui/rescale';
import { showFigures } from './ui/figures';
import { openExcalidraw, pasteExcalidraw } from './ui/figureFiles';
import { changeDetails } from './ui/layerlist';
import { present, presenting } from './ui/present';
import { editMedia, insertLesson, insertVideo } from './ui/mediaEditor';
import { pinnedBlob } from './features/media';
import { angleControl, barPlace, numberField, section, SelectionBar } from './ui/selectionbar';
import { TabArrows } from './ui/tabArrows';
import { onSelectedText } from './ui/textmenu';
import { toolMenu } from './ui/toolbarEditor';
import { setupPageVideo, showPageVideo, pageVideoInView, pageVideosSaved } from './features/pageVideo';
import { readWorkspace, writeWorkspace, type Workspace } from './features/workspace';


const COLOURS = { '#111111': 'Black', '#d92d20': 'Red', '#f79009': 'Orange', '#ffd400': 'Yellow', '#0b8a4f': 'Green', '#1a56db': 'Blue', '#7a5af8': 'Violet', '#ffffff': 'White' };
const STAMPS: [string, string][] = [['APPROVED', '#0b8a4f'], ['REJECTED', '#d92d20'], ['DRAFT', '#1a56db'], ['FINAL', '#0b8a4f'], ['CONFIDENTIAL', '#d92d20'], ['REVIEWED', '#7a5af8'], ['VOID', '#d92d20'], ['COPY', '#475467'], ['FOR COMMENT', '#b54708']];
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const PDF_TYPES: FilePickerType[] =[{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }];
interface PageSpot { session: Session; page: PageRef; point: [number, number] }

function supportsStyle(a: Annot, key: string): boolean {
  if (['whiteout', 'redact', 'link'].includes(a.kind)) return false;
  const text = (a.kind === 'text' || a.kind === 'callout') && !a.markdown;
  switch (key) {
    case 'color': return a.kind !== 'image';
    case 'opacity': return true;
    case 'width': return !['highlight', 'text', 'note', 'stamp', 'image', 'math'].includes(a.kind);
    case 'fill': return ['rect', 'ellipse', 'diamond', 'polygon', 'cloud', 'text', 'callout'].includes(a.kind) && !a.markdown;
    case 'round': return ROUNDABLE.has(a.kind) && !a.field;
    case 'fontSize': return text || !!a.markdown || a.kind === 'math';
    case 'font': case 'fontName': case 'bold': case 'italic': case 'textColor': case 'align': return text;
    case 'mdTheme': return !!a.markdown;
    case 'dash': return DASHABLE.has(a.kind) && !a.field;
    case 'heads': case 'tips': return a.kind === 'line' || a.kind === 'arrow' || a.kind === 'polyline';
    default: return false;
  }
}

/** Objects that can be flattened one by one. Links, fields and pinned files would lose what they do. */
function canFlatten(a: Annot): boolean {
  return !a.flat && !a.field && !['link', 'attachment', 'redact'].includes(a.kind);
}

/** Marks that belong to the text under them. */
const TEXT_MARKS: ReadonlySet<Kind> = new Set<Kind>(['highlight', 'underline', 'strikeout', 'squiggly']);

/** The kinds offered by "Flatten some", in plain words. */
const FLATTEN_GROUPS: readonly { key: string; label: string; kinds: readonly Kind[] }[] = [
  { key: 'ink', label: 'Pen and marker drawings', kinds: ['ink'] },
  { key: 'lines', label: 'Lines and arrows', kinds: ['line', 'arrow', 'polyline'] },
  { key: 'shapes', label: 'Boxes, ovals, diamonds, polygons and clouds', kinds: ['rect', 'ellipse', 'diamond', 'polygon', 'cloud', 'whiteout'] },
  { key: 'text', label: 'Text boxes, callouts and equations', kinds: ['text', 'callout', 'math'] },
  { key: 'marks', label: 'Highlights and text marks', kinds: ['highlight', 'underline', 'strikeout', 'squiggly'] },
  { key: 'pictures', label: 'Pictures, stamps and signatures', kinds: ['image', 'stamp'] },
  { key: 'sticky', label: 'Sticky notes', kinds: ['note'] },
  { key: 'measure', label: 'Measurements', kinds: ['measure'] },
];

function styleTool(a: Annot): Tool | null {
  if (a.markdown) return 'markdown';
  if (a.kind === 'ink') return a.marker ? 'marker' : 'pen';
  if (a.kind === 'measure') return a.measureType === 'area' ? 'area' : a.measureType === 'perimeter' ? 'perimeter' : 'distance';
  return ['image', 'math', 'attachment', 'whiteout', 'redact', 'link'].includes(a.kind) ? null : a.kind as Tool;
}
/** Tools that draw an arrowhead, and the heads to choose from. */
const HEAD_TOOLS: string[] = ['arrow', 'curve-arrow', 'double-arrow', 'control-arrow'];
const TIP_NAMES: Record<Tip, string> = {
  triangle: 'Triangle', 'triangle-outline': 'Triangle, outline', arrow: 'Open arrow', bar: 'Bar', dot: 'Dot', 'dot-outline': 'Dot, outline',
  diamond: 'Diamond', 'diamond-outline': 'Diamond, outline', crow: 'Crow’s foot',
};
const TOOL_HINTS: Partial<Record<Tool, string>> = {
  hand: 'Drag over text to select it, or blank space to pan. Hold Space to pan anywhere; Ctrl+drag selects objects.',
  snip: 'Drag over any area of the page. It is converted to the opposite theme.',
  redact: 'Drag over what should go. Nothing is removed until you press Apply redactions.',
  crop: 'Drag the area to keep.',
  'cert-box': 'Drag where the signature box should appear.',
  'crop-image': 'Drag over the part of the image to keep.',
  'edit-text': 'Click a line of text. Press Enter when done. The old text stays underneath unless redacted.',
  eraser: 'Drag over pen or marker strokes to remove them.',
  'read-picture': 'Drag over an image, a scan or any part of the page. Each word found can then be clicked.',
  markdown: 'Click on the page, then type. It turns into formatted notes when you click away.',
  polygon: 'Click each corner. Double-click or press Enter to finish.',
  'field-text': 'Drag a box where the text field goes, then name it. Press Escape to go back to Read and type in it.',
  'field-check': 'Drag a small box for the tick box, then name it. In Read, click it to tick.',
  'field-radio': 'Drag a small box for this choice. Give choices of one question the same name.',
  'field-dropdown': 'Drag a box, then type the choices, one per line. In Read, click it to choose.',
  'field-list': 'Drag a box, then type the choices, one per line. In Read, several can be chosen.',
  'field-signature': 'Drag where the signature should go. Others can sign there in their PDF app.',
  'field-button': 'Drag where the button goes, then choose what it does: play a video or voice note, go to a page, open a link or show a message. Press Escape to go back to Read and try it.',
  polyline: 'Click each point. Double-click or press Enter to finish.',
  cloud: 'Click each corner. Double-click or press Enter to finish.',
  curve: 'Drag from where the line starts to where it ends. Then drag the diamond in its middle to change the bend.',
  'curve-arrow': 'Drag from the start to where the arrow points. Then drag the diamond in its middle to change the bend.',
  'double-arrow': 'Drag from one end to the other. Hold Shift for straight angles.',
  'control-arrow': 'Click each point the arrow should pass through. Double-click or press Enter to finish. Drag any point afterwards.',
  perimeter: 'Click each point. Double-click or press Enter to finish.',
  area: 'Click each corner. Double-click or press Enter to finish.',
};

interface SplitLayout {
  layout: 'side' | 'stack' | 'float';
  /** The first pane's share of the width (side by side) or height (top and bottom). */
  ratio: number;
  /** The floating window, as shares of the space it floats in. */
  float: { x: number; y: number; w: number; h: number };
}
const SPLIT_KEY = 'pdfy.splitLayout';
const DEFAULT_FLOAT = { x: 0.5, y: 0.08, w: 0.46, h: 0.84 };

function loadSplitLayout(): SplitLayout {
  try {
    const v = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? '{}') as Partial<SplitLayout>;
    const f = v.float;
    return {
      layout: v.layout === 'stack' || v.layout === 'float' ? v.layout : 'side',
      ratio: typeof v.ratio === 'number' && v.ratio >= 0.1 && v.ratio <= 0.9 ? v.ratio : 0.5,
      float: f && [f.x, f.y, f.w, f.h].every(n => typeof n === 'number' && Number.isFinite(n)) ? f : { ...DEFAULT_FLOAT },
    };
  } catch { return { layout: 'side', ratio: 0.5, float: { ...DEFAULT_FLOAT } }; }
}

function saveSplitLayout(v: SplitLayout) {
  try { localStorage.setItem(SPLIT_KEY, JSON.stringify(v)); } catch { /* Storage may be off. */ }
}

interface DocumentPane {
  viewer: Viewer; tools: Tools; imageBar: ImageBar; el: HTMLElement; header: HTMLElement;
  tabs: HTMLElement; arrows: TabArrows; empty: HTMLElement; session: Session | null; mode: 'view' | 'edit';
}

/** Documents that are closed together. */
interface CloseBatch {
  sessions: Session[];
  /** "Save all" was chosen, which answers for every document after that one too. */
  saveAll: boolean;
  /** Documents already settled, with the revision whose edits the user chose to drop, or null when nothing is dropped. */
  agreed: Map<Session, number | null>;
}

export class App {
  sessions: Session[] = [];
  session: Session | null = null;
  private nextTabOrder = 0;
  /** Most recently used tabs first, for Ctrl+Tab. */
  private recentTabs: Session[] = [];
  private tabCycle: { list: Session[]; i: number } | null = null;
  private orderWrites: Promise<unknown> = Promise.resolve();
  private tabGroups = new Map<string, Collection>();
  private collectionRun = 0;
  private ungroupedTabs = new WeakSet<Session>();
  private panes: DocumentPane[] = [];
  private activePane = 0;
  private paneOf = new WeakMap<Session, number>();
  private tabViewStates = new WeakMap<Session, TabViewState>();
  private workspaceTimer = 0;
  private workspaceWrites: Promise<void> = Promise.resolve();
  private restoringWorkspace = true;
  private exiting = false;
  private pointer: { x: number; y: number } | null = null;
  private pasteDocument: { session: Session; users: number; added: boolean; pane: number } | null = null;
  readonly ready: Promise<void>;
  splitView = false;
  private documentWorkspace!: HTMLElement;
  private documentPanes!: HTMLElement;
  /** Each pane's column: its tab bar on top of its document. */
  private paneCols: HTMLElement[] = [];
  /** The bar between the two panes, dragged to share the space. */
  private divider: HTMLElement | null = null;
  /** How the two panes are shown, how the space is shared, and where the floating one sits. */
  private split = loadSplitLayout();
  private pageControls!: HTMLElement;
  private zoomControls!: HTMLElement;
  private passiveStatuses = new Map<number, HTMLElement>();
  private peekControls = false;
  /** A pane too narrow for both floating controls on one line lifts the zoom controls above the page controls. */
  private tightControls = new ResizeObserver(entries => { for (const e of entries) (e.target as HTMLElement).classList.toggle('controls-tight', e.contentRect.width < 560); });
  private readingStatus = h('footer', { class: 'reading-status', 'aria-label': 'Reading controls' });
  private splitButton = h('button', { class: 'icon-btn tab-split', title: 'View PDFs side by side', 'aria-label': 'Side by side', 'aria-pressed': 'false', onclick: () => this.toggleSplitView() }, icon('compareHold', 16));
  private saves = new Map<Session, { promise: Promise<boolean>; again: boolean; saveAs: boolean }>();
  private closing = new Map<Session, Promise<void>>();
  private closingGroup: { batch: CloseBatch; done: Promise<boolean> } | null = null;
  private exitRun: Promise<boolean> | null = null;
  private reloads = new Map<Session, Promise<void>>();
  private styleChanges: Promise<void> = Promise.resolve();
  viewer!: Viewer;
  tools!: Tools;
  panels!: Panels;
  pageEditor!: PageEditor;
  imageBar!: ImageBar;

  private tabsEl = this.makeTabs();
  private draggedTab: Session | null = null;
  private bar = new SelectionBar();
  private styleBar = this.bar.el;
  private titlebar = h('header', { class: 'titlebar' });
  /** Shown beside the logo while the style bar takes the place of the file name. */
  private titleDirty = h('span', { class: 'title-dirty', role: 'img', hidden: true });
  /** The empty part of the title bar before the window buttons, to move the window by. */
  private titleGrab = h('span', { class: 'title-grab' });
  private startEl = h('div', { class: 'start' });
  home!: Home;
  /** The Home screen is showing over the open documents. */
  private showingHome = false;
  /** The page itself is on screen: no Home, page editor or presentation over it, and the window is showing. */
  private seen = false;
  private homeBtn = h('button', { class: 'icon-btn tab-home', title: 'Home: recent files, recently closed and collections', 'aria-label': 'Home', onclick: () => this.toggleHome() }, icon('home', 15));
  private pageInput = h('input', { class: 'page-input', 'aria-label': 'Page number', inputmode: 'numeric' });
  private pageTotal = h('span', null, '');
  private bookmarkBtn = h('button', { class: 'icon-btn small bm-toggle', 'aria-label': 'Bookmark this page', onclick: () => this.toggleBookmark() }, icon('bookmark', 14));
  private zoomInput = h('input', { class: 'zoom-input', 'aria-label': 'Zoom', inputmode: 'numeric' });
  private memEl = h('span', { title: 'Memory the page is using right now' });
  private statusMsg = h('div', { class: 'status-pill', role: 'status', hidden: true });
  /** A short tip for the current tool, at the bottom, so it never covers the page. */
  private titleText = h('div', { class: 'title-text' });
  /** The + at the end of the document tabs: open a file or create a new document. */
  private addBtn: HTMLButtonElement = h('button', {
    class: 'icon-btn tab-add', title: 'Open or create a document', 'aria-label': 'Open or create a document',
    onclick: () => showDropdown(this.addBtn, { sections: [{ name: 'New tab', items: [
      { icon: 'open', label: 'Browse file', title: 'Open a PDF, picture or Office file', key: 'open', run: () => this.openDialog() },
      { icon: 'newDoc', label: 'Create document', title: 'Blank, lined, grid or dotted pages, or a PDF from pictures', key: 'new', run: () => this.createDocument() },
    ] }] }, this.chromeHooks),
  }, icon('plus', 15));
  private chromeHooks: ChromeHooks = { hasDoc: () => !!this.session, keyFor: id => keyLabel(id), arrange: (c, x, y) => toolMenu(this, c, x, y) };
  private row = new ToolRow(this.chromeHooks, 'Tools');
  private cmd!: Record<string, Cmd>;
  private journalTimers = new Map<Session, number>();
  private journalOff = new Map<Session, () => void>();
  private clip: { annots: Annot[]; pageId: string } | null = null;
  private stampLabel = 'APPROVED';
  private signature: Annot['image'] | null = null;
  private measure = this.loadMeasure();
  /** Read aloud: its bar, and the reader behind it. */
  private speech = new SpeechBar({
    changed: () => { if (this.cmd) this.syncRibbon(); },
    passage: (now, before, jumped) => this.followReading(now, before, jumped),
    pageNumber: p => (this.session?.indexOfPage(p) ?? -1) + 1,
  });
  private speechBar = this.speech.el;
  reading: 'normal' | 'night' | 'sepia' = 'normal';
  study!: Study;

  constructor(root: HTMLElement) {
    const viewerEl = h('div', { class: 'viewer', tabindex: 0, 'aria-label': 'Document' });
    this.viewer = new Viewer(viewerEl, this.tabViewStates);
    this.tools = new Tools(this.viewer);
    this.panels = new Panels(this);
    this.pageEditor = new PageEditor(this);
    this.home = new Home(this);
    this.startEl.append(this.home.el);
    this.imageBar = new ImageBar(this.viewer, () => this.deleteSelection(), () => {
      this.cropTarget = this.viewer.selection;
      this.tools.setTool('crop-image');
    }, e => this.stackMenu(e), () => angleControl(this.panes[0].tools));
    this.study = new Study(this);
    this.cmd = this.defineCommands();

    const leftArrows = new TabArrows(this.tabsEl);
    const leftHeader = h('div', { class: 'pane-tabbar active', 'data-pane': '0' }, this.homeBtn, leftArrows.el, this.tabsEl, this.addBtn, this.splitButton);
    const leftPane = h('div', { class: 'stage document-pane active', 'data-pane': '0', role: 'region', 'aria-label': 'Left document pane' }, viewerEl);
    const empty = this.emptyPane(0);
    leftPane.append(empty);
    this.panes.push({ viewer: this.viewer, tools: this.tools, imageBar: this.imageBar, el: leftPane, header: leftHeader, tabs: this.tabsEl, arrows: leftArrows, empty, session: null, mode: 'view' });
    this.tightControls.observe(leftPane);
    this.bindPaneFocus(0);
    this.installPdfScripts();
    const leftCol = h('div', { class: 'pane-col', 'data-pane': '0' }, h('div', { class: 'tabstrip' }, leftHeader), leftPane);
    this.paneCols.push(leftCol);
    this.documentPanes = h('div', { class: 'document-panes' }, leftCol);
    this.documentWorkspace = h('div', { class: 'document-workspace' }, this.documentPanes);

    // One shared toolbar follows the selected document pane.
    this.titlebar.append(h('div', { class: 'brand' }, h('img', { src: 'brand/app-icon.svg', width: 20, height: 20, alt: '' }), h('span', null, 'Meletiq PDF')),
      this.titleDirty, this.titleText, h('span', { class: 'title-grab' }), this.titleGrab, ...[windowButtons(() => this.syncReading())].filter(b => b !== null));
    root.append(
      this.titlebar,
      h('div', { class: 'toolbar' }, this.row.el),
      h('main', { class: 'workspace' }, this.panels.host, this.documentWorkspace, this.pageEditor.el),
    );
    leftPane.append(this.startEl,
        this.pageControls = h('div', { class: 'page-pill', role: 'group', 'aria-label': 'Page' },
          h('button', { class: 'icon-btn small', title: 'Previous page', 'aria-label': 'Previous page', onclick: () => this.viewer.goTo(this.viewer.current - 1) }, icon('chevLeft', 14)),
          this.pageInput, h('span', { class: 'of' }, '/'), this.pageTotal,
          h('button', { class: 'icon-btn small', title: 'Next page', 'aria-label': 'Next page', onclick: () => this.viewer.goTo(this.viewer.current + 1) }, icon('chevRight', 14)),
          h('span', { class: 'pill-sep' }), this.bookmarkBtn),
        this.zoomControls = h('div', { class: 'zoom-pill', role: 'group', 'aria-label': 'Zoom' },
          h('button', { class: 'icon-btn small', title: 'Fit width', 'aria-label': 'Fit width', onclick: () => this.viewer.setFit('width') }, icon('fitWidth', 14)),
          h('button', { class: 'icon-btn small', title: `Zoom out (${keyLabel('zoom-out')})`, 'aria-label': 'Zoom out', onclick: () => this.zoomBy(0.85) }, icon('zoomOut', 14)),
          this.zoomInput,
          h('button', { class: 'icon-btn small', title: `Zoom in (${keyLabel('zoom-in')})`, 'aria-label': 'Zoom in', onclick: () => this.zoomBy(1.18) }, icon('zoomIn', 14))),
        this.statusMsg, this.speechBar);
    this.zoomControls.prepend(h('button', { class: 'btn small', 'aria-label': 'Auto zoom', 'aria-haspopup':'menu', title: 'Choose fit page, fit width or actual size', onclick: (e: MouseEvent) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      showMenu(r.left, r.top, [
        { label: 'Fit page', icon: 'fitPage', run: () => this.viewer.setFit('page') },
        { label: 'Fit width', icon: 'fitWidth', run: () => this.viewer.setFit('width') },
        { label: 'Actual size (100%)', run: () => this.viewer.setScale(1) },
      ]);
    } }, icon('fitPage', 14), 'Auto'));
    this.paneCols[0].append(this.readingStatus);

    this.setMode('view');
    // Catch up on redraws skipped while a number box was focused, once focus has really left the bar.
    // Moving within the bar keeps its controls, so Tab and clicks land where they were aimed.
    this.styleBar.addEventListener('focusout', e => {
      if (this.styleBar.contains(e.relatedTarget as Node | null)) return;
      setTimeout(() => { if (!this.styleBar.contains(document.activeElement)) this.drawStyleBar(); }, 0);
    });
    this.drawStyleBar();
    this.wire();
    this.buildSelBar();
    this.refresh();
    void this.drawStart();
    setupPageVideo(this);
    this.ready = this.checkRecovery().then(() => this.restoreWorkspace()).catch(err => console.warn('Recovery', err)).finally(() => {
      this.restoringWorkspace = false; this.scheduleWorkspace(); void maybeShowGuide(); void this.collectionsChanged();
    });
    setInterval(() => this.updateMemory(), 3000);
  }

  /** Opens the file beside the current one, in the order of the tab bar. After the last comes the first. */
  stepTab(step: -1 | 1, pane = this.activePane) {
    const list = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === pane);
    if (!list.length) return;
    const at = list.indexOf(this.panes[pane].session!);
    const next = list[at < 0 ? 0 : (at + step + list.length) % list.length];
    this.hideHome();
    this.activate(next);
  }

  private makeTabs() {
    return h('div', { class: 'doc-tabs', role: 'tablist', 'aria-label': 'Documents',
      ondragover: (e: DragEvent) => this.dragTabOver(e), ondrop: (e: DragEvent) => this.dropTab(e),
      ondragleave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) this.clearTabDrop(); },
      oncontextmenu: (e: MouseEvent) => {
        if ((e.target as Element).closest('.doc-tab, .tab-group-toggle')) return;
        e.preventDefault();
        const pane = this.panes.findIndex(p => p.tabs === e.currentTarget);
        showMenu(e.clientX,e.clientY,[{label:'New document',icon:'newDoc',run:()=>{this.focusPane(pane);return this.createDocument();}},{label:'Open file…',icon:'open',run:()=>{this.focusPane(pane);return this.openDialog();}},null,{label:this.splitView?'Close all on this side':'Close all',icon:'close',run:()=>this.closeTabs(this.sessions.filter(s=>(this.paneOf.get(s)??0)===pane))}]);
      },
    });
  }

  private emptyPane(index: number) {
    return h('div', { class: 'pane-empty', hidden: true }, h('p', null, 'Open a document in this pane.'),
      h('button', { class: 'btn', onclick: safe(() => { this.focusPane(index); return this.openDialog(); }, 'Opening') }, 'Open PDF…'));
  }

  private bindPaneFocus(index: number) {
    const pane = this.panes[index];
    for (const element of [pane.el, pane.header]) {
      element.addEventListener('pointerdown', () => this.focusPane(index), true);
      element.addEventListener('focusin', () => this.focusPane(index));
    }
  }

  /** Change which document the shared toolbar and panels control, without reattaching either view. */
  private focusPane(index: number) {
    if (index === this.activePane || !this.panes[index] || (index === 1 && !this.splitView)) return;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && [this.styleBar, this.pageControls, this.zoomControls].some(control => control.contains(focused))) focused.blur();
    this.panes[this.activePane].mode = this.mode;
    this.tools.cancel(); this.tools.commitEdit(); this.stopReading();
    closeWordLayer(); closeDictionary(); closeVoicePlayer(); closeVideoPlayer();
    this.activePane = index;
    const pane = this.panes[index];
    this.viewer = pane.viewer; this.tools = pane.tools; this.imageBar = pane.imageBar; this.session = pane.session;
    this.showingHome = false;
    pane.el.append(this.startEl, this.pageControls, this.zoomControls, this.statusMsg, this.speechBar);
    this.mode = pane.mode; this.setMode(pane.mode);
    this.panels.attach(this.session); this.pageEditor.attach(); this.imageBar.sync();
    pageVideoInView();
    this.zoomInput.value = `${Math.round(this.viewer.scale * 100)}%`;
    this.selBar.hidden = true;
    // Keep the tab under a pointer or keyboard event in the DOM until its action has run.
    this.refresh(false); void this.drawStart();
    if (!pane.el.contains(document.activeElement) && !pane.header.contains(document.activeElement)) pane.viewer.scroller.focus({ preventScroll: true });
  }

  private ensureSplitView() {
    if (!this.panes[1]) {
      const tabs = this.makeTabs(); tabs.setAttribute('aria-label', 'Right documents');
      const viewerElement = h('div', { class: 'viewer', tabindex: 0, 'aria-label': 'Right document' });
      const viewer = new Viewer(viewerElement, this.tabViewStates), tools = new Tools(viewer);
      const imageBar = new ImageBar(viewer, () => this.deleteSelection(), () => { this.cropTarget = viewer.selection; tools.setTool('crop-image'); }, e => this.stackMenu(e), () => angleControl(tools));
      const home = h('button', { class: 'icon-btn tab-home', title: 'Home', 'aria-label': 'Home in right pane', onclick: () => this.toggleHome() }, icon('home', 15));
      const add = h('button', { class: 'icon-btn tab-add', title: 'Open or create a document in the right pane', 'aria-label': 'Open or create in right pane', onclick: () => showDropdown(add, { sections: [{ name: 'New tab', items: [
        { icon: 'open', label: 'Browse file', run: () => this.openDialog() },
        { icon: 'newDoc', label: 'Create document', run: () => this.createDocument() },
      ] }] }, this.chromeHooks) }, icon('plus', 15));
      const layoutBtn: HTMLButtonElement = h('button', { class: 'icon-btn tab-layout', title: 'How the two panes are shown: side by side, top and bottom, or a floating window', 'aria-label': 'Pane layout',
        onclick: () => showDropdown(layoutBtn, { sections: [{ name: 'Two panes', items: [
          { icon: 'splitSide', label: 'Side by side', title: 'Left and right, with a bar between them to drag', run: () => this.setSplitLayout('side'), on: () => this.split.layout === 'side' },
          { icon: 'splitStack', label: 'Top and bottom', title: 'One above the other, with a bar between them to drag', run: () => this.setSplitLayout('stack'), on: () => this.split.layout === 'stack' },
          { icon: 'splitFloat', label: 'Floating window', title: 'This pane floats over the other. Drag its tab bar to move it and its edges to resize it', run: () => this.setSplitLayout('float'), on: () => this.split.layout === 'float' },
          { icon: 'fitWidth', label: 'Equal sizes', title: 'Share the space half and half', run: () => this.resetSplitSize() },
          { icon: 'close', label: 'Back to one pane', title: 'Merge the tabs into one pane. Nothing is closed', run: () => this.toggleSplitView() },
        ] }] }, this.chromeHooks) }, icon('splitSide', 15));
      const arrows = new TabArrows(tabs, ' in right pane');
      const header = h('div', { class: 'pane-tabbar', 'data-pane': '1' }, home, arrows.el, tabs, add, layoutBtn);
      const empty = this.emptyPane(1);
      const el = h('div', { class: 'stage document-pane', 'data-pane': '1', role: 'region', 'aria-label': 'Right document pane' }, viewerElement, empty);
      const pane: DocumentPane = { viewer, tools, imageBar, el, header, tabs, arrows, empty, session: null, mode: 'view' };
      this.panes.push(pane); this.tightControls.observe(pane.el); this.bindPaneFocus(1); this.wireViewer(pane); this.study.watchViewer(viewer);
      const col = h('div', { class: 'pane-col', 'data-pane': '1' }, h('div', { class: 'tabstrip' }, header), el);
      this.paneCols.push(col);
      this.divider = this.makeDivider();
      this.documentPanes.append(this.divider, col);
      this.makeFloating(col);
    }
    this.splitView = true;
    this.panes[1].el.hidden = false; this.panes[1].header.hidden = false;
    this.paneCols[1].hidden = false;
    this.documentWorkspace.classList.add('split-workspace');
    this.applySplitLayout();
    for (const pane of this.panes) { pane.viewer.bottomInset = 112; pane.viewer.relayout(pane.viewer.fit !== 'none'); }
    this.splitButton.setAttribute('aria-pressed', 'true'); this.splitButton.title = 'Return to one document pane';
    this.refresh();
  }

  toggleSplitView() {
    if (!this.splitView) {
      this.ensureSplitView();
      const beside = this.sessions.find(s => s !== this.session);
      if (beside) this.moveSessionToPane(beside, 1, false);
      return;
    }
    const active = this.session;
    this.panes[1].tools.cancel(); this.panes[1].tools.commitEdit();
    this.panes[1].viewer.attach(null); this.panes[1].session = null;
    for (const session of this.sessions) this.paneOf.set(session, 0);
    this.focusPane(0);
    this.splitView = false;
    this.panes[1].el.hidden = true; this.panes[1].header.hidden = true;
    this.paneCols[1].hidden = true;
    this.documentWorkspace.classList.remove('split-workspace');
    this.applySplitLayout();
    this.panes[0].viewer.bottomInset = 56; this.panes[0].viewer.relayout(this.panes[0].viewer.fit !== 'none');
    this.splitButton.setAttribute('aria-pressed', 'false'); this.splitButton.title = 'View PDFs side by side';
    this.activate(active ?? this.panes[0].session ?? this.sessions[0] ?? null);
    this.sortOpenedTabs(); this.refresh();
  }

  // ---- Two panes: sharing the space, and the floating window ----

  /** Side by side, top and bottom, or the second pane as a floating window. Remembered. */
  setSplitLayout(layout: SplitLayout['layout']) {
    if (!this.splitView) this.toggleSplitView();
    this.split.layout = layout;
    saveSplitLayout(this.split);
    this.applySplitLayout();
    this.syncRibbon();
  }

  private resetSplitSize() {
    this.split.ratio = 0.5;
    this.split.float = { ...DEFAULT_FLOAT };
    saveSplitLayout(this.split);
    this.applySplitLayout();
  }

  /** Puts the panes where the chosen layout says, with the saved sizes, kept inside the window. */
  private applySplitLayout() {
    const ws = this.documentWorkspace, panes = this.documentPanes, [left, right] = this.paneCols;
    const on = this.splitView && !!right;
    const layout = on ? this.split.layout : null;
    ws.classList.toggle('split-side', layout === 'side');
    ws.classList.toggle('split-stack', layout === 'stack');
    ws.classList.toggle('split-float', layout === 'float');
    if (this.divider) {
      this.divider.hidden = !on || layout === 'float';
      this.divider.setAttribute('aria-orientation', layout === 'stack' ? 'horizontal' : 'vertical');
      this.divider.setAttribute('aria-valuenow', String(Math.round(this.split.ratio * 100)));
      this.divider.title = layout === 'stack' ? 'Drag to share the height. Double-click for equal sizes.' : 'Drag to share the width. Double-click for equal sizes.';
    }
    const btn = this.panes[1]?.header.querySelector('.tab-layout');
    if (btn) btn.replaceChildren(icon(layout === 'stack' ? 'splitStack' : layout === 'float' ? 'splitFloat' : 'splitSide', 15));
    if (!on || !right) {
      left.style.flex = '';
      return;
    }
    if (layout === 'float') {
      left.style.flex = '1 1 auto';
      right.style.flex = '';
      this.placeFloating();
      return;
    }
    right.classList.remove('floating');
    for (const k of ['left', 'top', 'width', 'height'] as const) right.style[k] = '';
    // The share is kept within limits so neither pane can be squeezed to nothing.
    const size = layout === 'stack' ? panes.clientHeight : panes.clientWidth;
    const min = layout === 'stack' ? 150 : 260;
    const ratio = size > min * 2 ? Math.max(min / size, Math.min(1 - min / size, this.split.ratio)) : 0.5;
    left.style.flex = `${ratio} 1 0px`;
    right.style.flex = `${1 - ratio} 1 0px`;
  }

  private makeDivider(): HTMLElement {
    const bar = h('div', { class: 'pane-divider', role: 'separator', tabindex: 0, 'aria-label': 'Resize the two panes', 'aria-valuemin': 10, 'aria-valuemax': 90 });
    const setRatio = (r: number) => {
      this.split.ratio = Math.max(0.1, Math.min(0.9, r));
      this.applySplitLayout();
    };
    let frame = 0;
    bar.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      this.documentWorkspace.classList.add('resizing-panes');
      const box = this.documentPanes.getBoundingClientRect();
      const move = (m: PointerEvent) => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => setRatio(this.split.layout === 'stack' ? (m.clientY - box.top) / box.height : (m.clientX - box.left) / box.width));
      };
      const up = () => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        bar.removeEventListener('lostpointercapture', up); window.removeEventListener('blur', up);
        cancelAnimationFrame(frame);
        bar.classList.remove('dragging');
        this.documentWorkspace.classList.remove('resizing-panes');
        saveSplitLayout(this.split);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
      bar.addEventListener('lostpointercapture', up); window.addEventListener('blur', up);
    });
    bar.addEventListener('dblclick', () => this.resetSplitSize());
    bar.addEventListener('keydown', e => {
      const back = this.split.layout === 'stack' ? 'ArrowUp' : 'ArrowLeft', fwd = this.split.layout === 'stack' ? 'ArrowDown' : 'ArrowRight';
      const step = e.shiftKey ? 0.1 : 0.02;
      if (e.key === back) setRatio(this.split.ratio - step);
      else if (e.key === fwd) setRatio(this.split.ratio + step);
      else if (e.key === 'Home') setRatio(0.1);
      else if (e.key === 'End') setRatio(0.9);
      else if (e.key === 'Enter') this.resetSplitSize();
      else return;
      e.preventDefault(); e.stopPropagation();
      saveSplitLayout(this.split);
    });
    return bar;
  }

  /** The second pane as a floating window: its tab bar moves it, its edges and corners resize it. */
  private makeFloating(col: HTMLElement) {
    for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) col.append(h('div', { class: `float-edge e-${edge}`, 'data-edge': edge, 'aria-hidden': 'true' }));
    let lastGrab = { at: 0, x: 0, y: 0 };
    col.addEventListener('pointerdown', e => {
      if (this.split.layout !== 'float' || !this.splitView || e.button !== 0) return;
      const target = e.target as Element;
      const edge = target.closest('.float-edge')?.getAttribute('data-edge') ?? '';
      // The tab bar's empty space moves the window; tabs and buttons keep working.
      const grab = !edge && target.closest('.tabstrip') && !target.closest('.doc-tab, button, input, select, .tab-group');
      if (!edge && !grab) return;
      e.preventDefault();
      // A second press on the tab bar straight after the first (a double-click) docks it beside the other pane.
      if (grab && performance.now() - lastGrab.at < 450 && Math.hypot(e.clientX - lastGrab.x, e.clientY - lastGrab.y) < 6) {
        lastGrab = { at: 0, x: 0, y: 0 };
        this.setSplitLayout('side');
        return;
      }
      if (grab) lastGrab = { at: performance.now(), x: e.clientX, y: e.clientY };
      col.setPointerCapture(e.pointerId);
      const area = this.documentPanes.getBoundingClientRect();
      const start = col.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY;
      col.classList.add(edge ? 'resizing' : 'moving');
      const MIN_W = 280, MIN_H = 200;
      const move = (m: PointerEvent) => {
        const dx = m.clientX - sx, dy = m.clientY - sy;
        let l = start.left - area.left, t = start.top - area.top, w = start.width, ht = start.height;
        if (!edge) { l += dx; t += dy; }
        if (edge.includes('e')) w = Math.max(MIN_W, start.width + dx);
        if (edge.includes('s')) ht = Math.max(MIN_H, start.height + dy);
        if (edge.includes('w')) { w = Math.max(MIN_W, start.width - dx); l = start.right - area.left - w; }
        if (edge.includes('n')) { ht = Math.max(MIN_H, start.height - dy); t = start.bottom - area.top - ht; }
        this.split.float = { x: l / area.width, y: t / area.height, w: w / area.width, h: ht / area.height };
        this.placeFloating();
      };
      const up = () => {
        col.removeEventListener('pointermove', move);
        col.removeEventListener('pointerup', up);
        col.removeEventListener('pointercancel', up);
        col.removeEventListener('lostpointercapture', up); window.removeEventListener('blur', up);
        col.classList.remove('resizing', 'moving');
        saveSplitLayout(this.split);
      };
      col.addEventListener('pointermove', move);
      col.addEventListener('pointerup', up);
      col.addEventListener('pointercancel', up);
      col.addEventListener('lostpointercapture', up); window.addEventListener('blur', up);
    }, true);
    new ResizeObserver(() => { if (this.splitView && this.split.layout === 'float') this.placeFloating(); }).observe(this.documentPanes);
  }

  /** Places the floating window from its saved share of the space, kept fully reachable. */
  private placeFloating() {
    const col = this.paneCols[1];
    if (!col) return;
    const area = this.documentPanes;
    const W = area.clientWidth, H = area.clientHeight;
    if (!W || !H) return;
    const f = this.split.float;
    const w = Math.min(W, Math.max(Math.min(280, W), f.w * W)), ht = Math.min(H, Math.max(Math.min(200, H), f.h * H));
    // At least the tab bar stays inside, so the window can always be grabbed again.
    const x = Math.max(0, Math.min(W - w, f.x * W)), y = Math.max(0, Math.min(H - Math.min(ht, 60), f.y * H));
    col.classList.add('floating');
    Object.assign(col.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${Math.min(ht, H - y)}px` });
  }

  /** Move the existing tab and its reading state, preserving the session and all unsaved edits. */
  moveSessionToPane(session: Session, index: number, focus = true) {
    if (!this.sessions.includes(session) || (index !== 0 && index !== 1)) return;
    this.ensureSplitView();
    const previous = this.paneOf.get(session) ?? 0;
    const source = this.panes[previous], target = this.panes[index];
    if (previous !== index) {
      if (source.session === session) { source.tools.cancel(); source.tools.commitEdit(); source.viewer.attach(null); }
      this.paneOf.set(session, index);
      if (source.session === session) {
        source.session = this.sessions.find(s => (this.paneOf.get(s) ?? 0) === previous) ?? null;
        source.viewer.attach(source.session); source.imageBar.sync();
        if (previous === this.activePane) this.session = source.session;
      }
    }
    if (focus) { this.focusPane(index); this.activate(session); }
    else { target.session = session; target.viewer.attach(session); }
    this.refresh();
  }

  // ---- Wiring ----

  private wireViewer(pane: DocumentPane) {
    const { viewer: v, tools, imageBar } = pane;
    let pageTimer = 0;
    v.hooks.onScale = scale => {
      if (v === this.viewer) this.zoomInput.value = `${Math.round(scale * 100)}%`;
      if (v === this.viewer) this.syncZoomMode();
      imageBar.sync(); tools.syncCursor();
    };
    installGestures(v, { drawsWith: type => tools.drawsWith(type), cancelDrawing: () => tools.cancel() });
    v.hooks.onShown = (s, i) => { pageInView(s, i); if (v === this.viewer) pageVideoInView(); };
    v.hooks.onPage = i => {
      if (v.session) pageInView(v.session, i);
      if (v === this.viewer) pageVideoInView();
      if (v === this.viewer) { this.pageInput.value = String(i + 1); this.panels.change('page'); this.syncBookmarks(); }
      const s = v.session;
      if (s?.handle) {
        clearTimeout(pageTimer);
        pageTimer = window.setTimeout(() => rememberPage(`${s.name}:${s.pages.length}`, i), 800);
      }
    };
    v.hooks.drawMatches = pv => { if (v === this.viewer) this.drawMatchesOn(pv); };
    v.hooks.onMounted = pv => {
      if (v === this.viewer) this.drawMatchesOn(pv);
      imageBar.sync();
      reattachWordLayer(pv);
      pv.el.classList.toggle('bookmarked', !!v.session?.bookmarks.some(b => b.pageId === pv.page.id));
    };
    tools.hooks = {
      onTool: () => { if (v === this.viewer) this.syncRibbon(); },
      onSelection: () => { if (v === this.viewer) this.onSelection(); },
      snip: safe((page: PageRef, rect: Annot['rect']) => this.doSnip(page, rect), 'Theme snip'),
      readPicture: safe((page: PageRef, rect: Annot['rect']) => this.study.readPicture(page, rect), 'Reading the picture'),
      mdTheme: () => getSettings().mdTheme,
      editEquation: safe((v: PageView, a: Annot) => this.study.editEquation(v, a), 'Editing the equation'),
      crop: safe((page: PageRef, rect: Annot['rect']) => this.doCrop(page, rect), 'Crop'),
      certBox: safe((page: PageRef, rect: Annot['rect']) => this.signWithId(page, rect), 'Signing'),
      cropImage: safe((v: PageView, box: { x0: number; y0: number; x1: number; y1: number }) => this.doCropImage(v, box), 'Crop'),
      stampLabel: () => this.stampLabel,
      signatureAsset: () => this.signature,
      attachmentAsset: () => this.pendingAttachment,
      openAttachment: a => this.openAttachment(a),
      askLink: async () => {
        const f = await formDialog('Add link', [{ key: 'url', label: 'Web address', type: 'text', placeholder: 'https://example.com' }], 'Add');
        const url = f ? String(f.url).trim() : '';
        return url ? (/^[a-z]+:/i.test(url) ? url : `https://${url}`) : null;
      },
      askFieldName: type => this.askField(type),
      editButton: (v, a) => void this.editButton(v.page, a),
      measure: () => this.measure,
      author: () => this.authorName(),
    };
    v.scroller.addEventListener('scroll', () => {
      imageBar.sync();
      // The page did not move on screen, so what a click just opened stays.
      if (v.wasHeld()) return;
      this.selBar.hidden = true; closeMenu();
    }, { passive: true });
    v.scroller.addEventListener('contextmenu', e => safe((ev: MouseEvent) => this.onPageMenu(ev), 'That menu')(e));
    v.scroller.addEventListener('wheel', () => { if (this.panes[this.activePane] !== pane) this.focusPane(this.panes.indexOf(pane)); }, { capture: true, passive: true });
    v.scroller.addEventListener('scroll', () => this.scheduleWorkspace(), { passive: true });
    // A right-click has its own menu with the same choices, so the quick bar stays out of its way.
    v.scroller.addEventListener('pointerup', e => { if (e.button !== 2) setTimeout(() => { if (v === this.viewer) this.showSelBar(); }, 0); });
  }

  private wire() {
    this.wireViewer(this.panes[0]);
    onSettings(settings => {
      for (const pane of this.panes) {
        pane.tools.syncCursor();
        pane.viewer.setLowMemoryRendering(settings.lowMemoryRendering);
        pane.viewer.refreshScrolling();
      }
      this.syncRibbon(); this.refresh(false); this.scheduleWorkspace();
      // The controls for pictures are in the style bar or beside the picture, by where that bar sits.
      for (const pane of this.panes) pane.imageBar.sync();
    });
    document.addEventListener('pointermove', e => { this.pointer = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
    document.addEventListener('pointerleave', () => { this.pointer = null; });
    window.addEventListener('blur', () => { this.pointer = null; void this.persistWorkspace(); });
    document.addEventListener('visibilitychange', () => { this.syncReading(); if (document.hidden) void this.persistWorkspace(); });
    this.pageInput.addEventListener('change', () => {
      const n = parseInt(this.pageInput.value, 10);
      if (Number.isFinite(n)) this.viewer.goTo(n - 1);
      this.viewer.scroller.focus();
    });
    this.pageInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.pageInput.value = String(this.viewer.current + 1); this.viewer.scroller.focus({ preventScroll: true }); }
    });
    this.zoomInput.addEventListener('change', () => {
      const n = parseFloat(this.zoomInput.value);
      if (Number.isFinite(n)) this.viewer.setScale(n / 100);
      this.viewer.scroller.focus();
    });

    document.addEventListener('paste', e => safe((ev: ClipboardEvent) => this.onPaste(ev), 'Pasting')(e));
    document.addEventListener('keydown', e => safe((ev: KeyboardEvent) => this.onKey(ev), 'That shortcut')(e));
    // Ctrl+Tab works like Alt+Tab: the tab chosen when Ctrl is let go becomes the most recent one.
    document.addEventListener('keyup', e => { if (e.key === 'Control') this.endTabCycle(); });
    window.addEventListener('blur', () => this.endTabCycle());
    document.addEventListener('dragover', e => {
      if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); document.body.classList.add('drag-over'); }
    });
    document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag-over'); });
    document.addEventListener('drop', e => safe((ev: DragEvent) => this.onDrop(ev), 'Opening')(e));
    window.addEventListener('beforeunload', e => {
      if (this.sessions.some(s => s.dirty)) {
        // Make sure the very latest edits are recoverable, then ask.
        for (const s of this.sessions) if (s.dirty) void saveJournal(s).catch(() => {});
        e.preventDefault();
      }
    });
    this.panels.thumbs.onMenu = (e, page) => this.thumbMenu(e, page);
  }

  authorName(): string { return getSettings().author; }

  async settingsDialog(section?: SettingsSection) {
    await openSettings(this, section);
  }

  /** The illustrated tour. Opens by itself the first time and after each update. */
  async showGuide() {
    await showGuide();
  }

  /** Something the study tools changed needs showing again. */
  refreshStudy() {
    this.syncRibbon();
    this.drawStyleBar();
  }

  /** The quick bar over selected text. */
  private selBar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Selected text', hidden: true });

  private showSelBar() {
    const sel = window.getSelection();
    if (sel?.anchorNode?.parentElement?.closest('.markdown-editor')) { this.selBar.hidden = true; return; }
    const text = sel?.toString().trim();
    if (!sel || !text || !sel.rangeCount || this.tools.tool !== 'hand' || !this.viewer.scroller.contains(sel.anchorNode)) { this.selBar.hidden = true; return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect.width) { this.selBar.hidden = true; return; }
    this.selBar.hidden = false;
    const b = this.selBar.getBoundingClientRect();
    this.selBar.style.left = `${Math.max(6, Math.min(rect.left + rect.width / 2 - b.width / 2, innerWidth - b.width - 6))}px`;
    this.selBar.style.top = `${rect.top - b.height - 8 > 60 ? rect.top - b.height - 8 : rect.bottom + 8}px`;
  }

  private buildSelBar() {
    const act = (ic: string, title: string, run: () => unknown) => h('button', {
      class: 'ib-btn', title, 'aria-label': title,
      onmousedown: (e: Event) => e.preventDefault(), // Keeps the text selected while clicking.
      onclick: safe(() => { const done = run(); this.selBar.hidden = true; return done; }, title),
    }, icon(ic, 16));
    this.selBar.append(
      act('book', `Look up this word (${keyLabel('lookup')})`, () => this.study.lookupSelection()),
      act('speak', 'Read aloud from here', () => this.readAloud(this.selectionSpot())),
      act('highlight', 'Highlight', () => this.tools.markSelection('highlight')),
      act('underline', 'Underline', () => this.tools.markSelection('underline')),
      act('strike', 'Strikeout', () => this.tools.markSelection('strikeout')),
      act('squiggly', 'Squiggly', () => this.tools.markSelection('squiggly')),
      act('redact', 'Mark for redaction', () => this.tools.markSelection('redact')),
      act('copy', 'Copy (Ctrl+C)', () => { void navigator.clipboard?.writeText(window.getSelection()?.toString() ?? ''); }),
    );
    document.body.append(this.selBar);
    document.addEventListener('selectionchange', () => { if (window.getSelection()?.isCollapsed) this.selBar.hidden = true; });
  }

  /** The ways to line up and space out the selected objects, where a group counts as one. */
  private arrangeItems(): MenuItem[] {
    const can = this.tools.together();
    return (Object.keys(ARRANGE) as Arrange[]).map(how => ({ label: ARRANGE[how], disabled: how === 'across' || how === 'down' ? !can.space : !can.align, run: () => this.tools.arrange(how) }));
  }

  /** Group, ungroup, lock, hide and put upright, for the right-click menu. Only what would change something. */
  private togetherItems(annots: Annot[]): MenuItem[] {
    const can = this.tools.together(), angle = this.tools.angle();
    return [
      ...(can.group ? [{ label: 'Group', icon: 'group', key: keyLabel('group'), run: () => this.tools.group() }] : []),
      ...(can.ungroup ? [{ label: 'Ungroup', icon: 'ungroup', key: keyLabel('ungroup'), run: () => this.tools.ungroup() }] : []),
      ...(angle && angle.now !== 0 ? [{ label: 'Put upright', icon: 'upright', run: () => this.tools.straightenUp() }] : []),
      ...(annots.some(canStack) ? [
        { label: 'Lock', icon: 'lock', run: () => this.tagSelection({ locked: true }, 'Lock') },
        { label: 'Hide', run: () => this.tagSelection({ hidden: true }, 'Hide') },
      ] : []),
    ];
  }

  /** Locks, unlocks or hides the selected objects. The Layers panel lists them all, to bring them back. */
  private tagSelection(details: { locked?: boolean; hidden?: boolean }, label: string) {
    const chosen = this.viewer.selectedAnnots(), s = this.session;
    if (!chosen || !s) return;
    s.replaceMany(chosen.page, changeDetails(chosen.page.annots, chosen.annots.map(a => a.id), details), label);
    if (details.hidden) this.viewer.select(null);
    if (details.hidden || details.locked) toast(details.hidden ? 'Hidden. Show it again in the Layers panel.' : 'Locked. Unlock it in the Layers panel.', 'info');
    this.onSelection();
  }

  /** Takes a colour from the screen, for the selected objects or the tool in hand. */
  private async pickColour() {
    const color = await pickFromScreen();
    if (!color) return;
    if (this.viewer.selection || this.tools.drawingTool()) await this.applyStyle({ color, ...(this.tools.tool === 'text' || this.tools.tool === 'callout' ? { textColor: color } : {}) });
    else toast(`${color} is now first under Recent wherever you choose a colour.`, 'ok');
  }

  /** Moves the selected objects over or under the others on their page. */
  private stackSelection(move: StackMove) {
    const chosen = this.viewer.selectedAnnots(), s = this.session;
    if (!chosen || !s) return;
    const { page, annots } = chosen;
    if (!annots.some(canStack)) { toast('Form fields always stay on top, and white-out stays part of the page underneath.', 'info'); return; }
    const go = () => {
      if (!this.sessions.includes(s) || !s.pages.includes(page)) return;
      if (!s.restack(page, annots, move)) toast(move === 'front' || move === 'forward' ? 'Nothing is over it.' : 'Nothing is under it.', 'info');
      else if (this.session === s) this.onSelection();
    };
    // Objects the engine can no longer draw in place are read exactly as they look first.
    const unread = looksToRead(page, annots, move);
    if (unread.length) void readLooks(s, page, unread).then(go); else go();
  }

  /** The four order commands for the selection, greyed out when they would change nothing. */
  private stackItems(): MenuItem[] {
    const chosen = this.viewer.selectedAnnots(), ids = new Set(chosen?.annots.map(a => a.id));
    const icons: Record<StackMove, string> = { front: 'toFront', forward: 'forward', backward: 'backward', back: 'toBack' };
    return (Object.keys(STACK_MOVES) as StackMove[]).map(move => ({
      label: STACK_MOVES[move], icon: icons[move], key: keyLabel(`stack-${move}`),
      disabled: !chosen || !restack(chosen.page.annots, ids, move), run: () => this.stackSelection(move),
    }));
  }

  private stackMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu(r.left, r.bottom, this.stackItems());
  }

  onSelection() {
    this.imageBar.sync();
    this.syncRibbon();
    this.panels.change('selection');
  }

  // ---- Ribbon ----

  // ---- Toolbars, laid out like Xodo: Read, Edit and Study modes, and one Actions menu ----

  /** Every command, once. Toolbars and menus pick from this list. */
  private defineCommands(): Record<string, Cmd> {
    const tool = (t: Tool, ic: string, label: string, key?: string, title?: string, aka?: string[]): Cmd => ({
      label, icon: ic, title: TOOL_HINTS[t] ?? title, key, aka, needsDoc: true,
      on: () => this.tools.tool === t,
      run: () => this.tools.setTool(this.tools.tool === t ? REST_TOOL : t),
    });
    const act = (ic: string, label: string, run: () => unknown, title?: string, needsDoc = true, extra: Partial<Cmd> = {}): Cmd => ({ icon: ic, label, run: () => { logStep(label); return run(); }, title, needsDoc, ...extra });
    const panel = (id: PanelId, ic: string, label: string, title: string, key?: string): Cmd => ({
      icon: ic, label, title, key, needsDoc: false, on: () => this.panels.active === id, run: () => this.panels.toggle(id),
    });
    const order = (move: StackMove, ic: string, title: string): Cmd => act(ic, STACK_MOVES[move], () => this.stackSelection(move), `${title}. Choose the objects on the page first`, true,
      { key: `stack-${move}`, off: () => !this.viewer.selection });
    const C: Record<string, Cmd> = {
      // Files
      open: act('open', 'Open', () => this.openDialog(), 'Open a PDF, image or Office file', false, { key: 'open' }),
      new: act('newDoc', 'New', () => this.createDocument(), 'Create a document: blank, lined, grid or dotted pages, or a PDF from pictures', false, { key: 'new', aka: ['Create document'] }),
      save: act('save', 'Save', () => this.save(), undefined, true, { key: 'save' }),
      saveAs: act('saveas', 'Save as', () => this.save(true), 'Save a copy', true, { key: 'save-as' }),
      print: act('print', 'Print', () => this.print(), undefined, true, { key: 'print' }),
      undo: act('undo', 'Undo', () => this.session?.undo(), undefined, true, { key: 'undo', off: () => !this.session?.canUndo }),
      redo: act('redo', 'Redo', () => this.session?.redo(), undefined, true, { key: 'redo', off: () => !this.session?.canRedo }),
      // Modes
      editMode: act('edit', 'Edit', () => this.setMode(this.mode === 'edit' ? 'view' : 'edit'), 'Markup, drawing, Markdown notes, equations and word lookup', true, { key: 'edit-mode', on: () => this.mode === 'edit', aka: ['Study'] }),
      closeMode: act('winClose', 'Close', () => this.setMode('view'), 'Back to reading (Escape)', false),
      // Panels
      pagesPanel: {
        icon: 'thumbs', label: 'Pages', title: 'Arrange pages: rotate, delete, insert and drag to reorder', needsDoc: false,
        on: () => !!this.session && (this.pageEditor.isOpen || this.panels.active === 'thumbs'),
        run: () => { if (getSettings().pagesView === 'sidebar') this.panels.toggle('thumbs'); else this.pageEditor.toggle(); },
      },
      bookmarksPanel: panel('bookmarks', 'bookmark', 'Bookmarks', 'Your bookmarks in this document', 'bookmarks'),
      bookmarkPage: act('bookmarkAdd', 'Bookmark page', () => this.toggleBookmark(), 'Bookmark this page, or remove its bookmark', true, { key: 'bookmark', on: () => this.isBookmarked() }),
      outlinePanel: panel('outline', 'outline', 'Outline', 'Table of contents and bookmarks'),
      commentsPanel: panel('comments', 'comments', 'Comments', 'Every comment and markup in the document'),
      layersPanel: panel('layers', 'layers', 'Layers', 'Objects on this page: order, hide, lock, rename and animate'),
      searchPanel: panel('search', 'search', 'Search', 'Find words in the document', 'find'),
      // Edit tools, in Xodo's order
      pan: tool('hand', 'hand', 'Pan', 'pan', 'Select text, also in text boxes, move objects, or drag blank space to pan. A text box moves by its edge. Hold Space to pan over text'),
      sticky: tool('note', 'sticky', 'Sticky', 'sticky', 'Sticky note comment', ['Note']),
      highlight: tool('highlight', 'highlight', 'Highlight', 'highlight'),
      underline: tool('underline', 'underline', 'Underline', 'underline'),
      strikeout: tool('strikeout', 'strike', 'Strikeout', 'strikeout'),
      squiggly: tool('squiggly', 'squiggly', 'Squiggly', 'squiggly'),
      stamper: act('stamper', 'Stamper', () => this.insertImage(), 'Place an image from a file', true, { key: 'stamper', aka: ['Image file'] }),
      rubberStamp: act('rubberStamp', 'Rubber stamp', () => this.chooseStamp(), 'Choose a stamp, then click on the page to place it.', true, { aka: ['Stamp'], on: () => this.tools.tool === 'stamp' }),
      signature: act('signature', 'Signature', () => this.chooseSignature(), 'Draw, type or upload a signature, then click on the page to place it.', true, { key: 'signature', aka: ['Sign'], on: () => this.tools.tool === 'signature' }),
      ink: tool('pen', 'pen', 'Ink', 'ink', 'Draw freehand', ['Pen']),
      eraser: tool('eraser', 'eraser', 'Eraser', 'eraser', 'Removes ink and marker strokes'),
      marker: tool('marker', 'marker', 'Marker', 'marker'),
      temporaryInk: tool('temporary-ink', 'sparkle', 'Temporary ink', 'temporary-ink', 'Screen-only pen. Never saved and never changes the PDF'),
      clearTemporaryInk: act('broom', 'Clear temporary ink', () => this.viewer.clearTemporaryInk(), 'Clears only the screen-only strokes in this tab'),
      textBox: tool('text', 'text', 'Text box', 'textbox'),
      callout: tool('callout', 'callout', 'Callout'),
      square: tool('rect', 'rect', 'Square', 'square', undefined, ['Rectangle']),
      oval: tool('ellipse', 'ellipse', 'Oval', 'oval', undefined, ['Ellipse']),
      diamond: tool('diamond', 'diamond', 'Diamond', undefined, 'Hold Shift for an even one', ['Rhombus']),
      eyedropper: act('eyedropper', 'Eyedropper', () => this.pickColour(), 'Take a colour from anywhere on screen, for the chosen objects or the tool in hand'),
      line: tool('line', 'line', 'Line', 'line', 'Hold Shift for straight angles'),
      arrow: tool('arrow', 'arrow', 'Arrow', 'arrow'),
      multiselect: tool('multiselect', 'multiselect', 'Multi-select', 'multiselect', 'Drag a box around objects to select them all'),
      lasso: tool('lasso', 'lasso', 'Lasso', 'lasso', 'Draw around objects to select them'),
      editText: tool('edit-text', 'editText', 'Edit text', undefined, 'Click a line of text on the page to change it'),
      // Inside Edit's drop-downs
      distance: tool('distance', 'ruler', 'Distance'),
      perimeter: tool('perimeter', 'perimeter', 'Perimeter', undefined, 'Click points, double-click to finish'),
      area: tool('area', 'area', 'Area', undefined, 'Click points, double-click to finish'),
      scale: act('scale', 'Scale', () => this.setMeasureScale(), 'Set the real-world scale'),
      polygon: tool('polygon', 'polygon', 'Polygon', undefined, 'Click points, double-click to finish'),
      polyline: tool('polyline', 'polyline', 'Polyline', undefined, 'Click points, double-click to finish'),
      doubleArrow: tool('double-arrow', 'doubleArrow', 'Double arrow', undefined, 'An arrow with a head at both ends'),
      curve: tool('curve', 'curve', 'Curved line', undefined, 'Drag from start to end. Drag the middle handle to change the bend'),
      curveArrow: tool('curve-arrow', 'curveArrow', 'Curved arrow', undefined, 'Drag from start to end. Drag the middle handle to change the bend', ['Curve arrow']),
      controlArrow: tool('control-arrow', 'controlArrow', 'Control arrow', undefined, 'Click points the arrow should pass through; double-click or Enter to finish. Drag any point later', ['Path arrow']),
      cloud: tool('cloud', 'cloud', 'Cloud', undefined, 'Click points, double-click to finish'),
      markRedact: tool('redact', 'redact', 'Mark redaction', undefined, 'Drag over what should be removed'),
      findRedact: act('searchRedact', 'Find & redact', () => this.panels.show('search'), 'Search, then mark all results'),
      applyRedact: act('check', 'Apply redactions', () => this.applyRedactionsCmd(), 'Permanently remove everything marked'),
      whiteout: tool('whiteout', 'whiteout', 'White-out', undefined, 'Cover part of the page'),
      link: tool('link', 'link', 'Link', undefined, 'Drag a box, then enter a web address'),
      attach: act('attach', 'Attach file', () => this.attachFileCmd(), 'Choose a file, then click on the page to pin it.'),
      voice: act('mic', 'Voice note', () => this.voiceNoteCmd(), 'Record a voice note, then click on the page to pin it. Click the note to play it.'),
      figures: act('figures', 'Excalidraw figures', () => showFigures(this), 'Ready-made drawings: search or browse by topic, then click one to add it', true, { short: 'Figures', key: 'figures', keep: true }),
      pageVideo: act('video', 'Play video on page entry', () => showPageVideo(this), 'Link a local video to this page without an attachment'),
      lesson: act('lesson', 'Interactive lesson', () => insertLesson(this), 'Pictures or shapes with a caption, shown one step at a time as you click on the page. Kept in the PDF'),
      inlineVideo: act('inlineVideo', 'Video on the page', () => insertVideo(this), 'A video that plays in its place on the page, with its own controls. Kept in the PDF'),
      rescalePage: act('rescale', 'Rescale page', () => showRescale(this), 'Change the size of this page or of every page, together with what is on it'),
      addSpace: act('addSpace', 'Add space', () => showAddSpace(this), 'Blank room at any side of this page or of every page'),
      videoNote: act('video', 'Video note', () => this.videoNoteCmd(), 'Record yourself or your screen while you explain, then click on the page to pin the video. It is saved inside the PDF.'),
      fieldText: tool('field-text', 'field', 'Text field'),
      fieldCheck: tool('field-check', 'checkbox', 'Checkbox'),
      fieldRadio: tool('field-radio', 'radio', 'Radio'),
      fieldDropdown: tool('field-dropdown', 'dropdown', 'Dropdown'),
      fieldList: tool('field-list', 'list', 'List'),
      fieldSign: tool('field-signature', 'signature', 'Signature field'),
      fieldButton: tool('field-button', 'pushButton', 'Button'),
      pageOpen: act('pageOpen', 'When this page opens…', () => this.pageOpenCmd(), 'Choose what happens when this page is shown: play a video or voice note, show a message, open a link or run a script'),
      detectFields: act('search', 'Detect fields', () => this.detectFieldsCmd(), 'Find blank lines and boxes and turn them into fields'),
      flattenForms: act('flatten', 'Flatten forms', () => this.flatten(false, true), 'Make form values part of the page'),
      formsHelp: act('info', 'How forms work', () => this.formsHelp(), 'In Read, click a field to fill it in. In Edit, choose a field tool to create one. Save keeps the answers.', false),
      // Study tools
      lookup: act('book', 'Word lookup', () => this.study.toggleLookup(), 'When on, double-click a word on the page to see its meaning, sound and Arabic', false, { key: 'lookup-toggle', on: () => this.study.lookupOn, switch: true }),
      readPicture: tool('read-picture', 'ocr', 'Read picture', 'read-picture', 'Drag over an image or scan, then click any word in it'),
      markdown: tool('markdown', 'markdown', 'Markdown', 'markdown', 'Markdown note: click on the page and type Markdown. It formats when you click away', ['Markdown note']),
      equation: act('sigma', 'Equation', () => this.study.insertEquation(), 'Write an equation in LaTeX, with a live preview', true, { key: 'equation' }),
      pasteImage: act('paste', 'Paste image', () => this.pasteFromClipboard(), 'Paste a copied picture (Ctrl+V)', false),
      themeSnip: tool('snip', 'snip', 'Theme snip', undefined, 'Drag over any area of a page to turn it light or dark'),
      pageTheme: act('pageTheme', 'Page theme', () => this.convertPagesDialog(), 'Turn whole pages light or dark'),
      allImages: act('contrast', 'All images', () => this.convertAllDialog(), 'Convert every image in this document'),
      noteThemes: act('palette', 'Note themes', () => this.study.themesDialog(), 'Fonts, colours and spacing for Markdown notes', false),
      prefs: act('settings', 'Settings', () => this.settingsDialog(), 'Appearance, pen and tablet, study tools, files and every other setting', false, { aka: ['Preferences'] }),
      toolbars: act('star', 'Arrange toolbars', () => this.settingsDialog('toolbars'), 'Choose the tools on each toolbar, your favourites, and where the formatting bar sits', false),
      home: act('home', 'Home', () => this.toggleHome(), 'Recent files, recently closed and collections', false),
      addToCollection: act('folder', 'Add to collection', () => this.addToCollection(), 'Keep this document in a collection on the Home screen'),
      reopenClosed: act('history', 'Reopen closed', () => this.reopenClosed(), 'Open the document you closed last', false, { key: 'reopen-closed' }),
      guide: act('guide', 'Feature guide', () => this.showGuide(), 'A short tour of what Meletiq PDF can do', false),
      // Pages
      rotL: act('rotL', 'Rotate left', () => this.rotatePages(-90)),
      rotR: act('rotR', 'Rotate right', () => this.rotatePages(90)),
      delPages: act('trash', 'Delete pages', () => this.deletePages(), 'Delete the chosen pages', true, { aka: ['Delete'] }),
      dupPages: act('copy', 'Duplicate pages', () => this.duplicatePages(), 'Duplicate the chosen pages', true, { aka: ['Duplicate'] }),
      blank: act('plus', 'Blank page', () => this.insertBlank()),
      insertPage: act('newDoc', 'Insert pages', () => this.insertPagesDialog(), 'Blank, lined, grid, dotted or other paper, in any size'),
      pageEditor: act('grid', 'Page editor', () => this.pageEditor.open(), 'All pages full screen: select, rotate, delete, insert and drag to reorder'),
      fromFile: act('insertFile', 'Pages from file', () => this.insertFromFile(), 'Insert pages from a PDF or image after this page', true, { aka: ['From file'] }),
      merge: act('merge', 'Merge', () => this.mergeFiles(), 'Add other PDFs to the end', false),
      extract: act('extract', 'Extract', () => this.extractPages(), 'Save some pages as a new file'),
      split: act('split', 'Split', () => this.splitDialog(), 'Break into several files'),
      crop: tool('crop', 'crop', 'Crop', undefined, 'Drag a box to crop to'),
      numbers: act('numbers', 'Page numbers', () => this.pageNumbersDialog()),
      headerFooter: act('header', 'Header & footer', () => this.headerFooterDialog()),
      watermark: act('watermark', 'Watermark', () => this.watermarkDialog()),
      bates: act('bates', 'Bates numbers', () => this.batesDialog()),
      // Convert
      toImages: act('toImage', 'To images', () => this.exportImagesDialog()),
      toText: act('toText', 'To text', () => this.exportAs('txt')),
      toHtml: act('toHtml', 'To HTML', () => this.exportAs('html')),
      toWord: act('word', 'To Word', () => this.exportAs('docx')),
      toExcel: act('excel', 'To Excel', () => this.exportAs('xlsx')),
      toPpt: act('ppt', 'To PowerPoint', () => this.exportAs('pptx')),
      wordEditor: act('word', 'Word editor', () => this.wordEditorCmd(), 'Open and change a Word file, or start a new one', false),
      imagesToPdf: act('imagesToPdf', 'Images to PDF', () => this.imagesToPdf(), undefined, false),
      officeToPdf: act('file', 'Office to PDF', () => this.officeToPdf(), 'Word, Excel or PowerPoint to PDF', false),
      webToPdf: act('link', 'Web to PDF', () => this.webToPdf(), 'Turn a web page into a PDF', false),
      scan: act('camera', 'Scan', () => this.scanCmd(), 'Take pictures with the camera', false),
      convertImage: act('image', 'Convert image', () => this.convertImageCmd(), 'HEIC or DICOM to JPG or PNG', false),
      ocr: act('ocr', 'OCR', () => this.ocrDialog(), 'Make scanned pages searchable'),
      // Protect
      addPassword: act('lock', 'Add password', () => this.passwordDialog()),
      removePassword: act('unlock', 'Remove password', () => this.removePassword()),
      certSign: act('signature', 'Digital signature', () => this.certSignDialog(), 'Sign with a digital ID, which proves the file has not changed. Choose an ID, then drag on the page to place a visible signature.'),
      createId: act('plus', 'Create digital ID', () => this.createIdDialog(), 'Make your own digital ID', false),
      cleanMeta: act('broom', 'Clean metadata', () => this.cleanMetadata(), 'Remove author, dates and other hidden information'),
      properties: act('info', 'Properties', () => this.propertiesDialog()),
      check: act('check', 'Check file', () => this.checkDocument(), 'PDF/A and accessibility check'),
      pdfa: act('file', 'Save as PDF/A', () => this.savePdfA(), 'Archive format'),
      // Tools
      compress: act('compress', 'Compress', () => this.compressDialog(), 'Save a smaller copy, with pictures that look the same'),
      flatten: act('flatten', 'Flatten', () => this.flatten(true, true), 'Make all annotations part of the page'),
      flattenSome: act('flatten', 'Flatten some…', () => this.flattenSomeDialog(), 'Choose which kinds to flatten, such as ink or arrows, on this page or every page', true, { aka: ['Flatten selected', 'Flatten by type'] }),
      toFront: order('front', 'toFront', 'Put the selected objects over all the others'),
      forward: order('forward', 'forward', 'Put the selected objects over the next one'),
      backward: order('backward', 'backward', 'Put the selected objects under the next one'),
      toBack: order('back', 'toBack', 'Put the selected objects under all the others'),
      group: act('group', 'Group', () => this.tools.group(), 'Keep the selected objects together, so they are chosen, moved, scaled and turned as one', true, { key: 'group', off: () => !this.viewer.selection || !this.tools.together().group }),
      ungroup: act('ungroup', 'Ungroup', () => this.tools.ungroup(), 'Take the selected group apart', true, { key: 'ungroup', off: () => !this.viewer.selection || !this.tools.together().ungroup }),
      compare: act('compare', 'Compare', () => this.compareDialog(), 'Compare with another PDF'),
      textCompare: act('toText', 'Text compare', () => this.textCompareDialog(), 'Compare two pieces of text', false),
      batch: act('batch', 'Batch', () => this.batchDialog(), 'Do the same job on many PDFs', false),
      exportNotes: act('xfdfOut', 'Export notes', () => this.exportXfdfCmd(), 'Save annotations to an XFDF file'),
      importNotes: act('xfdfIn', 'Import notes', () => this.importXfdfCmd(), 'Load annotations from an XFDF file'),
      // View
      fitWidth: act('fitWidth', 'Fit width', () => this.viewer.setFit('width')),
      fitPage: act('fitPage', 'Fit page', () => this.viewer.setFit('page'), 'Fit whole page', true, { key: 'fit-page' }),
      zoomIn: act('zoomIn', 'Zoom in', () => this.zoomBy(1.18), undefined, true, { key: 'zoom-in' }),
      zoomOut: act('zoomOut', 'Zoom out', () => this.zoomBy(0.85), undefined, true, { key: 'zoom-out' }),
      scroll: act('continuous', 'Scroll', () => this.viewer.setLayout('continuous'), 'Continuous pages', true, { on: () => this.viewer.layout === 'continuous' }),
      onePage: act('single', 'One page', () => this.viewer.setLayout('single'), undefined, true, { on: () => this.viewer.layout === 'single' }),
      twoPages: act('facing', 'Two pages', () => this.viewer.setLayout('facing'), undefined, true, { on: () => this.viewer.layout === 'facing' }),
      splitView: act('compareHold', 'Side by side', () => this.toggleSplitView(), 'Two document panes with independent tabs', false, { on: () => this.splitView }),
      splitStack: act('splitStack', 'Top and bottom', () => this.setSplitLayout('stack'), 'Two document panes, one above the other', false, { on: () => this.splitView && this.split.layout === 'stack' }),
      splitFloat: act('splitFloat', 'Floating pane', () => this.setSplitLayout('float'), 'The second document in a window you can move and resize over the first', false, { on: () => this.splitView && this.split.layout === 'float', aka: ['Floating window'] }),
      normal: act('sun', 'Normal', () => this.setReading('normal'), 'Normal page colours', true, { on: () => this.reading === 'normal' }),
      night: act('moon', 'Night', () => this.setReading('night'), 'Dark pages for reading at night', true, { on: () => this.reading === 'night' }),
      sepia: act('book', 'Sepia', () => this.setReading('sepia'), 'Warm pages for long reading', true, { on: () => this.reading === 'sepia' }),
      reflow: act('reflow', 'Reflow', () => this.reflow(), 'Read as plain text that fits the window'),
      readAloud: act('speak', 'Read aloud', () => this.readAloud(), 'Read from the selected text or this page, or stop reading', true, { key: 'speech', on: () => this.speech.on, switch: true }),
      present: act('play', 'Present', () => present(this), 'Show the pages full screen, with animations click by click', true, { key: 'present', aka: ['Slideshow'] }),
      fullscreen: act('fullscreen', 'Full screen', () => this.fullscreen(), undefined, false, { key: 'fullscreen' }),
      // More
      shortcuts: act('keyboard', 'Keyboard shortcuts', () => this.showHelp(), 'Xodo’s keys, and your own', false, { key: 'help' }),
      about: act('info', 'About and memory', () => this.aboutDialog(), 'Version, and how much memory Meletiq PDF is using', false),
    };
    // A tool found by the search opens Edit first, where its button shows what is in hand.
    const inEdit = (c: Cmd): Cmd => ({ ...c, run: () => { if (this.session && this.mode !== 'edit') this.setMode('edit'); return c.run?.(); } });
    C.actions = {
      icon: 'actions', label: 'Actions', title: 'Every tool in one place, with search', key: 'actions', needsDoc: false, keep: true,
      menu: () => ({ search: true, wide: true, sections: actionSections(C, !!this.viewer.selection), more: everyTool(C, inEdit) }),
    };
    C.viewMenu = {
      icon: 'view', label: 'View', title: 'Page layout, zoom, page colours, reading and theme', needsDoc: false,
      menu: () => ({
        grouped: true, sections: [
          { name: 'Layout', items: [C.scroll, C.onePage, C.twoPages, C.splitView, C.splitStack, C.splitFloat] },
          { name: 'Zoom', items: [C.fitWidth, C.fitPage, C.zoomIn, C.zoomOut] },
          { name: 'Page colours', items: [C.normal, C.night, C.sepia] },
          { name: 'Reading', items: [C.reflow, C.readAloud, C.present, C.fullscreen] },
          { name: 'Interface theme', grid: true, items: UI_THEMES.map(t => ({ icon: t.dark ? 'moon' : 'sun', label: t.name, title: `${t.name} interface theme`, run: () => { applyUiTheme(t.id); this.syncRibbon(); }, on: () => currentUiTheme() === t.id })) },
        ],
      }),
    };
    C.moreMenu = {
      icon: 'more', label: 'More', title: 'Home, collections, settings, shortcuts and the guide', needsDoc: false,
      menu: () => ({ sections: [{ name: 'Meletiq PDF', items: [C.new, C.home, C.addToCollection, C.reopenClosed, C.prefs, C.toolbars, C.noteThemes, C.shortcuts, C.guide, C.about] }] }),
    };
    C.measureMenu = { icon: 'measure', label: 'Measure', title: 'Distance, perimeter and area', needsDoc: true, on: () => ['distance', 'perimeter', 'area'].includes(this.tools.tool), menu: () => ({ sections: [{ name: 'Measure', items: [C.distance, C.perimeter, C.area, C.scale] }] }) };
    C.shapesMenu = {
      icon: 'shapes', label: 'Shapes', title: 'Curved, double and control arrows, curved lines, diamond, polygon, polyline and cloud', needsDoc: true, aka: ['Shape to...', 'Lines and arrows'],
      on: () => ['diamond', 'polygon', 'polyline', 'cloud', 'curve', 'curve-arrow', 'double-arrow', 'control-arrow'].includes(this.tools.tool),
      menu: () => ({ sections: [
        { name: 'Lines and arrows', items: [C.line, C.arrow, C.doubleArrow, C.curve, C.curveArrow, C.controlArrow] },
        { name: 'Shapes', items: [C.diamond, C.polygon, C.polyline, C.cloud] },
      ] }),
    };
    C.redactMenu = { icon: 'redact', label: 'Redaction', title: 'Remove text and pictures for good', needsDoc: true, on: () => ['redact', 'whiteout'].includes(this.tools.tool), menu: () => ({ sections: [{ name: 'Redaction', items: [C.markRedact, C.findRedact, C.applyRedact, C.whiteout] }] }) };
    C.imageMenu = { icon: 'contrast', label: 'Image theme', title: 'Paste a picture and turn it light or dark', needsDoc: true, aka: ['Theme'], on: () => this.tools.tool === 'snip', menu: () => ({ sections: [{ name: 'Pictures and themes', items: [C.pasteImage, C.themeSnip, C.pageTheme, C.allImages] }] }) };
    C.insertMenu = { icon: 'plus', label: 'Insert', title: 'Figures, pictures, voice and video notes, files, links and buttons', needsDoc: true, keep: true, menu: () => ({ sections: insertSections(C) }) };
    C.formsMenu = { icon: 'forms', label: 'Forms', title: 'Make form fields. Fill them in from Read', needsDoc: true, on: () => this.tools.tool.startsWith('field-'), menu: () => ({ sections: [{ name: 'Make form fields', items: [C.fieldText, C.fieldCheck, C.fieldRadio, C.fieldDropdown, C.fieldList, C.fieldSign, C.fieldButton] }, { name: 'More', items: [C.detectFields, C.flattenForms, C.formsHelp] }] }) };
    for (const c of [C.figures, C.stamper, C.pasteImage, C.equation, C.lesson, C.inlineVideo, C.voice, C.videoNote, C.attach]) { const run = c.run!; c.run = () => { this.showPage(); return run(); }; }
    addSearchWords(C);
    return C;
  }

  /** The page editor and Home cover the page, so they step aside when something is put on it. */
  private showPage() { this.pageEditor.close(); this.hideHome(); }

  mode: 'view' | 'edit' = 'view';

  /** 'study' is the old name for Edit, from when the study tools had their own toolbar. */
  setMode(asked: 'view' | 'edit' | 'study') {
    const mode = asked === 'study' ? 'edit' : asked;
    closeDropdown();
    if (mode === 'edit') this.pageEditor?.close();
    if (mode !== this.mode) {
      this.tools.finishClickShape();
      this.tools.useReadingTool();
    }
    this.mode = mode;
    if (this.panes[this.activePane]) this.panes[this.activePane].mode = mode;
    document.documentElement.dataset.mode = mode;
    const l = toolbar(this.cmd, mode);
    this.row.set(l.left, l.right);
    this.syncRibbon();
  }

  /**
   * Finds a command by its name wherever it lives (toolbar, a drop-down, or More) and makes it
   * visible, ready to click. Used by the tests, which click the real buttons.
   */
  async revealCommand(label: string): Promise<HTMLButtonElement | null> {
    closeDropdown();
    const startMode = this.mode;
    const found = await this.findCommand(label);
    if (!found && this.mode !== startMode) this.setMode(startMode);
    return found;
  }

  private async findCommand(label: string): Promise<HTMLButtonElement | null> {
    const same = (c: Cmd) => c.label === label || !!c.aka?.includes(label);
    const visible = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.tb-btn, .dd-item')]
      .find(b => !b.hidden && b.offsetParent !== null && (b.dataset.label === label || (b.dataset.aka ?? '').split('|').includes(label))) ?? null;
    const tick = () => new Promise(r => setTimeout(r, 0));
    for (const mode of [this.mode, 'view', 'edit'] as const) {
      if (mode !== this.mode) this.setMode(mode);
      await tick();
      const direct = visible(this.row.el);
      if (direct) return direct;
      const row = this.row.commands();
      const inRow = row.find(same);
      if (inRow && this.row.isHidden(inRow)) { this.row.overflow().click(); await tick(); const b = visible(document.body); if (b) return b; closeDropdown(); }
      for (const owner of row.filter(c => c.menu)) {
        if (!owner.menu!().sections.some(s => s.items.some(same))) continue;
        if (this.row.isHidden(owner)) {
          // The menu's own button is under More: open More, then that menu.
          this.row.overflow().click();
          await tick();
          [...document.querySelectorAll<HTMLButtonElement>('.dropdown .dd-item')].find(x => x.dataset.label === owner.label)?.click();
        } else {
          this.row.buttonFor(owner)?.click();
        }
        await tick();
        const b = [...document.querySelectorAll<HTMLButtonElement>('.dropdown .dd-item')].find(x => x.dataset.label === label || (x.dataset.aka ?? '').split('|').includes(label));
        if (b) return b;
        closeDropdown();
      }
    }
    return null;
  }

  /** Brings every toolbar button's on/off state in line with the tool, panel and mode in use. */
  syncRibbon() {
    this.row?.sync();
    this.drawStyleBar();
  }

  async aboutDialog() {
    this.syncZoomMode();
    this.updateMemory();
    await openDialog('About Meletiq PDF', h('div', { class: 'form' },
      h('p', null, 'Meletiq PDF: a PDF editor with study tools.'),
      h('p', { class: 'muted' }, this.memEl.textContent || 'Memory figures appear once a document is open.'),
      h('p', { class: 'muted' }, 'Keyboard shortcuts follow Xodo 6.3.4. Offline dictionary from Wiktionary (CC BY-SA).')),
    [{ label: 'Close', value: true, primary: true }], true);
  }

  private drawStyleBar() {
    const strip = [barPlace(getSettings().styleBar), this.styleBar.dataset.place].some(place => place === 'tabs' || place === 'bottom');
    if (!strip) { this.redrawStyleBar(); return; }
    // Its strip coming or going resizes the page area. The pages stay where they are on screen.
    this.panes.reduceRight<() => void>((next, pane) => () => pane.viewer.keepStill(next), () => this.redrawStyleBar())();
  }

  private redrawStyleBar() {
    this.placeStyleBar();
    const sel = this.styleSelection();
    const context = JSON.stringify([this.session?.id, this.mode, this.tools.tool, this.viewer.selection, [...this.viewer.extra], sel?.annot.kind, !!sel?.annot.markdown, !!sel && canChange(sel.annot)]);
    const focused = document.activeElement, same = this.styleBar.dataset.context === context;
    for (const pane of this.panes) pane.tools.live.check();
    if (same && (this.tools.live.active || (focused instanceof HTMLInputElement && focused.type === 'number' && this.styleBar.contains(focused)))) return;
    this.styleBar.dataset.context = context;
    this.bar.draw(same, bar => this.drawStyleBarInner(bar));
    this.titlebar.classList.toggle('styling', this.styleBar.parentElement === this.titlebar && !this.styleBar.hidden && !this.bar.quiet);
  }

  /** Puts the style bar where Settings says: in the title bar, or below, under or over the document it is about. */
  private placeStyleBar() {
    const place = barPlace(getSettings().styleBar), { el } = this.panes[this.activePane], bar = this.styleBar;
    bar.hidden = !this.session || !this.startEl.hidden;
    if (place === 'title') this.bar.dock(place, this.titlebar, () => this.titleGrab.before(bar));
    else if (place === 'floating') this.bar.dock(place, el, () => el.append(bar));
    else this.bar.dock(place, this.paneCols[this.activePane], () => { if (place === 'tabs') el.before(bar); else el.after(bar); });
  }

  /** A mixed selection uses the most common type that can be changed; ties follow the main selected object. */
  private styleSelection(): ReturnType<Viewer['selectedAnnot']> {
    const chosen = this.viewer.selectedAnnots();
    if (!chosen) return null;
    const free = chosen.annots.filter(canChange), annots = free.length ? free : chosen.annots;
    const type = (a: Annot) => a.markdown ? 'markdown' : a.kind;
    const counts = new Map<string, number>();
    for (const a of annots) counts.set(type(a), (counts.get(type(a)) ?? 0) + 1);
    let annot = annots[0];
    for (const a of annots) if (counts.get(type(a))! > counts.get(type(annot))!) annot = a;
    return { page: chosen.page, annot };
  }

  private mixedStyle(key: keyof Annot, fallback?: unknown): boolean {
    const values = this.viewer.selectedAnnots()?.annots.filter(a => supportsStyle(a, key)).map(a => JSON.stringify(a[key] ?? fallback)) ?? [];
    return values.some(v => v !== values[0]);
  }

  private drawStyleBarInner(bar: HTMLElement) {
    const sel = this.styleSelection();
    const tool = this.tools.tool;
    const chosenNow = this.viewer.selectedAnnots();
    // Locked objects are unlocked in the Layers panel. Nothing here would change them.
    if (chosenNow && !chosenNow.annots.some(canChange)) return;
    // Pictures have their own controls, here or in a bar over them; their Flatten is in the right-click menu.
    const pictureOnly = !!sel && !this.viewer.extra.size && ['image', 'whiteout', 'redact', 'link'].includes(sel.annot.kind);
    if (pictureOnly && sel.annot.image && bar.dataset.place !== 'floating') { bar.append(...this.imageBar.parts); return; }
    // From what is used most to what is used least: what does not fit goes under More from the end.
    if (this.viewer.extra.size) {
      const can = this.tools.together();
      section(bar, h('span', { class: 'style-hint', title: 'Properties follow the most common selected type. Changes apply to selected objects that support that property.' }, `${this.viewer.extra.size + 1} selected`),
        h('button', { class: 'btn small', title: 'Line up the selected objects, or space them evenly', 'aria-haspopup': 'menu', onclick: (e: MouseEvent) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          showMenu(r.left, r.bottom, this.arrangeItems());
        } }, icon('align', 16), 'Align'),
        can.group ? h('button', { class: 'btn small', title: `Keep the selected objects together (${keyLabel('group')})`, onclick: () => this.tools.group() }, icon('group', 16), 'Group') : null,
        can.ungroup ? h('button', { class: 'btn small', title: `Take the group apart (${keyLabel('ungroup')})`, onclick: () => this.tools.ungroup() }, icon('ungroup', 16), 'Ungroup') : null);
    }
    let opacity: HTMLElement | null = null;
    if (tool === 'markdown' || sel?.annot.markdown) this.drawNoteBar(bar, sel);
    else if (sel?.annot.kind === 'math') this.drawEquationBar(bar, sel);
    else if (!sel || !['image', 'whiteout', 'redact', 'link'].includes(sel.annot.kind)) opacity = this.drawLook(bar, sel);
    section(bar, pictureOnly ? null : angleControl(this.tools), opacity);
    if (!chosenNow || pictureOnly) return;
    section(bar,
      chosenNow.annots.some(canStack) ? h('button', { class: 'btn small', title: 'Put the selected objects over or under the others', 'aria-haspopup': 'menu', onclick: (e: MouseEvent) => this.stackMenu(e) }, icon('layers', 16), 'Order') : null,
      chosenNow.annots.some(canFlatten) ? h('button', { class: 'btn small style-flatten', title: 'Merge the selected objects into the page. They are drawn into the page when you save and can no longer be moved. Ctrl+Z undoes it.',
        onclick: () => this.flattenObjects([{ page: chosenNow.page, annots: chosenNow.annots }]) }, icon('flatten', 16), 'Flatten') : null);
  }

  /** The look of what is chosen or drawn next: colours first, then what its kind has. Gives back the opacity, which goes after the angle. */
  private drawLook(bar: HTMLElement, sel: ReturnType<Viewer['selectedAnnot']>): HTMLElement | null {
    const tool = this.tools.tool;
    // A signature and an attachment never use the style of what is drawn next.
    const showStyle = !!sel || (!['select', 'multiselect', 'lasso', 'hand', 'signature', 'attach', 'snip', 'read-picture', 'crop', 'crop-image', 'cert-box', 'edit-text', 'eraser', 'redact', 'whiteout', 'link'].includes(tool) && !tool.startsWith('field-'));
    if (tool === 'eraser' && !sel) {
      const mode = h('select', { 'aria-label': 'Eraser mode' }, h('option', { value: 'stroke' }, 'Whole stroke'), h('option', { value: 'partial' }, 'Partial stroke'));
      mode.value = getSettings().eraserMode;
      mode.addEventListener('change', () => saveSettings({ eraserMode: mode.value as 'stroke' | 'partial' }));
      const size = h('input', { type: 'range', min: 4, max: 120, step: 1, value: getSettings().eraserSize, 'aria-label': 'Eraser size', title: 'How wide the eraser is' });
      const typed = numberField('Eraser size in pixels', 'px', getSettings().eraserSize, { min: 4, max: 120 }, to => { size.value = String(to); saveSettings({ eraserSize: to }); });
      // Saved when let go: saving redraws this bar, which would drop the slider mid-drag.
      size.addEventListener('input', () => { typed.box.value = size.value; });
      size.addEventListener('change', () => saveSettings({ eraserSize: +size.value }));
      section(bar, h('label', null, 'Erase', mode), h('label', null, 'Size', typed.el, size));
    }
    if (tool === 'temporary-ink') section(bar, h('span', { class: 'style-hint' }, 'Screen only'), h('button', { class: 'btn small', onclick: () => this.viewer.clearTemporaryInk() }, 'Clear temporary ink'));
    if (!showStyle) return null;

    const style = sel ? { color: sel.annot.color, width: sel.annot.width, opacity: sel.annot.opacity, fill: sel.annot.fill ?? null, fontSize: sel.annot.fontSize ?? 12 } : this.tools.style(tool);
    const kind = sel?.annot.kind ?? tool;
    const apply = (patch: Partial<Annot>) => { void this.applyStyle(patch).catch(err => reportError('Changing style', err)); };

    /** Shows a number on what is chosen while its slider is dragged or it is typed. What is drawn next has nothing to show it on. */
    const show = (patch: (to: number) => Partial<Annot>) => (sel ? (to: number | null) => this.showStyle(to === null ? null : patch(to)) : undefined);

    const coloured = (c: string): Partial<Annot> => ({ color: c, ...(kind === 'text' || kind === 'callout' ? { textColor: c } : {}) });
    const paint = (c: string) => apply(coloured(c)), now = this.mixedStyle('color') ? '' : style.color.toLowerCase();
    const swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Colour' }, ...Object.entries(COLOURS).map(([c, name]) => h('button', {
      class: `swatch-btn${now === c ? ' active' : ''}`, style: { background: c }, 'data-colour': c, title: name, 'aria-label': name, 'aria-pressed': String(now === c), onclick: () => paint(c),
    })));
    let sampleColour = style.color;
    swatches.append(colourButton(style.color, paint, 'Any colour', c => { sampleColour = c ?? style.color; paintPreview(); this.showStyle(c === null ? null : coloured(c)); }));
    section(bar, swatches, this.fillControl(kind, style.fill, fill => apply({ fill })));

    const previewLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    previewLine.setAttribute('x1', '8'); previewLine.setAttribute('y1', '14'); previewLine.setAttribute('x2', '60'); previewLine.setAttribute('y2', '14'); previewLine.setAttribute('stroke-linecap', 'round');
    const previewSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    previewSvg.setAttribute('class', 'stroke-preview'); previewSvg.setAttribute('viewBox', '0 0 68 28'); previewSvg.setAttribute('aria-hidden', 'true'); previewSvg.append(previewLine);
    let previewWidth = style.width, previewOpacity = style.opacity;
    const paintPreview = () => { previewLine.setAttribute('stroke', sampleColour); previewLine.setAttribute('stroke-width', String(Math.min(24, previewWidth))); previewLine.setAttribute('opacity', String(previewOpacity)); };
    paintPreview();
    const isStroke = !['highlight','text','note','stamp','image','math'].includes(kind);
    const line: HTMLElement[] = [], letters: HTMLElement[] = [];
    if (isStroke) {
      const at = (width: number) => Math.sqrt(Math.max(0, (width - 0.25) / 39.75)) * 100;
      const range = h('input', { type: 'range', min: 0, max: 100, step: 1, value: at(style.width), 'aria-label': 'Thickness' });
      const { el } = numberField('Thickness in points', 'pt', this.mixedStyle('width') ? null : style.width, { min: 0.25, max: 40, step: 0.25 }, width => apply({ width }), {
        slider: { el: range, at, read: to => Math.round((0.25 + 39.75 * (to / 100) ** 2) * 100) / 100 },
        sample: to => { previewWidth = to ?? style.width; paintPreview(); }, show: show(width => ({ width })),
      });
      if (!sel) range.addEventListener('input', () => this.tools.setStyle({ width: previewWidth }, tool));
      line.push(h('label', null, 'Thickness', el, range, previewSvg));
    }
    const opacityRange = h('input', { type: 'range', min: 1, max: 100, step: 1, value: Math.round(style.opacity * 100), 'aria-label': 'Opacity' });
    const op = numberField('Opacity in percent', '%', this.mixedStyle('opacity') ? null : Math.round(style.opacity * 100), { min: 1, max: 100 }, to => apply({ opacity: to / 100 }), {
      slider: { el: opacityRange, at: to => to, read: to => to },
      sample: to => { previewOpacity = to === null ? style.opacity : to / 100; paintPreview(); }, show: show(to => ({ opacity: to / 100 })),
    });
    if (!sel) opacityRange.addEventListener('input', () => this.tools.setStyle({ opacity: previewOpacity }, tool));
    // Which ends have an arrowhead, for a chosen line, arrow, curve or polyline.
    if (sel && supportsStyle(sel.annot, 'heads')) {
      const ends = headsOf(sel.annot);
      const now = ends.start && ends.end ? 'both' : ends.start ? 'start' : ends.end ? 'end' : 'none';
      const es = h('select', { 'aria-label': 'Arrowheads' }, ...([['none', 'None'], ['end', 'At the end'], ['start', 'At the start'], ['both', 'Both ends']] as const).map(([value, label]) => h('option', { value, selected: now === value }, label)));
      if (this.mixedStyle('heads')) { es.prepend(h('option', { value: 'mixed', selected: true, disabled: true }, 'Mixed')); es.value = 'mixed'; }
      es.addEventListener('change', () => apply({ heads: es.value as Annot['heads'] }));
      line.push(h('label', null, 'Arrow', es));
    }
    const ends = sel && supportsStyle(sel.annot, 'tips') ? headsOf(sel.annot) : null;
    if (ends ? ends.start || ends.end : !sel && HEAD_TOOLS.includes(tool)) {
      const tips = (sel ? sel.annot : this.tools.style(tool)).tips, start = tips?.start ?? 'triangle', end = tips?.end ?? 'triangle';
      const now = ends?.start && !ends.end ? start : end, mixed = this.mixedStyle('tips') || (!!ends?.start && ends.end && start !== end);
      const ts = h('select', { 'aria-label': 'Look of the arrowheads', title: 'Look of the arrowheads' }, ...(Object.keys(TIP_NAMES) as Tip[]).map(t => h('option', { value: t, selected: !mixed && t === now }, TIP_NAMES[t])));
      if (mixed) { ts.prepend(h('option', { value: 'mixed', selected: true, disabled: true }, 'Mixed')); ts.value = 'mixed'; }
      ts.addEventListener('change', () => apply({ tips: { start: ts.value as Tip, end: ts.value as Tip } }));
      line.push(h('label', null, 'Head', ts));
    }
    if (sel ? supportsStyle(sel.annot, 'round') : ROUNDABLE.has(tool as Kind)) {
      line.push(h('label', null, 'Corners', numberField('Corners, how round in points', 'pt', this.mixedStyle('round', 0) ? null : (sel ? sel.annot : this.tools.style(tool)).round ?? 0, { min: 0, max: 200 }, to => apply({ round: to || undefined }), { title: 'How round the corners are, in points', show: show(to => ({ round: to || undefined })) }).el));
    }
    // Solid, dashed or dotted, for lines, arrows and outlined shapes.
    const lineTools = ['curve', 'curve-arrow', 'double-arrow', 'control-arrow'];
    if (DASHABLE.has(kind as Kind) || lineTools.includes(kind)) {
      const now = sel ? sel.annot.dash : this.tools.style(tool).dash;
      const ls = h('select', { 'aria-label': 'Line style' }, ...([['', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']] as const).map(([value, label]) => h('option', { value, selected: (now ?? '') === value }, label)));
      if (this.mixedStyle('dash')) { ls.prepend(h('option', { value: 'mixed', selected: true, disabled: true }, 'Mixed')); ls.value = 'mixed'; }
      ls.addEventListener('change', () => apply({ dash: (ls.value || undefined) as Annot['dash'] }));
      line.push(h('label', null, 'Line', ls));
    }
    if (kind === 'text' || kind === 'callout') {
      const cur = sel?.annot ?? this.tools.style(tool);
      const font = fontButton({ fontName: cur.fontName, font: cur.font }, c => apply({ fontName: c.fontName, font: c.font ?? cur.font }));
      if (this.mixedStyle('fontName') || this.mixedStyle('font', 'helvetica')) font.textContent = 'Mixed';
      const bold = !!cur.bold && !this.mixedStyle('bold', false), italic = !!cur.italic && !this.mixedStyle('italic', false);
      letters.push(h('label', null, 'Font', font),
        h('label', null, 'Size', numberField('Size of the letters in points', 'pt', this.mixedStyle('fontSize', 12) ? null : style.fontSize, { min: 4, max: 200 }, fontSize => apply({ fontSize }), { show: show(fontSize => ({ fontSize })) }).el),
        h('div', { class: 'style-set', role: 'group', 'aria-label': 'Bold and italic' },
          h('button', { class: `style-toggle${bold ? ' active' : ''}`, title: 'Bold', 'aria-label': 'Bold', 'aria-pressed': this.mixedStyle('bold', false) ? 'mixed' : String(bold), onclick: () => apply({ bold: !bold }) }, h('b', null, 'B')),
          h('button', { class: `style-toggle${italic ? ' active' : ''}`, title: 'Italic', 'aria-label': 'Italic', 'aria-pressed': this.mixedStyle('italic', false) ? 'mixed' : String(italic), onclick: () => apply({ italic: !italic }) }, h('i', null, 'I'))));
      if (sel) {
        const side = h('select', { 'aria-label': 'Side the text keeps to' }, ...([['', 'Automatic'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] as const).map(([value, label]) => h('option', { value, selected: (sel.annot.align ?? '') === value }, label)));
        if (this.mixedStyle('align')) { side.prepend(h('option', { value: 'mixed', selected: true, disabled: true }, 'Mixed')); side.value = 'mixed'; }
        side.addEventListener('change', () => apply({ align: (side.value || undefined) as Annot['align'] }));
        letters.push(h('label', null, 'Side', side));
      }
    }
    section(bar, ...letters);
    section(bar, ...line);
    return h('label', null, 'Opacity', op.el, opacityRange, kind === 'highlight' ? previewSvg : null);
  }

  /** Whether a shape or a text box is filled, and with what colour. Null for what has no inside. */
  private fillControl(kind: string, fill: string | null, pick: (fill: string | null) => void): HTMLElement | null {
    if (!['rect', 'ellipse', 'diamond', 'polygon', 'cloud', 'text', 'callout'].includes(kind)) return null;
    const on = h('input', { type: 'checkbox', checked: !!fill });
    on.indeterminate = this.mixedStyle('fill', null);
    let fillNow = fill ?? '#ffffff';
    on.addEventListener('change', () => pick(on.checked ? fillNow : null));
    return h('div', { class: 'style-set' }, h('label', { class: 'style-check' }, on, 'Fill'), colourButton(fillNow, c => { fillNow = c; pick(c); }, 'Fill colour', c => this.showStyle(c === null ? null : { fill: c })));
  }

  /** Controls for a Markdown note: its theme and text size. */
  private drawNoteBar(bar: HTMLElement, sel: ReturnType<Viewer['selectedAnnot']>) {
    const note = sel?.annot;
    const change = (patch: Partial<Annot>) => {
      if (sel && note) void this.applyStyle(patch).catch(err => reportError('Changing the note', err));
    };
    const size = numberField('Size of the letters in points', 'pt', note?.fontSize ?? this.tools.style('markdown').fontSize, { min: 6, max: 72 }, to => {
      if (note) change({ fontSize: to }); else this.tools.setStyle({ fontSize: to }, 'markdown');
    }, { show: note && (to => this.showStyle(to === null ? null : { fontSize: to })) });
    const v = note && !this.viewer.extra.size ? this.viewer.views.get(sel!.page.id) : null;
    section(bar, v ? h('button', { class: 'btn small', onclick: () => this.tools.openEditor(v, note!, false) }, 'Edit Markdown') : null,
      h('label', null, 'Theme', this.study.themeSelect(note?.mdTheme, id => {
        if (note) change({ mdTheme: id });
        else { saveSettings({ mdTheme: id }); }
      })),
      h('label', null, 'Size', size.el),
      h('button', { class: 'btn small', onclick: safe(() => this.study.themesDialog(note?.mdTheme), 'Themes') }, 'Edit themes…'));
  }

  /** Controls for a selected equation. */
  private drawEquationBar(bar: HTMLElement, sel: NonNullable<ReturnType<Viewer['selectedAnnot']>>) {
    const a = sel.annot;
    const change = (patch: Partial<Annot>) => { void this.applyStyle(patch).catch(err => reportError('Changing the equation', err)); };
    const v = this.viewer.extra.size ? null : this.viewer.views.get(sel.page.id);
    section(bar, v ? h('button', { class: 'btn small', onclick: safe(() => this.study.editEquation(v, a), 'Editing the equation') }, 'Edit equation') : null,
      h('label', null, 'Colour', colourButton(a.color, c => change({ color: c }), 'Equation colour', c => this.showStyle(c === null ? null : { color: c }))),
      h('label', null, 'Size', numberField('Size of the equation in points', 'pt', a.fontSize ?? 18, { min: 6, max: 96 }, to => change({ fontSize: to }), { show: to => this.showStyle(to === null ? null : { fontSize: to }) }).el));
  }

  /** Shows a change on what is chosen while its control is still being used. Null shows it as it is. */
  private showStyle(patch: Partial<Annot> | null) {
    const chosen = this.viewer.selectedAnnots(), { live } = this.tools;
    if (!patch) live.back();
    else if (chosen) live.show(() => this.styled(chosen, patch));
  }

  /** What a change of style makes of the chosen objects, as they are now. Those that are locked, hidden or without that style are left out. */
  private async styled(chosen: { page: PageRef; annots: Annot[] }, patch: Partial<Annot>): Promise<(Edit & { changes: Partial<Annot> })[]> {
    const annots = chosen.annots.map(a => chosen.page.annots.find(current => current.id === a.id)).filter((a): a is Annot => !!a && canChange(a));
    const pairs = await Promise.all(annots.map(async before => {
      const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => supportsStyle(before, key))) as Partial<Annot>;
      if (!Object.keys(changes).length) return null;
      if (changes.color && supportsStyle(before, 'textColor')) changes.textColor = changes.color;
      const { ghost: _g, ...rest } = before;
      let after: Annot = { ...rest, ...changes };
      if (after.markdown && (changes.fontSize !== undefined || changes.mdTheme !== undefined)) after = await fitMarkdown(after);
      if (after.kind === 'math' && changes.fontSize !== undefined) {
        const math = await texToSvg(after.latex ?? '', after.mathDisplay !== false), size = mathBoxSize(math, changes.fontSize);
        const cx = (before.rect[0] + before.rect[2]) / 2, cy = (before.rect[1] + before.rect[3]) / 2;
        after = { ...after, mathSvg: math.svg, rect: [cx - size.w / 2, cy - size.h / 2, cx + size.w / 2, cy + size.h / 2] };
      }
      return { before, after, changes };
    }));
    return pairs.filter(p => p !== null);
  }

  private applyStyle(patch: Partial<Annot>): Promise<void> {
    const chosen = this.viewer.selectedAnnots(), session = this.session;
    const tool = this.tools.tool;
    const next = this.tools.live.settle(this.styleChanges.then(() => this.changeStyle(patch, session, chosen, tool)));
    this.styleChanges = next.catch(() => {});
    return next;
  }

  private async changeStyle(patch: Partial<Annot>, session: Session | null, chosen: ReturnType<Viewer['selectedAnnots']>, tool: Tool) {
    if (chosen && session) {
      if (!this.sessions.includes(session) || !session.pages.includes(chosen.page)) return;
      const edits = await this.styled(chosen, patch);
      if (!edits.length || !this.sessions.includes(session) || !session.pages.includes(chosen.page) || edits.some(p => chosen.page.annots.find(a => a.id === p.before.id) !== p.before)) { this.drawStyleBar(); return; }
      // A number brought back to where it was is nothing to undo.
      const changed = edits.filter(({ before, changes }) => (Object.keys(changes) as (keyof Annot)[]).some(key => JSON.stringify(before[key]) !== JSON.stringify(changes[key])));
      if (changed.length) session.replaceMany(chosen.page, changed, 'Change style');
      // Selection edits also become the defaults for the next item of each affected type.
      const remembered = new Set<Tool>();
      for (const { after, changes } of edits) {
        const tool = styleTool(after);
        if (tool && !remembered.has(tool)) {
          remembered.add(tool);
          const { textColor: _tc, mdTheme: _md, heads: _h, align: _a, ...defaults } = changes;
          this.tools.setStyle(defaults as never, tool);
        }
      }
      if (patch.mdTheme !== undefined) saveSettings({ mdTheme: patch.mdTheme });
    } else {
      this.tools.setStyle(patch as never, tool);
    }
    this.drawStyleBar();
  }

  // ---- Documents and tabs ----

  private drawTabs() {
    this.scheduleWorkspace();
    for (const [index, pane] of this.panes.entries()) this.drawPaneTabs(pane, index);
  }

  private drawPaneTabs(pane: DocumentPane, index: number) {
    const tabs = pane.tabs, sessions = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === index);
    const scroll = tabs.scrollLeft;
    const focusedGroup = tabs.contains(document.activeElement) ? document.activeElement?.closest<HTMLElement>('.tab-group')?.dataset.collectionId : undefined;
    clear(tabs);
    const containers = new Map<string, HTMLElement>();
    for (const s of sessions) {
      let container: HTMLElement = tabs;
      const group = s.collectionId ? this.tabGroups.get(s.collectionId) : undefined;
      if (group) {
        let existing = containers.get(group.id);
        if (!existing) {
          const members = sessions.filter(item => item.collectionId === group.id);
          const toggle = h('button', {
            class: 'tab-group-toggle', type: 'button', 'aria-expanded': String(!group.collapsed),
            'aria-label': `${group.collapsed ? 'Expand' : 'Collapse'} ${group.name}, ${members.length} document${members.length === 1 ? '' : 's'}`,
            title: `${group.name}: click to ${group.collapsed ? 'expand' : 'collapse'}. Right-click for group actions.`,
            onclick: () => { group.collapsed = !group.collapsed; void updateCollection(group); this.drawTabs(); },
            oncontextmenu: (e: MouseEvent) => { e.preventDefault(); this.collectionMenu(e, group); },
          }, icon(group.collapsed ? 'chevRight' : 'chevDown', 12), h('span', { class: 'tab-group-name' }, group.name), h('span', { class: 'tab-group-count' }, String(members.length)));
          existing = h('div', { class: `tab-group${group.collapsed ? ' collapsed' : ''}${members.includes(pane.session!) ? ' has-active' : ''}`, role: 'group', 'aria-label': group.name, 'data-collection-id': group.id }, toggle);
          existing.style.setProperty('--group-colour', group.colour);
          containers.set(group.id, existing);
          tabs.append(existing);
        }
        container = existing;
      }
      const tab = h('div', {
        class: `doc-tab${s === pane.session ? ' active' : ''}`, role: 'tab', 'aria-selected': String(s === pane.session), tabindex: 0,
        'data-session-id': s.id, draggable: true, title: `${s.name}\nDrag to reorder. Ctrl+Shift+Left/Right moves this tab.`,
        onclick: () => { this.hideHome(); this.activate(s); },
        oncontextmenu: (e: MouseEvent) => { e.preventDefault(); this.tabMenu(e, s); },
        onpointerdown: (e: PointerEvent) => { tab.draggable = !(e.target as Element).closest('button'); },
        ondragstart: (e: DragEvent) => {
          if (!e.dataTransfer) return;
          this.draggedTab = s;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-pdfy-tab', s.id);
          tab.classList.add('dragging');
        },
        ondragend: () => {
          this.draggedTab = null;
          tab.classList.remove('dragging');
          this.clearTabDrop();
        },
        onkeydown: (e: KeyboardEvent) => {
          if (e.target !== tab || !e.ctrlKey || !e.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          const neighbor = sessions[sessions.indexOf(s) + (e.key === 'ArrowLeft' ? -1 : 1)];
          if (neighbor) this.moveTab(s, this.sessions.indexOf(neighbor));
        },
      },
      s.dirty ? h('span', { class: 'dot', title: 'Unsaved changes' }) : null,
      h('span', { class: 'name' }, s.name),
      h('button', { class: 'icon-btn small', draggable: false, title: 'Close', 'aria-label': `Close ${s.name}`, onclick: safe((e: Event) => { e.stopPropagation(); return this.closeSession(s); }, 'Closing') }, icon('close', 13)));
      container.append(tab);
    }
    tabs.scrollLeft = scroll;
    pane.arrows.settle(pane.session?.id);
    if (focusedGroup) tabs.querySelector<HTMLButtonElement>(`[data-collection-id="${CSS.escape(focusedGroup)}"] .tab-group-toggle`)?.focus({ preventScroll: true });
  }

  private clearTabDrop() {
    for (const pane of this.panes) {
      for (const tab of pane.tabs.querySelectorAll('.drop-before, .drop-after')) tab.classList.remove('drop-before', 'drop-after');
      for (const group of pane.tabs.querySelectorAll('.drop-target')) group.classList.remove('drop-target');
    }
  }

  private tabDropIndex(x: number, tabs: HTMLElement = this.tabsEl) {
    const visible = [...tabs.querySelectorAll<HTMLElement>('.doc-tab')].filter(tab => tab.getBoundingClientRect().width > 0);
    const next = visible.find(tab => {
      const box = tab.getBoundingClientRect(); return box.width > 0 && x < box.left + box.width / 2;
    });
    return next ? this.sessions.findIndex(s => s.id === next.dataset.sessionId) : visible.length ? this.sessions.findIndex(s => s.id === visible.at(-1)!.dataset.sessionId) + 1 : this.sessions.length;
  }

  private dragTabOver(e: DragEvent) {
    if (!this.draggedTab) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    this.clearTabDrop();
    const group = (e.target as Element).closest<HTMLElement>('.tab-group');
    if (group) group.classList.add('drop-target');
    const tabs = e.currentTarget as HTMLElement;
    const slot = this.tabDropIndex(e.clientX, tabs);
    const target = this.sessions[slot];
    const next = tabs.querySelector(`[data-session-id="${target?.id}"]`);
    if (next) next.classList.add('drop-before');
    else [...tabs.querySelectorAll('.doc-tab')].filter(tab => tab.getBoundingClientRect().width > 0).at(-1)?.classList.add('drop-after');
  }

  private dropTab(e: DragEvent) {
    const source = this.draggedTab;
    if (!source) return;
    e.preventDefault();
    e.stopPropagation();
    const tabs = e.currentTarget as HTMLElement;
    const from = this.sessions.indexOf(source), slot = this.tabDropIndex(e.clientX, tabs);
    const pane = Number(tabs.closest<HTMLElement>('.pane-tabbar')?.dataset.pane ?? 0);
    const crossed = pane !== (this.paneOf.get(source) ?? 0);
    this.draggedTab = null;
    this.clearTabDrop();
    const group = (e.target as Element).closest<HTMLElement>('.tab-group')?.dataset.collectionId ?? (crossed ? source.collectionId : null);
    if (crossed) this.moveSessionToPane(source, pane);
    if ((source.collectionId ?? null) !== group) {
      void this.moveToCollection(source, group).then(moved => { if (moved) this.moveTab(source, slot - (from < slot ? 1 : 0)); }).catch(err => reportError('Moving tab', err));
      return;
    }
    this.moveTab(source, slot - (from < slot ? 1 : 0));
  }

  private moveTab(session: Session, index: number) {
    const from = this.sessions.indexOf(session);
    if (from < 0) return;
    const to = Math.max(0, Math.min(this.sessions.length - 1, index));
    if (from === to) return;
    const tabs = this.panes[this.paneOf.get(session) ?? 0].tabs;
    const focused = tabs.contains(document.activeElement);
    this.sessions.splice(from, 1);
    this.sessions.splice(to, 0, session);
    this.tabsArranged = true;
    this.keepCollectionTabsTogether();
    this.updateTabOrder();
    void this.rememberOpenTabs().then(() => { if (this.showingHome) void this.home.draw(); });
    this.drawTabs();
    if (focused) {
      const moved = tabs.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(session.id)}"]`);
      moved?.focus({ preventScroll: true });
      moved?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private updateTabOrder() {
    for (const s of this.sessions) s.tabOrder = this.nextTabOrder = Math.max(Date.now(), this.nextTabOrder + 1);
  }

  /**
   * Opening routes use natural A–Z order until the owner arranges tabs by hand. After that their
   * order is kept and new tabs go at the end, until every tab is closed. Collection members stay together.
   */
  private get tabsArranged() { try { return localStorage.getItem('pdfy.tabsArranged') === '1'; } catch { return false; } }
  private set tabsArranged(on: boolean) { try { if (on) localStorage.setItem('pdfy.tabsArranged', '1'); else localStorage.removeItem('pdfy.tabsArranged'); } catch { /* order is a convenience */ } }

  private sortOpenedTabs() {
    if (this.sessions.length <= 1) this.tabsArranged = false;
    if (!this.tabsArranged) this.sessions.sort((a, b) => byName.compare(a.name, b.name));
    this.keepCollectionTabsTogether();
    this.updateTabOrder();
  }

  private keepCollectionTabsTogether() {
    const groups = new Map<string, Session[]>();
    for (const s of this.sessions) if (s.collectionId) {
      const members = groups.get(s.collectionId) ?? [];
      members.push(s); groups.set(s.collectionId, members);
    }
    const placed = new Set<string>();
    this.sessions = this.sessions.flatMap(s => {
      if (!s.collectionId) return [s];
      if (placed.has(s.collectionId)) return [];
      placed.add(s.collectionId);
      return groups.get(s.collectionId)!;
    });
  }

  /** Refresh saved group names, colours and membership after library changes. */
  async collectionsChanged() {
    const run = ++this.collectionRun;
    const groups = await listCollections();
    const items = (await Promise.all(groups.map(c => listItems(c.id)))).flat();
    const assignments = await Promise.all(this.sessions.map(async session => {
      const ids: string[] = [];
      if (session.handle && !this.ungroupedTabs.has(session)) {
        for (const item of items) {
          if (item.name === session.handle.name && await session.handle.isSameEntry(item.handle).catch(() => false)) ids.push(item.collection);
        }
      }
      return { session, id: session.collectionId && ids.includes(session.collectionId) ? session.collectionId : ids[0] ?? null };
    }));
    if (run !== this.collectionRun) return;
    const previousGroup = this.session?.collectionId;
    this.tabGroups = new Map(groups.map(c => [c.id, c]));
    for (const { session, id } of assignments) if (this.sessions.includes(session)) session.collectionId = id;
    const activeGroup = this.session?.collectionId ? this.tabGroups.get(this.session.collectionId) : undefined;
    if (activeGroup?.collapsed && activeGroup.id !== previousGroup) {
      activeGroup.collapsed = false; void updateCollection(activeGroup);
    }
    this.keepCollectionTabsTogether();
    this.drawTabs();
  }

  private async moveToCollection(session: Session, id: string | null): Promise<boolean> {
    if (!this.sessions.includes(session)) return false;
    if (!session.handle) { toast('Save the document first to put it in a collection.', 'info'); return false; }
    if (id && !this.tabGroups.has(id)) return false;
    if (!await moveCollectionFile(session.name, session.handle, session.collectionId, id, session.pages.length)) {
      toast('The tab could not be moved. Try again.', 'error'); return false;
    }
    session.collectionId = id;
    if (id) this.ungroupedTabs.delete(session); else this.ungroupedTabs.add(session);
    await this.collectionsChanged();
    this.updateTabOrder();
    await this.rememberOpenTabs();
    return true;
  }

  private collectionMenu(e: MouseEvent, group: Collection) {
    const pane = this.activePane;
    showMenu(e.clientX, e.clientY, [
      { label: group.collapsed ? 'Expand group' : 'Collapse group', icon: group.collapsed ? 'chevRight' : 'chevDown', run: () => {
        group.collapsed = !group.collapsed; void updateCollection(group); this.drawTabs();
      } },
      { label: 'Rename or colour…', icon: 'edit', run: () => this.home.editCollection(group) },
      { label: 'Close group', icon: 'close', run: () => this.closeTabs(this.sessions.filter(s => s.collectionId === group.id && (this.paneOf.get(s) ?? 0) === pane)) },
    ]);
  }

  rememberOpenTabs(): Promise<unknown> {
    const order = this.sessions.filter(s => s.handle).map(s => ({ handle: s.handle!, order: s.tabOrder }));
    this.orderWrites = this.orderWrites.then(() => rememberTabOrder(order));
    return this.orderWrites;
  }

  private refresh(redrawTabs = true) {
    const s = this.session;
    const placed = getSettings().pageControls;
    const mode = placed === 'hidden' && this.peekControls ? 'floating' : placed;
    const floating = mode !== 'bar';
    this.zoomControls.classList.toggle('controls-off', mode === 'hidden'); this.pageControls.classList.toggle('controls-off', mode === 'hidden');
    this.readingStatus.hidden = floating || !s || this.showingHome || this.pageEditor.isOpen;
    if (this.readingStatus.parentElement !== this.paneCols[this.activePane]) this.paneCols[this.activePane].append(this.readingStatus);
    const controlsHost = floating ? this.panes[this.activePane].el : this.readingStatus;
    if (this.pageControls.parentElement !== controlsHost) controlsHost.append(this.pageControls, this.zoomControls);
    for (const [index,pane] of this.panes.entries()) {
      let status = this.passiveStatuses.get(index);
      if (!status) {
        const page = h('input',{class:'pane-page',type:'number',min:1,'aria-label':`Page in pane ${index+1}`,style:{width:'48px'}});
        page.addEventListener('change',()=>{this.focusPane(index);pane.viewer.goTo(+page.value-1);});
        const zoom = h('input',{class:'pane-zoom','aria-label':`Zoom in pane ${index+1}`,style:{width:'60px'}});
        zoom.addEventListener('change',()=>{this.focusPane(index);pane.viewer.setScale(parseFloat(zoom.value)/100);});
        const fit = h('button',{class:'btn small',onclick:()=>{this.focusPane(index);pane.viewer.setFit('page');}},'Fit page');
        status=h('footer',{class:'reading-status pane-reading-status','aria-label':`Reading controls in pane ${index+1}`},
          h('button',{class:'icon-btn small', 'aria-label':`Previous page in pane ${index+1}`,onclick:()=>{this.focusPane(index);pane.viewer.goTo(pane.viewer.current-1);}},icon('chevLeft',14)),page,
          h('button',{class:'icon-btn small','aria-label':`Next page in pane ${index+1}`,onclick:()=>{this.focusPane(index);pane.viewer.goTo(pane.viewer.current+1);}},icon('chevRight',14)),fit,zoom);
        this.passiveStatuses.set(index,status);this.paneCols[index].append(status);
      }
      status.hidden = floating || index === this.activePane || !pane.session || this.showingHome || this.pageEditor.isOpen || (index===1&&!this.splitView);
      (status.querySelector('.pane-page') as HTMLInputElement).value=String(pane.viewer.current+1);
      (status.querySelector('.pane-zoom') as HTMLInputElement).value=`${Math.round(pane.viewer.zoomScale*100)}%`;
      const inset = mode === 'floating' ? (this.splitView ? 112 : 56) : 8;
      if (pane.viewer.bottomInset !== inset) { pane.viewer.bottomInset = inset; pane.viewer.relayout(pane.viewer.fit !== 'none'); }
    }
    if (!s && !this.splitView) this.showingHome = false;
    this.startEl.hidden = this.splitView ? !this.showingHome : !!s && !this.showingHome;
    this.pageControls.hidden = !s; this.zoomControls.hidden = !s;
    // Home fills the whole area, so the side lists step aside while it shows.
    this.panels.host.classList.toggle('behind-home', !this.startEl.hidden);
    for (const [index, pane] of this.panes.entries()) {
      pane.header.classList.toggle('active', index === this.activePane);
      pane.el.classList.toggle('active', index === this.activePane);
      pane.header.querySelector('.tab-home')?.classList.toggle('active', index === this.activePane && !this.startEl.hidden);
      pane.empty.hidden = !!pane.session || (index === this.activePane && !this.startEl.hidden);
      if (index !== this.activePane) pane.viewer.scroller.style.visibility = pane.session ? 'visible' : 'hidden';
    }
    this.viewer.scroller.style.visibility = s ? 'visible' : 'hidden';
    if (redrawTabs) this.drawTabs();
    this.syncRibbon();
    this.pageInput.value = s ? String(this.viewer.current + 1) : '';
    this.pageTotal.textContent = s ? String(s.pages.length) : '–';
    this.pageInput.disabled = !s;
    this.zoomInput.disabled = !s;
    this.bookmarkBtn.disabled = !s;
    this.syncBookmarks();
    document.title = s ? `${s.name}${s.dirty ? ' •' : ''} – Meletiq PDF` : 'Meletiq PDF';
    this.titleText.textContent = s ? `${s.name}${s.dirty ? ' •' : ''}` : '';
    this.titleDirty.hidden = !s?.dirty;
    this.titleDirty.title = s ? `${s.name}: unsaved changes` : '';
    this.titleDirty.setAttribute('aria-label', this.titleDirty.title);
    this.syncZoomMode();
    this.syncReading();
    this.updateMemory();
  }

  /** Only a page the reader can see counts towards the pages read (Alt+Left and Alt+Right). */
  syncReading() {
    const seen = !document.hidden && !document.documentElement.classList.contains('win-min') && this.startEl.hidden && !this.pageEditor.isOpen && !presenting();
    for (const [index, pane] of this.panes.entries()) pane.viewer.setOnScreen(seen && index === this.activePane);
    if (seen !== this.seen) { this.seen = seen; pageVideoInView(); }
  }

  private syncZoomMode() { const button = this.zoomControls.querySelector('[aria-label="Auto zoom"]'); if (button) button.textContent = this.viewer.fit === 'page' ? 'Fit page' : this.viewer.fit === 'width' ? 'Fit width' : 'Fit'; /* the % box beside it already shows the zoom */ }

  private updateMemory() {
    const m = performance.memory;
    const mb = m ? Math.round(m.usedJSHeapSize / 1048576) : 0;
    const pages = this.viewer.views.size;
    this.memEl.textContent = m && this.session ? `Meletiq PDF is using ${mb} MB of memory, with ${pages} page${pages === 1 ? '' : 's'} drawn.`
      : m ? `Meletiq PDF is using ${mb} MB of memory.` : '';
  }

  add(session: Session, paneIndex = this.activePane, activate = true) {
    this.showingHome = false;
    session.tabOrder = this.nextTabOrder = Math.max(Date.now(), this.nextTabOrder + 1);
    this.sessions.push(session);
    this.paneOf.set(session, this.splitView ? paneIndex : 0);
    this.sortOpenedTabs();
    this.listen(session);
    if (activate) this.activate(session); else this.drawTabs();
  }

  /** Keeps the screen and the recovery copy in step with one document's changes. */
  private listen(session: Session) {
    this.journalOff.set(session, session.on(c => {
      if (session === this.session) {
        if (c.kind !== 'meta') this.panels.change(c.kind);
        if (c.kind === 'structure') {
          const sel = this.viewer.selectedAnnot();
          if (!sel) this.viewer.select(null);
        }
        this.refresh();
        this.imageBar.sync();
      } else this.drawTabs();
      this.scheduleJournal(session);
    }));
  }

  /** Stops following a document that is leaving its tab, and drops its recovery copy. */
  private unlisten(session: Session) {
    this.journalOff.get(session)?.();
    this.journalOff.delete(session);
    clearTimeout(this.journalTimers.get(session));
    this.journalTimers.delete(session);
    void dropJournal(session.id);
  }

  activate(session: Session | null, cycling = false) {
    if (!cycling) this.endTabCycle();
    if (session && this.splitView) this.focusPane(this.paneOf.get(session) ?? 0);
    const group = session?.collectionId ? this.tabGroups.get(session.collectionId) : undefined;
    if (group?.collapsed) {
      group.collapsed = false; void updateCollection(group);
      if (session === this.session) this.drawTabs();
    }
    if (session === this.session && session) { this.panes[this.activePane].arrows.reveal(session.id); return; }
    this.stopReading();
    this.tools.cancel();
    this.tools.commitEdit();
    closeWordLayer();
    closeDictionary();
    closeVoicePlayer();
    closeVideoPlayer();
    this.session = session;
    if (session && !this.tabCycle) this.recentTabs = [session, ...this.recentTabs.filter(s => s !== session)];
    this.panes[this.activePane].session = session;
    this.viewer.attach(session);
    this.panels.attach(session);
    this.pageEditor.attach();
    this.imageBar.sync();
    this.refresh();
    if (session) this.zoomInput.value = `${Math.round(this.viewer.scale * 100)}%`;
    void this.drawStart();
  }

  private scheduleJournal(session: Session) {
    clearTimeout(this.journalTimers.get(session));
    this.journalTimers.set(session, window.setTimeout(() => {
      this.journalTimers.delete(session);
      if (!this.sessions.includes(session)) return;
      if (session.dirty) saveJournal(session).catch(err => console.warn('Recovery save', err));
      else void dropJournal(session.id);
    }, 2500));
  }

  private endTabCycle() {
    const c = this.tabCycle;
    if (!c) return;
    this.tabCycle = null;
    if (this.session) this.recentTabs = [this.session, ...this.recentTabs.filter(s => s !== this.session && this.sessions.includes(s))];
  }

  closeSession(session: Session, batch?: CloseBatch): Promise<void> {
    const current = this.closing.get(session);
    if (current) return current;
    if (!this.sessions.includes(session)) return Promise.resolve();
    // Already being closed with others: the same close, not a second question.
    if (!batch && this.closingGroup?.batch.sessions.includes(session)) return this.closingGroup.done.then(() => {});
    const closing = this.closeSessionOnce(session, batch ?? { sessions: [session], saveAll: false, agreed: new Map() }).finally(() => this.closing.delete(session));
    this.closing.set(session, closing);
    return closing;
  }

  /** Closes documents as one. A close already under way is answered first, and stopping that one stops this one too. */
  private closeTogether(sessions: Session[], close: (batch: CloseBatch) => Promise<boolean>): Promise<boolean> {
    const batch: CloseBatch = { sessions, saveAll: false, agreed: new Map() };
    const before = this.closingGroup?.done, alone = [...this.closing];
    const done = (async () => {
      if (before && !await before.catch(() => false)) return false;
      await Promise.allSettled(alone.map(([, closing]) => closing));
      if (alone.some(([session]) => this.sessions.includes(session))) return false;
      return close(batch);
    })().finally(() => { if (this.closingGroup?.batch === batch) this.closingGroup = null; });
    this.closingGroup = { batch, done };
    return done;
  }

  private async closeTabs(tabs: Session[]) {
    await this.closeTogether(tabs, async batch => {
      for (const tab of tabs) { await this.closeSession(tab, batch); if (this.sessions.includes(tab)) return false; }
      return true;
    });
  }

  private async settleSession(session: Session) {
    const pane = this.panes[this.paneOf.get(session) ?? 0];
    if (pane.session === session) await pane.tools.settle();
  }

  /** Finishes what is still being typed, changed or saved in a document, so closing knows about all of it. */
  private async finishWork(session: Session) {
    const typing = document.activeElement as HTMLElement | null;
    if (typing?.matches?.('input, select, textarea') && !typing.closest('.overlay-bg')) typing.blur();
    await this.settleSession(session);
    await this.styleChanges;
    await this.saves.get(session)?.promise;
    await this.settleSession(session);
  }

  /** Whether closing a document now loses nothing the user did not choose to drop. */
  private mayClose(session: Session, batch: CloseBatch) {
    return !session.dirty || batch.agreed.get(session) === session.revision;
  }

  private keepOpen(session: Session) {
    toast(`“${session.name}” was edited while it was closing, so it stays open.`, 'info');
    return false;
  }

  /** Settles what happens to a document's unsaved edits. False means it has to stay open. */
  private async approveClose(session: Session, batch: CloseBatch): Promise<boolean> {
    await this.finishWork(session);
    if (!this.sessions.includes(session)) return true;
    const settled = batch.agreed.has(session);
    if (this.mayClose(session, batch)) { if (!settled) batch.agreed.set(session, null); return true; }
    if (settled) return this.keepOpen(session);
    const choice = batch.saveAll && batch.sessions.includes(session) ? 'save' : await this.askToClose(session, batch);
    if (choice === 'cancel') return false;
    if (choice === 'discard') { batch.agreed.set(session, session.revision); return true; }
    if (choice === 'all') { batch.saveAll = true; await this.askWriteAccess(batch); }
    // It may have been saved while the question was on screen.
    await this.finishWork(session);
    let saved = true;
    if (session.dirty) {
      if (!session.handle) this.activate(session);   // The user sees which document the chooser is for.
      saved = await this.saveSession(session);
      await this.finishWork(session);
    }
    if (!saved || session.dirty) { if (this.sessions.includes(session)) this.activate(session); return false; }
    batch.agreed.set(session, null);
    return true;
  }

  /** The question about unsaved edits. When more documents are waiting to be asked about, it can answer for all of them. */
  private async askToClose(session: Session, batch: CloseBatch) {
    const waiting: Session[] = [];
    if (batch.sessions.includes(session)) for (const other of batch.sessions) {
      if (other === session || batch.agreed.has(other)) continue;
      await this.finishWork(other);
      if (this.sessions.includes(other) && other.dirty) waiting.push(other);
    }
    this.activate(session);
    const names = waiting.slice(0, 4).map(s => `"${s.name}"`).join(', '), more = waiting.length - 4;
    return openDialog<'save' | 'all' | 'discard' | 'cancel'>('Unsaved changes', h('div', null,
      h('p', null, `Save your changes to "${session.name}" before closing?`),
      waiting.length ? h('p', { class: 'muted' }, `Also not saved: ${names}${more > 0 ? ` and ${more} more` : ''}.`) : null),
    [{ label: 'Cancel', value: 'cancel' }, { label: "Don't save", value: 'discard' }, { label: 'Save', value: 'save', primary: !waiting.length },
      ...(waiting.length ? [{ label: `Save all (${waiting.length + 1})`, value: 'all' as const, primary: true }] : [])], 'cancel');
  }

  /** Write access can only be asked for right after a click, so that is done for all files before the first is saved. */
  private async askWriteAccess(batch: CloseBatch) {
    for (const s of batch.sessions) {
      if (!s.handle || !s.dirty || this.mayClose(s, batch)) continue;
      try {
        if (await s.handle.queryPermission?.({ mode: 'readwrite' }) !== 'granted') await s.handle.requestPermission?.({ mode: 'readwrite' });
      } catch { /* Saving asks again. */ }
    }
  }

  private async closeSessionOnce(session: Session, batch: CloseBatch) {
    if (!await this.approveClose(session, batch)) return;
    // File/drop/clipboard opens can provide a File without a persistent disk handle.
    // Remember its name and position too; reopening will ask the user to choose that file.
    const openedFile = [...session.sources.values()].some(source => source.fileBacked || source.blob instanceof File);
    if (session.handle || openedFile) {
      const recorded = await addClosed(session.name, session.handle, session === this.session ? this.viewer.current : lastPage(`${session.name}:${session.pages.length}`), session.pages.length, session.tabOrder);
      if (!recorded) toast(`“${session.name}” closed, but its history entry could not be saved.`, 'error');
    }
    const i = this.sessions.indexOf(session);
    if (i < 0) return;
    if (!this.mayClose(session, batch)) { this.keepOpen(session); return; }
    const paneIndex = this.paneOf.get(session) ?? 0, pane = this.panes[paneIndex];
    const paneSlot = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === paneIndex).indexOf(session);
    this.sessions.splice(i, 1);
    this.unlisten(session);
    const remaining = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === paneIndex);
    const next = remaining[Math.min(paneSlot, remaining.length - 1)] ?? null;
    if (pane.session === session) {
      if (paneIndex === this.activePane) this.activate(next);
      else { pane.session = next; pane.viewer.attach(next); pane.imageBar.sync(); }
    }
    closeScripts(session);
    await session.close();
    this.refresh();
  }

  /** The window is closing. Offers to save the unsaved documents. False means it stays open. */
  closeAllForExit(): Promise<boolean> {
    // The window asks each time its X is pressed. It is one close, with one set of questions.
    return this.exitRun ??= this.closeForExit().finally(() => { this.exitRun = null; });
  }

  private async closeForExit(): Promise<boolean> {
    // Everything is closed and written down already.
    if (this.exiting && !this.sessions.length) return true;
    return this.closeTogether([...this.sessions], batch => this.closeAll(batch));
  }

  private async closeAll(batch: CloseBatch): Promise<boolean> {
    for (const pane of this.panes) pane.viewer.finishZoom();
    const original = batch.sessions = [...this.sessions], selected = this.panes.map(p => p.session);
    const views = new Map(original.map(s => { const v = this.panes[this.paneOf.get(s) ?? 0].viewer; return [s, v.session === s ? v.viewState() : this.tabViewStates.get(s)] as const; }));
    const activePane = this.activePane, split = this.splitView;
    await this.persistWorkspace();
    for (const s of original) if (!await this.approveClose(s, batch)) return false;
    // Nothing is closed yet, so a document edited since its turn keeps all of them open.
    for (const s of original) if (!await this.approveClose(s, batch)) return false;
    this.exiting = true;
    let closed = false;
    try {
      await Promise.all([...this.saves.values()].map(job => job.promise));
      for (const s of [...this.sessions]) {
        await this.closeSession(s, batch);
        if (this.sessions.includes(s)) return false;
      }
      closed = true;
    } finally {
      if (!closed) { this.exiting = false; await this.persistWorkspace(); }
    }
    // Include files first saved by the exit prompts; closed sessions retain their handles.
    const tabs = original.filter(s => s.handle);
    await this.workspaceWrites;
    await writeWorkspace({ tabs: tabs.map(s => ({ handle: s.handle!, pane: this.paneOf.get(s) ?? 0, view: views.get(s) })), selected: [tabs.indexOf(selected[0]!), tabs.indexOf(selected[1]!)], activePane, split });
    return true;
  }

  // ---- Opening ----

  async openDialog() {
    const paneIndex = this.activePane;
    if (window.showOpenFilePicker) {
      let handles: FileSystemFileHandle[];
      try {
        handles = await window.showOpenFilePicker({
          multiple: true,
          types: [{ description: 'PDF, images, Office and Excalidraw files', accept: { 'application/pdf': ['.pdf'], 'application/json': ['.excalidraw', '.excalidrawlib'], 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.heic', '.heif'], 'application/dicom': ['.dcm'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'], 'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'] } }],
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        throw err;
      }
      for (const handle of handles.sort((a, b) => byName.compare(a.name, b.name))) await this.openHandle(handle, undefined, paneIndex);
      return;
    }
    const files = await pickFiles('.pdf,image/*,.excalidraw,.excalidrawlib', true);
    for (const f of files.sort((a, b) => byName.compare(a.name, b.name))) await this.openFile(f, null, paneIndex);
  }

  async openHandle(handle: FileSystemFileHandle, page?: number, paneIndex = this.activePane) {
    const allowed = await readableHandle(handle);
    if (!allowed) { toast(`File access was not granted for “${handle.name}”.`, 'info'); return; }
    handle = allowed;
    let file: File;
    try { file = await handle.getFile(); }
    catch { toast(`"${handle.name}" could not be read. It may have moved.`, 'error'); return; }
    rememberHandle(file, handle);
    this.hideHome();
    await this.openFile(file, handle, paneIndex);
    if (page !== undefined && this.session?.handle && this.session.name === handle.name && page < this.session.pages.length) this.viewer.goTo(page);
  }

  async openFile(file: File, handle: FileSystemFileHandle | null = null, paneIndex = this.activePane) {
    if (/\.(docx|xlsx|pptx)$/i.test(file.name)) {
      await this.openOffice(file);
      return;
    }
    if (/\.excalidraw(lib)?$/i.test(file.name)) {
      await openExcalidraw(this, file, () => this.pasteSpot());
      return;
    }
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name) || isHeic(file) || isDicom(file)) {
      await this.pasteImages([file], file.name);
      return;
    }
    if (!handle) {
      const located = await locateFile(file);
      if (located.ok && located.handle) handle = located.handle;
    }
    await this.openPdfBlob(file, file.name, handle, paneIndex);
  }

  private fileOpens: Promise<unknown> = Promise.resolve();
  /** True when the last restored file was still opening after 8 s (it carries on in the background). */
  private lastOpenLate = false;
  openPdfBlob(blob: Blob, name: string, handle: FileSystemFileHandle | null = null, paneIndex = this.activePane, restoring = false, onLate?: (s: Session | null) => void): Promise<Session | null> {
    const opened = this.fileOpens.catch(() => {}).then(async () => {
      if (!restoring) return this.openPdfOnce(blob,name,handle,paneIndex,false);
      // A slow file from the last session must not hold up the files after it (or ones opened from
      // Explorer), but it is not dropped either: it keeps opening and its tab appears when ready.
      let timer = 0, late = false;
      const work = this.openPdfOnce(blob,name,handle,paneIndex,true);
      void work.then(s => { if (late) onLate?.(s); }, () => { if (late) onLate?.(null); });
      try { return await Promise.race([
        work,
        new Promise<null>(resolve => { timer=window.setTimeout(()=>{late=true;resolve(null);},8000); }),
      ]); } finally { clearTimeout(timer); this.lastOpenLate = late; }
    });
    this.fileOpens = opened; return opened;
  }
  private async openPdfOnce(blob: Blob, name: string, handle: FileSystemFileHandle | null, paneIndex: number, restoring: boolean, signal?: AbortSignal): Promise<Session | null> {
    if (handle) {
      for (const existing of this.sessions) {
        if (!existing.handle) continue;
        const sameFile = existing.handle === handle || await existing.handle.isSameEntry(handle).catch(() => false);
        if (sameFile) { if (!restoring) { this.hideHome(); this.activate(existing); } return existing; }
      }
    }
    const session = new Session(name);
    session.handle = handle;
    try {
      this.setStatus(`Opening ${name}…`);
      session.pages = await session.addSource(blob, name, restoring ? async () => null : retry => askPassword(name, retry), signal);
      const [source] = session.sources.values();
      if (handle && blob instanceof File) session.disk = { size: blob.size, when: blob.lastModified, print: async () => fingerprint(await session.keep(source)) };
    } catch (err) {
      await session.close();
      if (err instanceof PdfOpenError && err.kind === 'password-cancelled') return null;
      if (restoring) return null;
      await alertDialog('Could not open', `${name}\n\n${(err as Error).message}`);
      return null;
    } finally {
      this.setStatus('');
    }
    if (signal?.aborted) { await session.close(); return null; }
    await this.importBookmarks(session);
    if (signal?.aborted) { await session.close(); return null; }
    this.add(session, paneIndex, !restoring);
    if (handle) await this.collectionsChanged();
    if (handle) {
      void addRecent(name, handle, session.pages.length);
      const at = getSettings().reopenAtLastPage ? lastPage(`${name}:${session.pages.length}`) : 0;
      if (!restoring && at > 0 && at < session.pages.length) this.panes[this.paneOf.get(session) ?? 0].viewer.goTo(at);
    }
    return session;
  }

  setStatus(t: string) { this.statusMsg.textContent = t; this.statusMsg.hidden = !t; }

  newDocument(): Session {
    const s = new Session('Untitled.pdf');
    s.pages = [s.blankPage(595, 842)];
    this.add(s);
    return s;
  }

  /** The Create document window, then the new document opens in its own tab. */
  async createDocument() {
    const current = this.session?.pages[this.viewer.current];
    const r = await createDocumentDialog(current ? await this.pageDefaults(this.session!, current) : undefined);
    if (!r) return;
    const name = /\.pdf$/i.test(r.title) ? r.title : `${r.title}.pdf`;
    if (r.kind === 'blank') {
      const s = await this.openPdfBlob(makePaperPdf(r), name);
      if (s) { for (const p of s.pages) { p.paper = r.paper; p.background = r.background; } s.markDirty(); }
      return;
    }
    const s = new Session(name);
    const pages: PageRef[] = [];
    await this.withProgress('Making the PDF', async p => {
      for (let i = 0; i < r.files.length; i++) {
        if (p.cancelled()) break;
        p.set(i / r.files.length, `Picture ${i + 1} of ${r.files.length}`);
        try { pages.push(await this.imagePage(s, r.files[i], r.fit === 'image' ? null : r.fit, r.margin)); }
        catch { toast(`${r.files[i].name} could not be read.`, 'error'); }
      }
    });
    if (!pages.length) { await s.close(); return; }
    s.pages = pages;
    s.markDirty();
    this.add(s);
    toast(`Made ${pages.length} page${pages.length > 1 ? 's' : ''}.`, 'ok');
  }

  private async pageDefaults(s: Session, page: PageRef, colour: string | null = null) {
    const vp = viewportFor(page, 1);
    if (colour) return { w: vp.width, h: vp.height, paper: page.paper, background: colour };
    const rgb = page.background ? null : await samplePageColour(s, page, [0, 0, 0, 0]).catch(() => [255,255,255]);
    return { w: vp.width, h: vp.height, paper: page.paper, background: page.background ?? '#' + rgb!.map(c => c.toString(16).padStart(2, '0')).join('') };
  }

  /** New pages of any paper, from the page editor's + button or the Pages menu. */
  async insertPagesDialog(at = this.viewer.current, before = false) {
    const s = this.session;
    if (!s) return;
    const cur = s.pages[Math.max(0, Math.min(at, s.pages.length - 1))];
    const r = await insertPageDialog(await this.pageDefaults(s, cur), at + 1, before);
    if (!r) return;
    const added = await s.addSource(makePaperPdf({ title: 'Pages', ...r }), 'New pages.pdf');
    if (!this.sessions.includes(s)) return;
    for (const page of added) { page.paper = r.paper; page.background = r.background; }
    const anchor = s.pages.indexOf(cur); if (anchor < 0) return;
    const pos = r.where === 'end' ? s.pages.length : r.where === 'before' ? anchor : anchor + 1;
    const next = [...s.pages];
    next.splice(pos, 0, ...added);
    s.setPages(next, added.length > 1 ? 'Insert pages' : 'Insert page');
    const viewer = this.panes.find(p => p.session === s)?.viewer; viewer?.goTo(pos);
    toast(`Added ${added.length} page${added.length > 1 ? 's' : ''}.`, 'ok');
  }

  private async onDrop(e: DragEvent) {
    document.body.classList.remove('drag-over');
    const dt = e.dataTransfer;
    if (!dt || ![...dt.types].includes('Files')) return;
    e.preventDefault();
    const paneIndex = Number((e.target as Element)?.closest?.('.document-pane')?.getAttribute('data-pane') ?? this.activePane);
    const items = [...dt.items].filter(i => i.kind === 'file');
    // Read handles right away. The browser clears drag data once the event ends.
    const handles = items.map(i => i.getAsFileSystemHandle?.() ?? Promise.resolve(null));
    // Tabs open in A–Z order, the way Explorer sorts names ("Part 2" before "Part 10").
    const dropped = [...dt.files].map((file, i) => ({ file, handle: handles[i] }))
      .sort((a, b) => byName.compare(a.file.name, b.file.name));
    for (const { file, handle: pending } of dropped) {
      const handle = await pending?.catch(() => null);
      if (handle?.kind === 'file') {
        // Only the dropped file itself can tell the Windows app where it is; the handle's file cannot.
        void locateFile(file);
        await this.openHandle(handle as FileSystemFileHandle, undefined, paneIndex);
      } else await this.openFile(file, null, paneIndex);
    }
  }

  // ---- Pasting images ----

  private async onPaste(e: ClipboardEvent) {
    const target = e.target as HTMLElement;
    if (target.closest?.('input, textarea, select, [contenteditable=true]')) return;
    const data = e.clipboardData;
    if (!data) return;
    const spot = this.pasteSpot();
    const files = [...data.files];
    const images = files.filter(f => f.type.startsWith('image/'));
    const pdf = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (this.clip && data.getData('text/plain') === 'Meletiq copied objects') { e.preventDefault(); this.pasteClip(spot); return; }
    if (images.length) { e.preventDefault(); await this.pasteImages(images, undefined, spot); return; }
    if (pdf) { e.preventDefault(); await this.openFile(pdf); return; }
    // Some apps copy an image only inside rich text.
    const html = data.getData('text/html');
    const src = html && /<img[^>]+src=["'](data:image\/[^"']+)["']/i.exec(html)?.[1];
    if (src) {
      e.preventDefault();
      await this.pasteImages([await (await fetch(src)).blob()], undefined, spot);
      return;
    }
    if (this.clip && data.getData('text/plain') === 'Meletiq copied objects') { e.preventDefault(); this.pasteClip(spot); return; }
    const text = data.getData('text/plain');
    if (text.trim()) {
      e.preventDefault();
      if (!spot || !await pasteExcalidraw(this, text, spot)) this.pasteText(text, spot);
    }
  }

  /** Ribbon button version of paste, for people who do not use Ctrl+V. */
  async pasteFromClipboard(spot = this.pasteSpot()) {
    if (!navigator.clipboard?.read) { toast('Press Ctrl+V to paste.', 'info'); return; }
    try {
      const items = await navigator.clipboard.read();
      const blobs: Blob[] = [];
      for (const item of items) {
        const type = item.types.find(t => t.startsWith('image/'));
        if (type) blobs.push(await item.getType(type));
      }
      if (!blobs.length) {
        const item=items.find(i=>i.types.includes('text/plain'));
        const text=item ? await (await item.getType('text/plain')).text() : '';
        if (text==='Meletiq copied objects' && this.clip) this.pasteClip(spot); else if (spot && await pasteExcalidraw(this, text, spot)) return; else if (text.trim()) this.pasteText(text,spot); else toast('Copy a picture, text or object first.','info'); return;
      }
      await this.pasteImages(blobs, undefined, spot);
    } catch (err) {
      if ((err as Error).name === 'NotAllowedError') toast('Clipboard access was blocked. Press Ctrl+V instead.', 'info');
      else throw err;
    }
  }

  private pasteSpot(): PageSpot | null {
    // The page under the pointer wins, in whichever side it is; otherwise the focused side's most visible page.
    const top = this.pointer ? document.elementFromPoint(this.pointer.x,this.pointer.y) : null;
    if (top?.closest('.page')) for (const pane of this.panes) {
      if (!pane.session || pane.viewer.session !== pane.session || !pane.viewer.scroller.contains(top)) continue;
      const at = pane.viewer.pasteTarget(this.pointer);
      if (at) return { session: pane.session, ...at };
    }
    const session = this.session;
    if (!session) return null;
    const at = this.viewer.pasteTarget(null);
    return at ? { session, ...at } : null;
  }

  async pasteImages(blobs: Blob[], newDocName?: string, spot: PageSpot | null = this.pasteSpot(), corner = false) {
    // Freeze the target before decoding, permissions or clipboard reads can yield to a tab switch.
    let session = spot?.session ?? null;
    const paneIndex = this.activePane;
    // Concurrent clipboard events on an empty view share one destination, while invalid images
    // still leave the view empty. Reserve the model synchronously, before the first decode.
    let reservation: typeof this.pasteDocument = null;
    if (!session) {
      if (!this.pasteDocument) {
        const fresh = new Session(newDocName ? `${baseName(newDocName)}.pdf` : 'Pasted images.pdf');
        fresh.pages = [fresh.blankPage(595, 842)];
        this.pasteDocument = { session: fresh, users: 0, added: false, pane: paneIndex };
      }
      reservation = this.pasteDocument; reservation.users++; session = reservation.session;
    }
    const style = this.preferredStyle();
    const assets: ImageAsset[] = [];
    for (const blob of blobs) {
      try { assets.push(await assetFromBlob(await readableImage(blob), style)); }
      catch (err) { toast(`That image could not be read. ${(err as Error).message ?? ''}`, 'error'); }
    }
    if (reservation) {
      reservation.users--;
      if (!reservation.users && this.pasteDocument === reservation) this.pasteDocument = null;
    }
    if (!assets.length) { if (reservation && !reservation.users && !reservation.added) await session.close(); return; }
    if (reservation) {
      if (!reservation.added) { reservation.added = true; this.add(session, reservation.pane); }
      else if (!this.sessions.includes(session)) return;
      const page = session.pages[0];
      spot = { session, page, point: toPdf(viewportFor(page, 1), 36, 36) };
    }
    if (!spot || !this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
    let last: { page: PageRef; annot: Annot } | null = null;
    for (const [i, asset] of assets.entries()) {
      const vp = viewportFor(spot.page, 1), [x, y] = toScreen(vp, ...spot.point);
      const view = this.panes[this.paneOf.get(session) ?? 0].viewer;
      const size = fitSize(asset, Math.max(1, Math.min(vp.width-24,view.scroller.clientWidth/view.scale-24)), Math.max(1,Math.min(vp.height-24,view.scroller.clientHeight/view.scale-24)));
      // Pasted pictures centre on the spot; Insert image puts its corner at the clicked point, as before.
      const ox = corner ? 0 : size.w/2, oy = corner ? 0 : size.h/2;
      const place = { page: spot.page, x: Math.max(0, Math.min(x - ox + i * 14, vp.width - size.w)), y: Math.max(0, Math.min(y - oy + i * 14, vp.height - size.h)), ...size };
      const annot = makeImageAnnot(place.page, asset, place.x, place.y, place.w, place.h, this.authorName());
      session.addAnnots(place.page, [annot], 'Paste image');
      last = { page: place.page, annot };
    }
    if (!last) return;
    const { page, annot } = last;
    if (this.session === session) {
      this.tools.useReadingTool();
      if (!this.viewer.views.has(page.id)) this.viewer.goTo(session.pages.indexOf(page));
      // Wait a frame so the page exists on screen before selecting.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (this.session === session && session.pages.includes(page)) { this.viewer.select(page.id, annot.id); this.onSelection(); } }));
    }
    const auto = pasteMode();
    ensureAnalysis(annot.image!).then(async () => {
      if (!this.sessions.includes(session!) || !session!.pages.includes(page)) return;
      if (auto === 'off') { if (this.session === session) { this.imageBar.hintAfterPaste(annot); this.imageBar.sync(); } return; }
      await this.autoConvert(session!, page, annot, auto);
    }).catch(err => console.warn('Image check', err));
  }

  /** The user chose to have every pasted image converted straight away. */
  private async autoConvert(session: Session, page: PageRef, annot: Annot, mode: 'match' | 'light' | 'dark') {
    await applyTheme(session, page, annot, { mode, style: this.preferredStyle(), keepPhotos: true });
    this.imageBar.sync();
  }

  preferredStyle(): string {
    try {
      const s = localStorage.getItem('pdfy.imageStyle');
      if (s && THEME_STYLES.some(x => x.id === s)) return s;
    } catch { /* Storage may be off. */ }
    return 'gemini';
  }

  private pasteText(text: string, spot = this.pasteSpot()) {
    if (!spot || !this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
    const { session, page } = spot;
    const vp = viewportFor(page, 1);
    const w = Math.min(360, vp.width - 72);
    const lines = Math.ceil(text.length / 55) + (text.match(/\n/g)?.length ?? 0);
    const a = makeImageAnnot(page, { blob: new Blob(), original: new Blob(), width: 1, height: 1, theme: 'original', style: 'neutral', keepPhotos: true }, Math.max(0,Math.min(toScreen(vp,...spot.point)[0]-w/2,vp.width-w)), Math.max(0,Math.min(toScreen(vp,...spot.point)[1]-Math.min(vp.height/2,lines*17+12)/2,vp.height-Math.min(vp.height/2,lines*17+12))), w, Math.min(vp.height / 2, lines * 17 + 12));
    const annot: Annot = { ...a, kind: 'text', image: undefined, text, contents: text, fontSize: 12, color: '#111111', textColor: '#111111', author: this.authorName() };
    session.addAnnots(page, [annot], 'Paste text');
    this.tools.useReadingTool();
    this.viewer.select(page.id, annot.id);
    this.onSelection();
  }

  private pasteClip(spot = this.pasteSpot()) {
    if (!spot || !this.clip || !this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
    const { session, page } = spot;
    const vp = viewportFor(page,1), point = toScreen(vp,...spot.point);
    const source = this.clip!.annots, box = source.map(a => annotBounds(a));
    const bounds: Annot['rect'] = [Math.min(...box.map(b=>b[0])),Math.min(...box.map(b=>b[1])),Math.max(...box.map(b=>b[2])),Math.max(...box.map(b=>b[3]))];
    const width = bounds[2]-bounds[0], height = bounds[3]-bounds[1], k = Math.min(1,(vp.width-16)/Math.max(1,width),(vp.height-16)/Math.max(1,height));
    const target = placeBox(page,Math.max(0,Math.min(point[0]-width*k/2,vp.width-width*k)),Math.max(0,Math.min(point[1]-height*k/2,vp.height-height*k)),Math.max(0,Math.min(point[0]-width*k/2,vp.width-width*k))+width*k,Math.max(0,Math.min(point[1]-height*k/2,vp.height-height*k))+height*k).rect;
    // Groups and arrows among the copies hold on to each other, not to the originals.
    const copies = cloneAnnots(source, 'objects').map(a => scaleObject(a, bounds, target));
    session.addAnnots(page, copies, copies.length > 1 ? 'Paste objects' : 'Paste');
    this.viewer.choose(page.id, copies.map(c => c.id));
    this.clip = { annots: copies, pageId: page.id };
    this.onSelection();
  }

  async insertImage(spot?: PageSpot) {
    const files = await pickFiles('image/*', true);
    if (files.length) await this.pasteImages(files, undefined, spot ?? this.pasteSpot(), !!spot);
  }

  private insertNote(spot: PageSpot) {
    if (!this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
    const style = this.tools.style('note');
    const a: Annot = { ...style, id: uid(), kind: 'note', rect: noteRect(...spot.point), fill: style.color, author: this.authorName(), created: Date.now() };
    spot.session.addAnnots(spot.page, [a], 'Add note');
    if (this.session === spot.session) {
      this.tools.useReadingTool(); this.viewer.select(spot.page.id, a.id); this.onSelection();
      const v = this.viewer.views.get(spot.page.id);
      if (v) this.tools.openCommentEditor(v, a);
    }
  }

  // ---- Right-click menus ----

  private onPageMenu(e: MouseEvent) {
    const session = this.session;
    if (!session) return;
    const target = e.target as Element;
    const pageEl = target.closest('.page') as HTMLElement | null;
    const page = pageEl ? session.pageById(pageEl.dataset.pageId!) : null;
    if (!page || target.closest('input, textarea, select, .markdown-editor')) return;
    const selected = window.getSelection()?.toString();
    e.preventDefault();
    const v = this.viewer.views.get(page.id);
    // The same object a click would choose, where several overlap.
    const node = v ? this.tools.annotNodeAt(e, v) : null;
    const annot = page.annots.find(a => a.id === (target.closest<HTMLElement>('[data-media]')?.dataset.media ?? node?.getAttribute('data-id'))) ?? null;
    const items: (MenuItem | null)[] = [];
    this.selBar.hidden = true;
    const r = pageEl!.getBoundingClientRect();
    const spot: PageSpot = { session, page, point: v ? toPdf(v.vp, e.clientX - r.left, e.clientY - r.top) : [0, 0] };
    const read: MenuItem = { label: 'Read aloud from here', icon: 'speak', run: safe(() => this.readAloud(spot), 'Reading aloud') };
    const forText: (MenuItem | null)[] = !selected ? [] : [
      { label: 'Copy text', icon: 'copy', key: 'Ctrl+C', run: () => navigator.clipboard?.writeText(selected) },
      { label: 'Look up', icon: 'book', key: keyLabel('lookup'), run: () => this.study.lookupSelection() },
      null,
      { label: 'Highlight', icon: 'highlight', run: () => this.tools.markSelection('highlight') },
      { label: 'Underline', icon: 'underline', run: () => this.tools.markSelection('underline') },
      { label: 'Strikeout', icon: 'strike', run: () => this.tools.markSelection('strikeout') },
      null,
    ];
    // On the selected text the menu is only about that text, also where it is marked already. An object lying over it keeps its own menu.
    if (selected && (!annot || TEXT_MARKS.has(annot.kind) || node?.contains(window.getSelection()!.anchorNode)) && onSelectedText(pageEl!, e.clientX, e.clientY)) {
      showMenu(e.clientX, e.clientY, [...forText, read]);
      return;
    }
    if (annot) {
      this.tools.useReadingTool();
      // On one of several chosen objects, the menu is about all of them. A grouped one brings its group.
      this.tools.pick(page, annot);
      const chosen = this.viewer.selectedAnnots()?.annots ?? [annot];
      if (annot.kind === 'image' && annot.image && !annot.media) items.push(this.copyImageItem(findPicture(session, page, spot.point, annot)), null);
      if ((annot.kind === 'text' || annot.kind === 'callout') && v) items.push({ label: annot.markdown ? 'Edit Markdown' : 'Edit text', icon: 'text', run: () => this.tools.openEditor(v, annot, false) });
      if (annot.kind === 'math' && v) items.push({ label: 'Edit equation', icon: 'sigma', run: safe(() => this.study.editEquation(v, annot), 'Editing the equation') });
      const film = annot.attachment && !annot.attachment.voice && (annot.attachment.video || /\.(mp4|m4v|mov|webm)$/i.test(annot.attachment.name));
      if (annot.media || film) {
        items.push({ label: annot.media?.kind === 'lesson' ? 'Edit lesson…' : annot.media ? 'Video options…' : 'Show on the page…', icon: annot.media?.kind === 'lesson' ? 'lesson' : 'inlineVideo', run: safe(() => editMedia(this, session, page, annot), 'Changing it') });
        items.push({ label: 'Save a copy…', icon: 'save', run: safe(async () => { const blob = await pinnedBlob(session, page, annot); if (blob) downloadBlob(blob, annot.attachment!.name); }, 'Saving a copy') });
      }
      if (annot.kind !== 'image' && !annot.media && v) items.push({ label: annot.contents ? 'Edit comment' : 'Add comment', icon: 'comments', run: () => this.tools.openCommentEditor(v, annot) });
      items.push(
        { label: 'Duplicate', icon: 'copy', key: 'Ctrl+D', run: () => { this.clip = { annots: [...chosen], pageId: page.id }; this.pasteClip(); } },
        null,
        ...this.stackItems(),
        null,
        ...this.togetherItems(chosen),
        { label: chosen.length > 1 ? 'Flatten selected into the page' : 'Flatten into the page', icon: 'flatten', disabled: !chosen.some(canFlatten),
          run: () => this.flattenObjects([{ page, annots: chosen }]) },
        null,
        { label: 'Delete', icon: 'trash', key: 'Del', danger: true, run: () => this.deleteSelection() },
      );
    } else {
      const at = session.pages.indexOf(page);
      const colour = pageColourAt(v!, e.clientX, e.clientY, this.viewer.scale);
      if (page.source || page.annots.some(a => a.kind === 'image')) items.push(this.copyImageItem(findPicture(session, page, spot.point)), null);
      items.push(
        ...forText,
        read,
        null,
        { label: 'Insert figure…', icon: 'figures', key: keyLabel('figures'), run: safe(() => showFigures(this, spot), 'Inserting a figure') },
        { label: 'Insert image…', icon: 'stamper', run: safe(() => this.insertImage(spot), 'Inserting the image') },
        { label: 'Insert note', icon: 'note', run: () => this.insertNote(spot) },
        { label: 'Insert voice note…', icon: 'mic', run: safe(() => this.voiceNoteCmd(spot), 'Recording the voice note') },
        { label: 'Insert video note…', icon: 'video', run: safe(() => this.videoNoteCmd(spot), 'Recording the video note') },
        { label: 'When this page opens…', icon: 'pageOpen', run: safe(() => this.pageOpenCmd(session.pages.indexOf(page)), 'Page action') },
        null,
        { label: 'Paste', icon: 'paste', key: 'Ctrl+V', run: () => this.pasteFromClipboard(spot) },
        null,
        { label: 'Insert page after (same size)', icon: 'plus', run: () => this.insertBlank(at, false, colour) },
        { label: 'Insert page before (same size)', icon: 'plus', run: () => this.insertBlank(at, true) },
        { label: 'Rescale page…', icon: 'rescale', run: safe(() => showRescale(this, at), 'Rescaling the page') },
        { label: 'Rotate page right', icon: 'rotR', run: () => session.rotatePages([page.id], 90) },
        { label: 'Rotate page left', icon: 'rotL', run: () => session.rotatePages([page.id], -90) },
        { label: 'Bookmark this page', icon: 'bookmark', run: () => { session.bookmarks.push({ id: uid(), pageId: page.id, title: `Page ${at + 1}` }); session.markDirty(); toast('Bookmarked.', 'ok'); } },
        null,
        { label: 'Delete page', icon: 'trash', danger: true, disabled: session.pages.length < 2, run: () => session.setPages(session.pages.filter(p => p !== page), 'Delete page') },
      );
    }
    showMenu(e.clientX, e.clientY, items);
  }

  /** Copies a picture for use in any program. Looking for one starts as the menu opens, and the item is grey until it is found. */
  private copyImageItem(found: Promise<FoundPicture | null>): MenuItem {
    return {
      label: 'Copy image', icon: 'image', ready: found.then(picture => !!picture),
      run: safe(async () => { await copyPicture(found); toast('Image copied.', 'ok'); }, 'Copying the image'),
    };
  }

  private thumbMenu(e: MouseEvent, page: PageRef) {
    e.preventDefault();
    const thumbs = this.panels.thumbs;
    if (!thumbs.selected.has(page.id)) { thumbs.selected.clear(); thumbs.selected.add(page.id); thumbs.schedule(); }
    const n = thumbs.selected.size;
    const word = n > 1 ? `${n} pages` : 'page';
    showMenu(e.clientX, e.clientY, [
      { label: `Rotate ${word} right`, icon: 'rotR', run: () => this.rotatePages(90) },
      { label: `Rotate ${word} left`, icon: 'rotL', run: () => this.rotatePages(-90) },
      { label: `Duplicate ${word}`, icon: 'copy', run: () => this.duplicatePages() },
      { label: `Extract ${word} to a file`, icon: 'extract', run: safe(() => this.extractPages(), 'Extracting') },
      null,
      { label: 'Insert page after (same size)', icon: 'plus', run: () => this.insertBlank(this.session!.pages.indexOf(page)) },
      { label: 'Insert page before (same size)', icon: 'plus', run: () => this.insertBlank(this.session!.pages.indexOf(page), true) },
      { label: 'Insert from file after', icon: 'insertFile', run: safe(() => this.insertFromFile(), 'Inserting') },
      null,
      { label: `Delete ${word}`, icon: 'trash', danger: true, run: safe(() => this.deletePages(), 'Deleting') },
    ]);
  }

  async showHelp() {
    await shortcutsDialog();
    this.syncRibbon();
  }

  // ---- Keyboard ----

  private onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    // Only boxes that take typed letters block the one-letter shortcuts. A Thickness number box,
    // a drop-down or a tick box still lets I pick the pen.
    const field = target.closest?.('input, textarea, select, [contenteditable=true]');
    const typing = !!field && field.matches('textarea, [contenteditable=true], input:not([type=number]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=button])');
    const ctrl = e.ctrlKey || e.metaKey;
    if (document.querySelector('.overlay-bg')) return;

    // Ctrl+1 to 9 jumps to that document, as in Xodo.
    if (ctrl && !e.shiftKey && !e.altKey && /^(Digit|Numpad)[1-9]$/.test(e.code)) {
      const s = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === this.activePane)[+e.code.slice(-1) - 1];
      if (s) { e.preventDefault(); this.activate(s); }
      return;
    }
    const sc = match(e);
    const printable = !ctrl && !e.altKey && !/^F\d{1,2}$/.test(e.code) && !['Escape', 'Tab'].includes(e.key);
    // A Thickness box or a drop-down lets the one-letter tool keys through (I for the pen), but not
    // editing keys such as Ctrl+Z or Ctrl+X, which must not act on the document from inside a box.
    const allowed = !field || (!typing && (!ctrl || sc?.global)) || (typing && sc?.global && !printable);
    if (sc && allowed) {
      e.preventDefault();
      safe(() => this.runShortcut(sc.id), sc.label)();
      return;
    }
    // Delete, the arrows and Space belong to whatever box has the keyboard.
    if (field) return;
    if (ctrl && e.code === 'KeyA' && this.session) {
      // Select the words on the current page, not the whole window.
      e.preventDefault();
      const host = this.viewer.views.get(this.session.pages[this.viewer.current]?.id)?.textHost;
      if (host) window.getSelection()?.selectAllChildren(host);
      return;
    }
    if (e.key === ' ' && this.session && !target.closest?.('button, a[href], [role=button], .side, .page-editor, .start')) {
      e.preventDefault();
      if (e.repeat) return;
      const back = this.tools.tool, viewer = this.viewer, upward = e.shiftKey, pressedAt = performance.now();
      let pressed = false;
      this.tools.setTool('hand');
      this.tools.holdPan(true);
      const press = () => { pressed = true; };
      viewer.scroller.addEventListener('pointerdown', press, true);
      // Space released, or the window left while it was held: the tool from before comes back.
      // A quick tap with no drag scrolls one screen, as in other readers; Shift+Space goes back up.
      const up = (u: Event) => {
        if (u instanceof KeyboardEvent && u.key !== ' ') return;
        document.removeEventListener('keyup', up, true);
        window.removeEventListener('blur', up);
        viewer.scroller.removeEventListener('pointerdown', press, true);
        this.tools.holdPan(false);
        if (this.tools.tool === 'hand') this.tools.setTool(back);
        if (u instanceof KeyboardEvent && !pressed && performance.now() - pressedAt < 400) this.scrollScreen(viewer, upward || u.shiftKey ? -1 : 1);
      };
      document.addEventListener('keyup', up, true);
      window.addEventListener('blur', up);
      return;
    }
    if (ctrl && e.code === 'KeyC') {
      const chosen = this.viewer.selectedAnnots();
      if (chosen && !window.getSelection()?.toString()) { this.clip = { annots: [...chosen.annots], pageId: chosen.page.id }; void navigator.clipboard.writeText('Meletiq copied objects').catch(() => {}); e.preventDefault(); }
      return;
    }
    // Also with Ctrl still held, which is how one shape after another is drawn.
    if (e.key === 'Enter' && this.tools.finishClickShape()) { e.preventDefault(); return; }
    if (ctrl) return;
    if (e.key === 'Escape' && this.pageEditor.isOpen) { this.pageEditor.close(); return; }
    if (e.key === 'Escape') {
      this.tools.cancel();
      if (this.speech.on) this.stopReading();
      else if (this.tools.tool !== REST_TOOL) this.tools.setTool(REST_TOOL);
      else if (this.viewer.selection) { this.viewer.select(null); this.onSelection(); }
      else if (this.mode !== 'view') this.setMode('view');
      return;
    }
    // Left and right step through search results while the search panel is open, as in Xodo.
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && this.panels.active === 'search' && !this.viewer.selection) {
      e.preventDefault();
      this.panels.search.step(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    // With an object chosen, Tab moves to the next one and Enter opens it for editing.
    if (e.key === 'Tab' && !e.altKey && this.viewer.selection && this.viewer.scroller.contains(target) || (e.key === 'Tab' && this.viewer.selection && target === document.body)) {
      e.preventDefault();
      this.selectNextObject(e.shiftKey ? -1 : 1);
      return;
    }
    // Enter on a focused button or menu item belongs to that button, so only the page or nothing in particular counts.
    const onPage = this.viewer.scroller.contains(target) || target === document.body;
    if (e.key === 'Enter' && !e.altKey && onPage && this.viewer.selection && !this.viewer.extra.size) {
      const chosen = this.viewer.selectedAnnot(), v = chosen && this.viewer.views.get(chosen.page.id);
      if (chosen && v) {
        e.preventDefault();
        const a = chosen.annot;
        if (a.kind === 'text' || a.kind === 'callout') this.tools.openEditor(v, a, false);
        else if (a.kind === 'math') void this.study.editEquation(v, a);
        else if (a.kind === 'attachment') this.openAttachment(a);
        else if (a.kind !== 'image') this.tools.openCommentEditor(v, a);
        return;
      }
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.viewer.selection) { e.preventDefault(); this.deleteSelection(); }
      return;
    }
    if (this.viewer.selectedAnnot() && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1);
      this.tools.nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
      return;
    }
    if (!this.session || this.pageEditor.isOpen) return;
    if (this.navigateByKey(e, target)) e.preventDefault();
  }

  /**
   * Moving around with the keyboard, wherever the keyboard is, unless a list, menu or box is using
   * the keys itself. Up and Down scroll; Page Up and Page Down move a screen; Left and Right turn the
   * page whenever the page is not wider than the window; Alt+Left and Alt+Right go back and forward
   * through the pages read. In One page view the arrows carry on to the next page at the end of a page.
   */
  private navigateByKey(e: KeyboardEvent, target: HTMLElement): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    const v = this.viewer, sc = v.scroller;
    const inViewer = sc.contains(target);
    // Keys typed in panels, Home, menus and tab bars belong to them.
    if (!inViewer && target !== document.body && !target.closest('.toolbar, .titlebar, .page-pill, .zoom-pill, .style-bar, .tab-home, .tab-add, .tab-split')) return false;
    const pages = this.session?.pages.length ?? 0;
    const step = v.layout === 'facing' ? 2 : 1;
    const wide = sc.scrollWidth > sc.clientWidth + 1;
    const atBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - v.bottomInset - 2;
    const atTop = sc.scrollTop <= 1;
    switch (e.key) {
      case 'ArrowLeft': case 'ArrowRight': {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        if (e.altKey) { if (dir < 0) v.back(); else v.forward(); return true; }
        if (e.shiftKey) return false;
        if (wide && v.layout === 'continuous') { if (inViewer) return false; sc.scrollBy({ left: dir * 60 }); return true; }
        v.goTo(Math.max(0, Math.min(pages - 1, v.current + dir * step)));
        return true;
      }
      case 'ArrowUp': case 'ArrowDown': {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (e.altKey || e.shiftKey) return false;
        // One page at a time: past the end of this page, the next one comes.
        if (v.layout !== 'continuous' && (dir > 0 ? atBottom : atTop)) {
          const next = v.current + dir * step;
          if (next < 0 || next >= pages) return true;
          v.goTo(next);
          if (dir < 0) requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });
          return true;
        }
        if (inViewer) return false;
        sc.scrollBy({ top: dir * 48 });
        return true;
      }
      case 'PageDown': case 'PageUp': {
        const dir = e.key === 'PageDown' ? 1 : -1;
        if (v.layout !== 'continuous') { v.goTo(Math.max(0, Math.min(pages - 1, v.current + dir * step))); return true; }
        if (inViewer) return false;
        this.scrollScreen(v, dir);
        return true;
      }
    }
    return false;
  }

  /** One screen down or up, keeping a strip of the last screen in view for context. */
  private scrollScreen(v: Viewer, dir: number) {
    const sc = v.scroller;
    if (v.layout !== 'single') { v.glidePage(dir > 0 ? 1 : -1); return; }
    // One page at a time: scroll within it, then turn to the next.
    const atEnd = dir > 0 ? sc.scrollTop + sc.clientHeight >= sc.scrollHeight - v.bottomInset - 2 : sc.scrollTop <= 1;
    if (atEnd) { v.goTo(Math.max(0, Math.min((this.session?.pages.length ?? 1) - 1, v.current + dir))); return; }
    sc.scrollBy({ top: dir * Math.max(40, sc.clientHeight - 48), behavior: 'smooth' });
  }

  /** Chooses the next or previous object, in reading order across pages, and brings it into view. */
  private selectNextObject(dir: number) {
    const s = this.session, cur = this.viewer.selectedAnnot();
    if (!s || !cur) return;
    const order: { page: PageRef; a: Annot }[] = [];
    for (const page of s.pages) {
      const vp = viewportFor(page, 1);
      const items = page.annots.filter(canPick).map(a => {
        const b = annotBounds(a), p0 = toScreen(vp, b[0], b[1]), p1 = toScreen(vp, b[2], b[3]);
        return { a, y: Math.min(p0[1], p1[1]), x: Math.min(p0[0], p1[0]) };
      }).sort((m, n) => Math.abs(m.y - n.y) > 4 ? m.y - n.y : m.x - n.x);
      for (const it of items) order.push({ page, a: it.a });
    }
    const at = order.findIndex(o => o.a.id === cur.annot.id);
    const next = order[(at + dir + order.length) % order.length];
    if (!next) return;
    this.viewer.select(next.page.id, next.a.id);
    this.onSelection();
    const index = s.pages.indexOf(next.page), view = this.viewer.views.get(next.page.id);
    if (!view) { this.viewer.goTo(index); return; }
    const b = annotBounds(next.a), p0 = toScreen(view.vp, b[0], b[1]), p1 = toScreen(view.vp, b[2], b[3]);
    const pageRect = view.el.getBoundingClientRect(), host = this.viewer.scroller.getBoundingClientRect();
    const top = pageRect.top + Math.min(p0[1], p1[1]), bottom = pageRect.top + Math.max(p0[1], p1[1]);
    if (top < host.top + 20 || bottom > host.bottom - 60) this.viewer.scroller.scrollBy({ top: top - host.top - host.height / 3 });
  }

  /** What each shortcut does. The keys themselves live in the shortcuts list. */
  runShortcut(id: string) {
    const s = this.session;
    const toolIn = (mode: 'edit', t: Tool) => {
      if (!s) return;
      this.pageEditor.close();
      if (this.mode !== mode) this.setMode(mode);
      this.tools.setTool(this.tools.tool === t ? REST_TOOL : t);
    };
    switch (id) {
      case 'next-tab': case 'prev-tab':
        {
          // Like Alt+Tab: one press goes to the last tab used; more presses while Ctrl is held go further back.
          if (!this.tabCycle) {
            const tabs = this.sessions.filter(s => (this.paneOf.get(s) ?? 0) === this.activePane);
            const list = [...this.recentTabs.filter(s => tabs.includes(s)), ...tabs.filter(s => !this.recentTabs.includes(s))];
            if (this.session && list.includes(this.session)) list.splice(list.indexOf(this.session), 1), list.unshift(this.session);
            if (list.length < 2) return;
            this.tabCycle = { list, i: 0 };
          }
          const c = this.tabCycle, n = c.list.length;
          c.i = (c.i + (id === 'prev-tab' ? -1 : 1) + n) % n;
          const target = c.list[c.i];
          if (this.sessions.includes(target)) this.activate(target, true);
        }
        return;
      case 'first-page': if (s) this.viewer.goTo(0); return;
      case 'last-page': if (s) this.viewer.goTo(s.pages.length - 1); return;
      case 'go-to-page': if (s) {
        this.pageEditor.close();
        // With the controls set to Hidden, Ctrl+G shows them and Ctrl+G again hides them (until the app closes).
        if (getSettings().pageControls === 'hidden') {
          this.peekControls = !this.peekControls; this.refresh(false);
          if (!this.peekControls) {
            if (this.pageControls.contains(document.activeElement) || this.zoomControls.contains(document.activeElement)) this.viewer.scroller.focus({ preventScroll: true });
            return;
          }
        }
        this.pageInput.focus(); this.pageInput.select();
      } return;
      case 'view-back': if (s) this.viewer.back(); return;
      case 'view-forward': if (s) this.viewer.forward(); return;
      case 'zoom-in': this.zoomBy(1.18); return;
      case 'zoom-out': this.zoomBy(0.85); return;
      case 'fit-page': if (s) this.viewer.setFit('page'); return;
      case 'tab-left': this.stepTab(-1); return;
      case 'tab-right': this.stepTab(1); return;
      case 'close-tab': if (s) void this.closeSession(s).catch(err => reportError('Closing', err)); return;
      case 'pan': if (s) this.tools.setTool('hand'); return;
      case 'sticky': toolIn('edit', 'note'); return;
      case 'highlight': toolIn('edit', 'highlight'); return;
      case 'underline': toolIn('edit', 'underline'); return;
      case 'strikeout': toolIn('edit', 'strikeout'); return;
      case 'squiggly': toolIn('edit', 'squiggly'); return;
      case 'ink': toolIn('edit', 'pen'); return;
      case 'temporary-ink': toolIn('edit', 'temporary-ink'); return;
      case 'eraser': toolIn('edit', 'eraser'); return;
      case 'marker': toolIn('edit', 'marker'); return;
      case 'textbox': toolIn('edit', 'text'); return;
      case 'square': toolIn('edit', 'rect'); return;
      case 'oval': toolIn('edit', 'ellipse'); return;
      case 'line': toolIn('edit', 'line'); return;
      case 'arrow': toolIn('edit', 'arrow'); return;
      case 'multiselect': toolIn('edit', 'multiselect'); return;
      case 'lasso': toolIn('edit', 'lasso'); return;
      case 'stamper': if (s) { if (this.mode !== 'edit') this.setMode('edit'); void this.insertImage().catch(err => reportError('Stamper', err)); } return;
      case 'figures': if (s) { this.showPage(); void showFigures(this).catch(err => reportError('Figures', err)); } return;
      case 'signature': if (s) { if (this.mode !== 'edit') this.setMode('edit'); void this.chooseSignature().catch(err => reportError('Signature', err)); } return;
      case 'cut': {
        const chosen = this.viewer.selectedAnnots();
        if (chosen && s) { this.clip = { annots: [...chosen.annots], pageId: chosen.page.id }; void navigator.clipboard.writeText('Meletiq copied objects').catch(()=>{}); this.deleteSelection(); }
        return;
      }
      case 'undo': s?.undo(); return;
      case 'redo': s?.redo(); return;
      case 'duplicate': {
        const chosen = this.viewer.selectedAnnots();
        if (chosen && s) { this.clip = { annots: [...chosen.annots], pageId: chosen.page.id }; this.pasteClip(); }
        return;
      }
      case 'group': this.tools.group(); return;
      case 'ungroup': this.tools.ungroup(); return;
      case 'stack-front': this.stackSelection('front'); return;
      case 'stack-forward': this.stackSelection('forward'); return;
      case 'stack-backward': this.stackSelection('backward'); return;
      case 'stack-back': this.stackSelection('back'); return;
      case 'lookup': this.study.lookupSelection(); return;
      case 'lookup-toggle': this.study.toggleLookup(); return;
      case 'markdown': toolIn('edit', 'markdown'); return;
      case 'read-picture': toolIn('edit', 'read-picture'); return;
      case 'bookmark': if (s) this.toggleBookmark(); return;
      case 'bookmarks': this.panels.toggle('bookmarks'); return;
      case 'reopen-closed': void this.reopenClosed().catch(err => reportError('Reopening', err)); return;
      case 'equation': if (s) void this.study.insertEquation().catch(err => reportError('The equation', err)); return;
      case 'open': void this.openDialog().catch(err => reportError('Opening', err)); return;
      case 'new': void this.createDocument().catch(err => reportError('Creating the document', err)); return;
      case 'save': case 'save-as': if (s) void this.save(id === 'save-as').catch(err => reportError('Saving', err)); return;
      case 'fullscreen': void this.fullscreen(); return;
      case 'present': if (s) void present(this).catch(err => reportError('Presenting', err)); return;
      case 'find': if (s) this.panels.show('search'); return;
      case 'next-result': this.panels.search.step(1); return;
      case 'prev-result': this.panels.search.step(-1); return;
      case 'print': if (s) void this.print().catch(err => reportError('Printing', err)); return;
      case 'speech': if (s) void this.readAloud(); return;
      case 'edit-mode': if (s) this.setMode(this.mode === 'edit' ? 'view' : 'edit'); return;
      case 'actions': this.row.buttonFor(this.cmd.actions)?.click(); return;
      case 'help': void this.showHelp(); return;
    }
  }

  deleteSelection() {
    const chosen = this.viewer.selectedAnnots();
    if (!chosen || !this.session) return;
    // Locked objects can be chosen in the Layers panel, but stay until they are unlocked.
    const gone = chosen.annots.filter(a => !a.locked);
    if (gone.length < chosen.annots.length) toast('Locked objects are not deleted. Unlock them first.', 'info');
    if (!gone.length) return;
    this.viewer.select(null);
    if (gone.length > 1) this.session.removeMany(chosen.page, gone);
    else this.session.removeAnnot(chosen.page, gone[0]);
    this.onSelection();
  }

  // ---- Bookmarks ----

  isBookmarked(index = this.viewer.current): boolean {
    const s = this.session;
    const page = s?.pages[index];
    return !!page && !!s?.bookmarks.some(b => b.pageId === page.id);
  }

  /**
   * Bookmarks PDFy saved earlier are in the file's contents list, drawn in rgb(1, 2, 3). They come
   * back as bookmarks, so the ribbons and the list survive saving and reopening.
   */
  async importBookmarks(session: Session) {
    const src = [...session.sources.values()][0];
    if (!src) return;
    type Entry = { title: string; dest: unknown; color?: ArrayLike<number> };
    let items: Entry[] | null = null;
    try { items = (await src.pdf.getOutline()) as unknown as Entry[] | null; } catch { return; }
    const marks: { id: string; pageId: string; title: string }[] = [];
    for (const it of items ?? []) {
      const c = it.color;
      if (!c || c[0] !== 1 || c[1] !== 2 || c[2] !== 3 || !it.dest) continue;
      try {
        const d = typeof it.dest === 'string' ? await src.pdf.getDestination(it.dest) : it.dest;
        if (!Array.isArray(d)) continue;
        const index = typeof d[0] === 'number' ? d[0] : await src.pdf.getPageIndex(d[0]);
        const page = session.pages.find(p => p.source === src.id && p.index === index);
        if (page && !marks.some(m => m.pageId === page.id)) marks.push({ id: uid(), pageId: page.id, title: it.title || `Page ${session.pages.indexOf(page) + 1}` });
      } catch { /* A broken entry is skipped. */ }
    }
    session.bookmarks = marks;
  }

  /** Adds a bookmark for the page on screen, or takes it away if there is one. */
  toggleBookmark() {
    const s = this.session;
    const page = s?.pages[this.viewer.current];
    if (!s || !page) return;
    const had = s.bookmarks.find(b => b.pageId === page.id);
    if (had) {
      s.bookmarks = s.bookmarks.filter(b => b !== had);
      toast(`Bookmark on page ${this.viewer.current + 1} removed.`, 'info');
    } else {
      s.bookmarks.push({ id: uid(), pageId: page.id, title: `Page ${this.viewer.current + 1}` });
      toast(`Page ${this.viewer.current + 1} bookmarked. Ctrl+Shift+B lists your bookmarks.`, 'ok');
    }
    s.markDirty();
    this.panels.change('bookmarks');
    this.syncBookmarks();
  }

  /** The ribbon on bookmarked pages and the button beside the page number. */
  syncBookmarks() {
    const s = this.session;
    const marked = new Set(s?.bookmarks.map(b => b.pageId) ?? []);
    for (const v of this.viewer.views.values()) v.el.classList.toggle('bookmarked', marked.has(v.page.id));
    const on = this.isBookmarked();
    this.bookmarkBtn.classList.toggle('active', on);
    this.bookmarkBtn.setAttribute('aria-pressed', String(on));
    this.bookmarkBtn.title = on ? `Remove the bookmark (${keyLabel('bookmark')})` : `Bookmark this page (${keyLabel('bookmark')})`;
    this.row.sync();
  }

  zoomBy(k: number) {
    if (!this.session) return;
    const host = this.viewer.scroller.getBoundingClientRect();
    this.viewer.previewZoom(this.viewer.zoomScale * k, host.left + host.width / 2, host.top + host.height / 2, 'glide');
  }

  setReading(mode: 'normal' | 'night' | 'sepia') {
    this.reading = mode;
    this.viewer.setReading(mode);
    this.syncRibbon();
  }

  async fullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }

  // ---- Saving ----

  /** Asks where to save first, because the browser only allows that right after a click. */
  private async destination(name: string, types = PDF_TYPES): Promise<FileSystemFileHandle | null | 'download'> {
    if (!window.showSaveFilePicker) return 'download';
    try {
      return await window.showSaveFilePicker({ suggestedName: name, types });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return null;
      if ((err as Error).name === 'SecurityError') return 'download';
      throw err;
    }
  }

  private async writeTo(dest: FileSystemFileHandle | 'download', blob: Blob, name: string) {
    if (dest === 'download') { downloadBlob(blob, name); return; }
    // Written to a side file and swapped in on close, so a failure leaves the old file intact.
    const w = await dest.createWritable();
    try { await w.write(blob); await w.close(); }
    catch (err) { await w.abort().catch(() => {}); throw err; }
  }

  async save(saveAs = false): Promise<boolean> {
    const session = this.session;
    if (!session) return false;
    return this.saveSession(session, saveAs);
  }

  saveSession(session: Session, saveAs = false): Promise<boolean> {
    const current = this.saves.get(session);
    if (current) { current.again = true; current.saveAs ||= saveAs; return current.promise; }
    const job = { promise: Promise.resolve(false), again: false, saveAs: false };
    this.saves.set(session, job);
    this.setStatus(this.saves.size > 1 ? `Saving ${this.saves.size} documents…` : `Saving ${session.name}…`);
    job.promise = (async () => {
      let result: boolean;
      do {
        job.again = false;
        result = await this.saveOnce(session, saveAs).catch(err => { reportError('Saving', err); return false; });
        saveAs = job.saveAs;
        job.saveAs = false;
      } while (result && job.again && this.sessions.includes(session));
      return result;
    })().finally(() => {
      this.saves.delete(session);
      this.setStatus(this.saves.size ? `Saving ${this.saves.size} document${this.saves.size > 1 ? 's' : ''}…` : '');
    });
    return job.promise;
  }

  private async saveOnce(session: Session, saveAs: boolean): Promise<boolean> {
    await this.settleSession(session);
    await this.styleChanges;
    // A form answer still being typed counts: leaving the box hands it to the document.
    const typingIn = document.activeElement as HTMLElement | null;
    if (this.session === session && typingIn?.matches?.('.own-field-ctl, .widgets .field')) typingIn.blur();
    let dest: FileSystemFileHandle | 'download' | null = saveAs ? null : session.handle;
    if (dest && !saveAs) {
      const ok = (await dest.queryPermission?.({ mode: 'readwrite' })) === 'granted' || (await dest.requestPermission?.({ mode: 'readwrite' })) === 'granted';
      if (!ok) dest = null;
    }
    this.whyNotSaved.delete(session);
    if (dest && await this.changedOutside(session, dest)) {
      const choice = await openDialog<'as' | 'replace' | null>('This file changed outside Meletiq PDF',
        h('p', null, `Another program changed, moved or deleted "${session.name}" since you opened or saved it here. Saving here would replace what is there now. "Save as" keeps both.`),
        [{ label: 'Cancel', value: null }, { label: 'Replace it', value: 'replace', danger: true }, { label: 'Save as…', value: 'as', primary: true }], null);
      if (!choice) { this.whyNotSaved.set(session, 'Another program changed the file on disk, and saving was cancelled.'); return false; }
      if (choice === 'as') dest = null;
    }
    if (!dest) {
      dest = await this.destination(session.name);
      if (!dest) return false;
    }
    const began = performance.now();
    try {
      const revision = session.revision;
      const [snapshot] = await Promise.all([session.snapshotForSave(), session.preserveSources()]);
      const { blob, warnings } = await buildFile(snapshot, snapshot.pendingOptions, snapshot.pages,
        undefined, async (problem, way) => {
          if (this.otherWays.get(session) === way) return true;
          const to = await this.askOtherWay(session, dest!, problem, way);
          if (!to) return false;
          dest = to;
          this.otherWays.set(session, way);
          return true;
        });
      try {
        await this.writeTo(dest, blob, session.name);
      } catch (err) {
        const next = await this.rescueSave(blob, session.name, err as Error);
        if (!next) return false;
        dest = next;
      }
      // Remembered as made on this PC, so its own buttons and page actions run when it is opened again.
      await rememberSaved(snapshot, blob);
      if (dest !== 'download') {
        await this.afterSave(session, dest, revision);
        // The file is written by now, so nothing here may make the save look failed.
        await this.noteDisk(session, dest, blob).catch(() => { session.disk = null; });
        await pageVideosSaved(session, snapshot.pages.map(p => p.id));
      }
      else { session.dirty = session.revision !== revision; session.emit({ kind: 'meta' }); }
      if (!session.dirty) void dropJournal(session.id);
      logNote(`Saved ${snapshot.pages.length} pages, ${formatSize(blob.size)}, in ${((performance.now() - began) / 1000).toFixed(1)} s${warnings.length ? `. ${warnings[0]}` : ''}`);
      toast(`Saved ${session.name} (${formatSize(blob.size)}).${session.dirty ? ' Newer edits remain unsaved.' : ''}`, 'ok');
      if (warnings.length) toast(warnings.slice(0, 3).join(' '), 'info', 8000);
      return true;
    } catch (err) {
      if (err instanceof SaveDeclined) {
        this.whyNotSaved.set(session, err.problem.why);
        toast(`${session.name} was not saved. The file on disk is unchanged and your edits are still open here.`, 'info', 8000);
        return false;
      }
      const problem = err instanceof SaveProblem ? err : new SaveProblem('Something went wrong while saving.', String((err as Error)?.message ?? err));
      if (problem !== err) logError('Saving', err);
      this.whyNotSaved.set(session, problem.why);
      await openDialog('This file could not be saved', this.saveReason(session, problem), [{ label: 'Close', value: true, primary: true }], true);
      return false;
    }
  }

  /** Documents that are saved another way, into a file chosen for it, so later saves do not ask again. */
  private otherWays = new WeakMap<Session, OtherWay>();
  /** Why the last save of a document did not happen, for whoever asked for it. */
  readonly whyNotSaved = new WeakMap<Session, string>();

  /** Whether another program changed, moved or deleted the file since it was opened or saved here. */
  private async changedOutside(session: Session, dest: FileSystemFileHandle): Promise<boolean> {
    const was = session.disk;
    if (!was) return false;
    const now = await dest.getFile().catch(() => null);
    if (!now) return true;
    if (now.size === was.size && now.lastModified === was.when) return false;
    if (now.size !== was.size) return true;
    // Sync and backup programs often write the same content again, which changes nothing.
    try { return await fingerprint(now) !== await was.print(); } catch { return true; }
  }

  private async noteDisk(session: Session, dest: FileSystemFileHandle, blob: Blob) {
    const print = fingerprint(blob), now = await dest.getFile().catch(() => null);
    print.catch(() => {});
    session.disk = now && { size: now.size, when: now.lastModified, print: () => print };
  }

  /** The reason a save did not work, in plain words, with the technical cause for whoever wants to report it. */
  private saveReason(session: Session, problem: SaveProblem, more = ''): HTMLElement {
    return h('div', { class: 'save-reason' },
      h('p', null, h('strong', null, 'Why: '), problem.why),
      h('p', null, `The file on disk was not changed, and your edits to "${session.name}" are still open here.${more ? ` ${more}` : ''}`),
      h('details', null, h('summary', null, 'Technical details'), h('p', { class: 'save-detail' }, problem.detail), h('p', null, 'This is also in the error log. Settings, General and help, opens its folder.')));
  }

  /**
   * The normal way to save did not work, but another did. It goes to a separate file, so the original always stays
   * as it is. Returns where to save it, or null.
   */
  private async askOtherWay(session: Session, dest: FileSystemFileHandle | 'download', problem: SaveProblem, way: OtherWay): Promise<FileSystemFileHandle | 'download' | null> {
    const pictures = way === 'pictures';
    const ok = await openDialog<boolean>('This file could not be saved the normal way',
      this.saveReason(session, problem, pictures
        ? 'Only pictures of its pages can be saved. That is not recommended: the file grows many times bigger, and its real text, links and contents list are lost.'
        : 'You can save it as a separate copy with its real text and pictures.'),
      [{ label: 'Cancel', value: false }, { label: pictures ? 'Save as pictures… (not recommended)' : 'Save as…', value: true, primary: !pictures, danger: pictures }], false);
    if (!ok) return null;
    const same = async (to: FileSystemFileHandle | 'download') => to !== 'download' && !!session.handle && await session.handle.isSameEntry(to).catch(() => true);
    if (!(await same(dest))) return dest;
    const to = await this.destination(session.name.replace(/(\.pdf)?$/i, pictures ? ' (pictures).pdf' : ' (copy).pdf'));
    if (to && await same(to)) { toast('That is the original file. Choose another name.', 'info'); return null; }
    return to;
  }

  /** The file could not be written, for example it is read-only. The work is safe, so offer elsewhere. */
  private async rescueSave(blob: Blob, name: string, err: Error): Promise<FileSystemFileHandle | 'download' | null> {
    console.warn('Save failed', err);
    const again = await openDialog<boolean>('Could not save there',
      h('p', null, `Windows did not allow writing to "${name}". It may be read-only, open in another app, or in a protected folder. Your work is safe. Choose another place to save it.`),
      [{ label: 'Cancel', value: false }, { label: 'Save elsewhere…', value: true, primary: true }], false);
    if (!again) return null;
    const next = await this.destination(name);
    if (!next) return null;
    await this.writeTo(next, blob, name);
    return next;
  }

  /** Saving keeps the working document and its undo/redo history intact. */
  private async afterSave(session: Session, handle: FileSystemFileHandle, revision: number) {
    session.handle = handle;
    session.name = handle.name;
    session.dirty = session.revision !== revision;
    session.emit({ kind: 'meta' });
    this.refresh();
    void addRecent(handle.name, handle, session.pages.length);
  }

  private async withProgress<T>(title: string, job: (p: ProgressHandle) => Promise<T>): Promise<T | undefined> {
    const prog = progressDialog(title);
    try { return await job(prog); }
    catch (err) {
      if ((err as Error).message !== 'cancelled') reportError(title, err);
      return undefined;
    } finally {
      prog.close();
    }
  }

  /** Picks a destination, builds the output, writes it. Used by every export. */
  private async exportFile(name: string, types: FilePickerType[], title: string, make: (p: ProgressHandle) => Promise<Blob>): Promise<boolean> {
    const dest = await this.destination(name, types);
    if (!dest) return false;
    const blob = await this.withProgress(title, make);
    if (!blob) return false;
    await this.writeTo(dest, blob, name);
    toast(`Saved ${name} (${formatSize(blob.size)}).`, 'ok');
    return true;
  }

  private savedPassword(): string | undefined {
    return [...(this.session?.sources.values() ?? [])].find(s => s.password)?.password;
  }

  private selectedPages(): PageRef[] { return this.panels.thumbs.selectedPages(); }

  // ---- Page commands ----

  rotatePages(delta: number) {
    const s = this.session;
    if (s) s.rotatePages(this.selectedPages().map(p => p.id), delta);
  }

  async deletePages() {
    const s = this.session;
    if (!s) return;
    const doomed = new Set(this.selectedPages());
    if (doomed.size >= s.pages.length) { toast('A document must keep at least one page.', 'info'); return; }
    if (doomed.size > 1 && !(await confirmDialog('Delete pages', `Delete ${doomed.size} pages? You can undo this.`, 'Delete', true))) return;
    s.setPages(s.pages.filter(p => !doomed.has(p)), doomed.size > 1 ? 'Delete pages' : 'Delete page');
    this.panels.thumbs.selected.clear();
  }

  duplicatePages() {
    const s = this.session;
    if (!s) return;
    const chosen = new Set(this.selectedPages());
    const next: PageRef[] = [];
    for (const p of s.pages) {
      next.push(p);
      if (chosen.has(p)) {
        next.push({
          ...p, id: uid(), ghostsLoaded: p.ghostsLoaded,
          annots: cloneAnnots(p.annots, 'page'), removed: [...p.removed],
        });
      }
    }
    s.setPages(next, 'Duplicate page');
  }

  /** A new page like the one here. A colour picked from the page wins over the page's main one. */
  async insertBlank(at = this.viewer.current, before = false, colour: string | null = null) {
    const s = this.session, page = s?.pages[at]; if (!s || !page) return;
    const defaults = await this.pageDefaults(s,page,colour);
    if (!this.sessions.includes(s) || !s.pages.includes(page)) return;
    const added = await s.addSource(makePaperPdf({title:'Page', ...defaults, paper:defaults.paper ?? 'blank', pages:1}), 'New page.pdf');
    if (!this.sessions.includes(s) || !s.pages.includes(page)) return;
    const pos = s.pages.indexOf(page) + (before ? 0 : 1), next = [...s.pages]; next.splice(pos,0,...added);
    s.setPages(next,'Insert page'); toast('Added page. Ctrl+Z to undo.','ok');
  }

  /** The page editor opened or closed. */
  onPagesView() { this.refresh(false); }

  /** Pages from PDFs or pictures, inserted at this position. */
  async insertFilesAt(accept: string, at: number) {
    const s = this.session;
    if (!s) return;
    const files = await pickFiles(accept, true);
    if (files.length && await this.addFilesToSession(s, files, at)) this.viewer.goTo(at);
  }

  async insertFromFile() {
    const s = this.session;
    if (!s) return;
    const files = await pickFiles('.pdf,image/*', true);
    if (files.length) await this.addFilesToSession(s, files, this.viewer.current + 1);
  }

  async mergeFiles() {
    const files = await pickFiles('.pdf,image/*', true);
    if (!files.length) return;
    const s = this.session ?? (() => { const n = new Session('Merged.pdf'); n.pages = []; return n; })();
    const fresh = !this.session;
    const ok = await this.addFilesToSession(s, files, s.pages.length);
    if (fresh && ok) this.add(s);
  }

  private async addFilesToSession(s: Session, files: File[], at: number): Promise<boolean> {
    const added: PageRef[] = [];
    for (const f of files) {
      try {
        if (f.type.startsWith('image/') || isHeic(f) || isDicom(f)) added.push(await this.imagePage(s, f));
        else added.push(...await s.addSource(f, f.name, retry => askPassword(f.name, retry)));
      } catch (err) {
        if (err instanceof PdfOpenError && err.kind === 'password-cancelled') continue;
        toast(`${f.name}: ${(err as Error).message}`, 'error');
      }
    }
    if (!added.length) return false;
    const next = [...s.pages];
    next.splice(at, 0, ...added);
    s.setPages(next, added.length > 1 ? 'Insert pages' : 'Insert page');
    toast(`Added ${added.length} page${added.length > 1 ? 's' : ''}.`, 'ok');
    return true;
  }

  /** A page with the picture drawn in: the picture's own size, or fitted on an A4 or Letter page. */
  private async imagePage(s: Session, blob: Blob, paper: 'a4' | 'letter' | null = null, margin = false): Promise<PageRef> {
    const asset = await assetFromBlob(await readableImage(blob), this.preferredStyle());
    const size = fitSize(asset, 14400, 14400);
    if (paper) {
      const portrait = size.h >= size.w;
      const [a, b] = paper === 'a4' ? [595.28, 841.89] : [612, 792];
      const pw = portrait ? a : b, ph = portrait ? b : a;
      const pad = margin ? 28 : 0;
      const k = Math.min((pw - pad * 2) / size.w, (ph - pad * 2) / size.h);
      const w = size.w * k, ht = size.h * k;
      const page = s.blankPage(pw, ph);
      const annot = makeImageAnnot(page, asset, (pw - w) / 2, (ph - ht) / 2, w, ht, this.authorName());
      annot.burn = true;
      page.annots = [annot];
      return page;
    }
    const page = s.blankPage(size.w, size.h);
    const annot = makeImageAnnot(page, asset, 0, 0, size.w, size.h, this.authorName());
    annot.burn = true;
    page.annots = [annot];
    return page;
  }

  async imagesToPdf() {
    const files = await pickFiles('image/*', true);
    if (!files.length) return;
    const s = new Session(`${baseName(files[0].name)}.pdf`);
    const pages: PageRef[] = [];
    for (const f of files) {
      try { pages.push(await this.imagePage(s, f)); }
      catch { toast(`${f.name} could not be read.`, 'error'); }
    }
    if (!pages.length) return;
    s.pages = pages;
    s.markDirty();
    this.add(s);
    toast(`Made ${pages.length} page${pages.length > 1 ? 's' : ''}.`, 'ok');
  }

  async extractPages() {
    const s = this.session;
    if (!s) return;
    const chosen = this.selectedPages();
    const defaultRange = chosen.map(p => s.pages.indexOf(p) + 1).join(', ');
    const f = await formDialog('Extract pages', [{ key: 'range', label: 'Pages', type: 'text', value: defaultRange, hint: `For example 1-3, 5, 8-. This document has ${s.pages.length} pages.` }], 'Extract');
    if (!f) return;
    const pages = parseRanges(String(f.range), s.pages.length).map(i => s.pages[i]);
    if (!pages.length) { toast('No valid pages in that range.', 'info'); return; }
    await this.exportFile(`${baseName(s.name)}-extract.pdf`, PDF_TYPES, 'Extracting', async p =>
      (await buildFile(s, { dropDocLevel: true }, pages, x => p.set(x, 'Building the file…'))).blob);
  }

  async splitDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Split into files', [
      { key: 'mode', label: 'How to split', type: 'select', value: 'every', options: [{ value: 'every', label: 'Every N pages' }, { value: 'ranges', label: 'By page ranges' }] },
      { key: 'n', label: 'Pages per file', type: 'number', value: 1, min: 1, max: s.pages.length },
      { key: 'ranges', label: 'Ranges (only for "By page ranges")', type: 'text', placeholder: '1-3; 4-10; 11-', hint: 'Use a semicolon between files.' },
    ], 'Split', `This document has ${s.pages.length} pages. The result is one zip file.`);
    if (!f) return;
    const parts: PageRef[][] = [];
    if (f.mode === 'every') {
      const n = Math.max(1, +f.n | 0);
      for (let i = 0; i < s.pages.length; i += n) parts.push(s.pages.slice(i, i + n));
    } else {
      for (const r of String(f.ranges).split(';')) {
        const list = parseRanges(r, s.pages.length).map(i => s.pages[i]);
        if (list.length) parts.push(list);
      }
    }
    if (!parts.length) { toast('No valid ranges.', 'info'); return; }
    const base = baseName(s.name);
    await this.exportFile(`${base}-split.zip`, [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }], 'Splitting', async p => {
      const files: Zippable = {};
      for (let i = 0; i < parts.length; i++) {
        if (p.cancelled()) throw new Error('cancelled');
        p.set(i / parts.length, `File ${i + 1} of ${parts.length}`);
        const { blob } = await buildFile(s, { dropDocLevel: true }, parts[i]);
        files[`${base}-${String(i + 1).padStart(String(parts.length).length, '0')}.pdf`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      }
      return new Blob([zipSync(files) as BlobPart], { type: 'application/zip' });
    });
  }

  private async doCrop(page: PageRef, rect: Annot['rect']) {
    const s = this.session;
    if (!s) return;
    const scope = await openDialog<'one' | 'all' | null>('Crop', h('p', null, 'Which pages should be cropped? The hidden parts stay in the file, so this can be undone.'),
      [{ label: 'Cancel', value: null }, { label: 'All pages', value: 'all' }, { label: 'This page', value: 'one', primary: true }], null);
    if (!scope) return;
    const targets = scope === 'one' ? [page.id] : s.pages.map(p => p.id);
    s.setCrop(targets, () => [...rect] as PageRef['crop']);
  }

  // ---- Theme tools ----

  /** The image selected when Crop was pressed is the one to crop. */
  private cropTarget: { pageId: string; annotId: string } | null = null;

  private async doCropImage(v: PageView, box: { x0: number; y0: number; x1: number; y1: number }) {
    const s = this.session;
    const t = this.cropTarget;
    this.cropTarget = null;
    if (!s || !t || t.pageId !== v.page.id) { toast('Drag inside the image that is being cropped.', 'info'); return; }
    const a = v.page.annots.find(x => x.id === t.annotId);
    if (!a) return;
    const b = annotBounds(a);
    const p = [toScreen(v.vp, b[0], b[1]), toScreen(v.vp, b[2], b[3])];
    const bounds = { x0: Math.min(p[0][0], p[1][0]), y0: Math.min(p[0][1], p[1][1]), x1: Math.max(p[0][0], p[1][0]), y1: Math.max(p[0][1], p[1][1]) };
    await cropImageAnnot(s, v.page, a, box, bounds, this.viewer.scale);
    this.viewer.select(v.page.id, a.id);
    this.onSelection();
  }

  private async doSnip(page: PageRef, rect: Annot['rect']) {
    const s = this.session;
    if (!s) return;
    this.setStatus('Converting the area…');
    try {
      const annot = await snipRegion(s, page, rect, this.preferredStyle(), this.authorName());
      this.viewer.select(page.id, annot.id);
      this.onSelection();
    } finally {
      this.setStatus('');
    }
  }

  async convertPagesDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Convert page theme', [
      { key: 'mode', label: 'Convert to', type: 'select', value: 'dark', options: [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }] },
      { key: 'style', label: 'Colours', type: 'select', value: this.preferredStyle(), options: THEME_STYLES.map(x => ({ value: x.id, label: x.name })) },
      { key: 'range', label: 'Pages', type: 'text', value: String(this.viewer.current + 1), hint: 'For example 1-3, 5, or leave empty for all pages.' },
    ], 'Convert', 'A converted picture is laid over each page. The original text stays underneath, so search still works.');
    if (!f) return;
    const range = String(f.range).trim();
    const pages = range ? parseRanges(range, s.pages.length).map(i => s.pages[i]) : s.pages;
    if (!pages.length) { toast('No valid pages in that range.', 'info'); return; }
    const made = await this.withProgress('Converting pages', p => convertPages(s, pages, f.mode as 'light' | 'dark', String(f.style), i => {
      p.set(i / pages.length, `Page ${i + 1} of ${pages.length}`);
      return !p.cancelled();
    }));
    if (made) toast(`Converted ${made} page${made > 1 ? 's' : ''}. Undo brings them back.`, 'ok');
  }

  /** Opening an Office file shows it as a PDF, ready to read, mark up and save. */
  async openOffice(file: File) {
    if (!canPrintToPdf()) { toast('Office files open in the Meletiq PDF desktop app.', 'info'); return; }
    const blob = await this.withProgress(`Converting ${file.name}`, async p => {
      p.set(0.3, 'Reading the file…');
      const job = await officeToPrint(file);
      p.set(0.6, 'Laying out the pages…');
      return printToPdf(job);
    });
    if (!blob) return;
    const s = await this.openPdfBlob(blob, `${baseName(file.name)}.pdf`);
    if (s) { s.markDirty(); }
  }

  async officeToPdf() {
    const files = await pickFiles(OFFICE_ACCEPT, true);
    for (const f of files) await this.openOffice(f);
  }

  async webToPdf() {
    if (!canPrintToPdf()) { toast('This works in the Meletiq PDF desktop app.', 'info'); return; }
    const f = await formDialog('Web page to PDF', [
      { key: 'url', label: 'Web address', type: 'text', placeholder: 'https://example.com' },
      { key: 'size', label: 'Page size', type: 'select', value: 'a4', options: [{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }, { value: 'wide', label: 'A4 landscape' }] },
    ], 'Create PDF');
    if (!f || !String(f.url).trim()) return;
    const raw = String(f.url).trim();
    const url = /^https?:/i.test(raw) ? raw : `https://${raw}`;
    const size = { a4: [8.27, 11.69], letter: [8.5, 11], wide: [11.69, 8.27] }[f.size as 'a4'];
    const blob = await this.withProgress('Loading the page', async p => {
      p.set(0.4, 'This can take a few seconds…');
      return printToPdf({ url, widthIn: size[0], heightIn: size[1], marginIn: 0.4 });
    });
    if (!blob) return;
    let name = 'Web page';
    try { name = new URL(url).hostname; } catch { /* Keeps the plain name. */ }
    const s = await this.openPdfBlob(blob, `${name}.pdf`);
    if (s) { s.markDirty(); }
  }

  private pendingAttachment: Annot['attachment'] | null = null;

  async attachFileCmd() {
    const [f] = await pickFiles('*/*');
    if (!f) return;
    this.pendingAttachment = { name: f.name, mime: f.type, blob: f };
    this.tools.setTool('attach');
  }

  /** Records from the microphone, lets you listen back, then the voice note is pinned like any file. */
  async voiceNoteCmd(spot?: PageSpot) {
    const blob = await recordVoice();
    if (!blob) return;
    const when = new Date();
    const stamp = `${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    const attachment = { name: `Voice note ${stamp.replace(/[\\/:*?"<>|]/g, '-')}.webm`, mime: blob.type, blob, voice: true };
    if (spot) {
      if (!this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
      const [x, y] = spot.point;
      const a: Annot = { id: uid(), kind: 'attachment', rect: [x - 10, y - 12, x + 10, y + 12], attachment, contents: attachment.name, opacity: 1, width: .75, color: '#c9e4ff', author: this.authorName(), created: Date.now() };
      spot.session.addAnnots(spot.page, [a], 'Add voice note');
      if (this.session === spot.session) { this.tools.useReadingTool(); this.viewer.select(spot.page.id, a.id); this.onSelection(); }
      return;
    }
    this.pendingAttachment = attachment;
    this.tools.setTool('attach');
  }

  /** Records a video explanation, lets you watch it back, then it is pinned like any file. */
  async videoNoteCmd(spot?: PageSpot) {
    const got = await recordVideo();
    if (!got) return;
    const when = new Date();
    const stamp = `${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    const attachment = { name: `Video note ${stamp.replace(/[\\/:*?"<>|]/g, '-')}.${videoExtension(got.blob.type)}`, mime: got.blob.type, blob: got.blob, video: true };
    if (spot) {
      if (!this.sessions.includes(spot.session) || !spot.session.pages.includes(spot.page)) return;
      const [x, y] = spot.point;
      const a: Annot = { id: uid(), kind: 'attachment', rect: [x - 10, y - 12, x + 10, y + 12], attachment, contents: attachment.name, opacity: 1, width: .75, color: '#ffd3dc', author: this.authorName(), created: Date.now() };
      spot.session.addAnnots(spot.page, [a], 'Add video note');
      if (this.session === spot.session) { this.tools.useReadingTool(); this.viewer.select(spot.page.id, a.id); this.onSelection(); }
      return;
    }
    this.pendingAttachment = attachment;
    this.tools.setTool('attach');
  }

  /** Buttons, page-open actions and scripts inside PDFs reach the app through these. */
  private installPdfScripts() {
    installScripts({
      goTo: (session, index) => { const pane = this.panes.find(p => p.session === session); pane?.viewer.goTo(index); },
      openUrl: url => {
        if (!/^(https?:|mailto:)/i.test(url)) { toast('This PDF tried to open an address that is not a web page. It was not opened.', 'info'); return; }
        window.open(url, '_blank', 'noopener');
      },
      playFile: (session, name) => this.playPinnedFile(session, name),
      message: (text, canStop) => openDialog('Message from this PDF', h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, text.slice(0, 2000)),
        [...(canStop ? [{ label: 'Stop this PDF’s scripts', value: true }] : []), { label: 'OK', value: false, primary: true }], false),
      askUrl: (url, canStop) => {
        let site = url;
        try { const u = new URL(url); site = u.host || url; } catch { /* Shown as it is. */ }
        return openDialog<'open' | 'no' | 'stop'>('This PDF wants to open a web page', h('div', null,
          h('p', null, 'You did not press anything: a script in the PDF asks for this. Open it only if you expected it.'),
          h('p', null, h('strong', null, site)), h('p', { class: 'save-detail', style: { overflowWrap: 'anywhere' } }, url.slice(0, 500))),
        [...(canStop ? [{ label: 'Stop this PDF’s scripts', value: 'stop' as const }] : []), { label: 'Open', value: 'open' }, { label: 'Don’t open', value: 'no', primary: true }], 'no');
      },
      print: session => { if (session === this.session) void this.print(); },
      redraw: session => { for (const pane of this.panes) if (pane.session === session) { for (const v of pane.viewer.views.values()) v.needsRender = true; pane.viewer.schedule(); } },
    });
  }

  /**
   * Plays a file pinned in this PDF, found by its name: a video or voice note, or any file. Pages not
   * shown yet are read for it, and files attached to the whole document are searched too.
   */
  async playPinnedFile(session: Session, name: string) {
    const want = name.trim().toLowerCase();
    const find = () => { for (const p of session.pages) { const a = p.annots.find(x => x.attachment?.name.toLowerCase() === want); if (a) return { p, a }; } return null; };
    let hit = find();
    if (!hit) {
      for (const page of session.pages) {
        if (page.ghostsLoaded || !page.source) continue;
        try { const pdfPage = await session.pdfPage(page); if (pdfPage) await loadGhosts(session, page, pdfPage); } catch { /* A damaged page is skipped. */ }
        if ((hit = find())) break;
      }
    }
    if (hit) {
      if (this.session !== session) { this.activate(session); await new Promise(r => requestAnimationFrame(r)); }
      const { p, a } = hit;
      if (!a.media) { this.openAttachment(a); return; }
      // It has a place of its own, so it plays there.
      if (this.viewer.current !== session.pages.indexOf(p)) this.viewer.goTo(session.pages.indexOf(p));
      requestAnimationFrame(() => this.viewer.views.get(p.id)?.media?.play(a.id));
      return;
    }
    for (const src of session.sources.values()) {
      const all = await src.pdf.getAttachments().catch(() => null) as Record<string, { filename?: string; content?: Uint8Array }> | null;
      const f = Object.values(all ?? {}).find(x => x.filename?.toLowerCase() === want);
      if (!f?.content) continue;
      const video = /\.(mp4|m4v|mov|mkv)$/i.test(want) || (/\.webm$/i.test(want) && !/^voice note/i.test(want));
      const audio = !video && /\.(webm|ogg|oga|opus|mp3|wav|m4a|aac)$/i.test(want);
      const blob = new Blob([f.content as BlobPart], { type: video ? (/\.webm$/i.test(want) ? 'video/webm' : 'video/mp4') : audio ? 'audio/webm' : 'application/octet-stream' });
      const at = { x: innerWidth / 2 - 200, y: innerHeight / 3 };
      const actions = { save: () => downloadBlob(blob, f.filename!), remove: () => toast('Files attached to the whole document are removed from the Attachments panel.', 'info') };
      if (video) showVideoPlayer(blob, f.filename!, at, actions);
      else if (audio) showVoicePlayer(blob, f.filename!, at, actions);
      else downloadBlob(blob, f.filename!);
      return;
    }
    toast(`“${name}” is not pinned in this PDF, so it could not be played.`, 'info');
  }

  /** The bytes of a pinned file, whether it was added now or was already in the PDF. */
  private async attachmentBlob(a: Annot): Promise<Blob | null> {
    const s = this.session, page = s?.pages.find(p => p.annots.includes(a));
    return s && page ? pinnedBlob(s, page, a) : a.attachment?.blob ?? null;
  }

  openAttachment(a: Annot) {
    const own = a.media ? this.session?.pages.find(p => p.annots.includes(a)) : undefined;
    if (own) { void editMedia(this, this.session!, own, a).catch(err => reportError('Opening it', err)); return; }
    void (async () => {
      const f = a.attachment;
      const blob = await this.attachmentBlob(a);
      if (!f || !blob) { toast('This file could not be read from the PDF. The Attachments panel lists files saved with the document.', 'info'); this.panels.show('attachments'); return; }
      if (!f.voice && !f.video) { downloadBlob(blob, f.name); return; }
      const s = this.session;
      const page = s?.pages.find(p => p.annots.includes(a));
      const v = page ? this.viewer.views.get(page.id) : undefined;
      const node = v?.annotsG.querySelector(`[data-id="${a.id}"]`)?.getBoundingClientRect();
      const at = node ? { x: node.left, y: node.bottom } : { x: innerWidth / 2 - 140, y: innerHeight / 2 };
      (f.video ? showVideoPlayer : showVoicePlayer)(blob, f.name.replace(/\.[^.]+$/, ''), at, {
        save: () => downloadBlob(blob, f.name),
        remove: () => { if (s && page) { const now = page.annots.find(x => x.id === a.id); if (now) { this.viewer.select(null); s.removeAnnot(page, now); this.onSelection(); } } },
      });
    })().catch(err => reportError('Opening the note', err));
  }

  async wordEditorCmd() {
    const choice = await openDialog<'open' | 'new' | null>('Word editor', h('p', null, 'Edit an everyday Word document: text, headings, lists, tables and pictures. Page headers, footnotes and tracked changes are not kept.'),
      [{ label: 'Cancel', value: null }, { label: 'New document', value: 'new' }, { label: 'Open a Word file', value: 'open', primary: true }], null);
    if (!choice) return;
    let file: File | null = null;
    if (choice === 'open') {
      [file] = await pickFiles('.docx');
      if (!file) return;
    }
    await openDocxEditor(file, {
      save: (blob, name) => this.exportFile(name, [{ description: 'Word document', accept: { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'] } }], 'Saving', async () => blob),
      toPdf: async (html, page, name) => {
        const blob = await this.withProgress('Making the PDF', async p => { p.set(0.5, 'Laying out the pages…'); return printToPdf({ html, ...page }); });
        if (blob) {
          const s = await this.openPdfBlob(blob, name);
          if (s) { s.markDirty(); toast('Opened as a PDF behind this window.', 'ok'); }
        }
      },
      pickImage: async () => (await pickFiles('image/*'))[0],
    });
  }

  async convertAllDialog() {
    const s = this.session;
    if (!s) return;
    const count = s.pages.reduce((n, p) => n + p.annots.filter(a => a.kind === 'image' && !a.burn).length, 0);
    if (!count) { toast('There are no images to convert yet.', 'info'); return; }
    const f = await formDialog('Convert all images', [
      { key: 'mode', label: 'Convert to', type: 'select', value: 'match', options: [{ value: 'match', label: 'Match each page' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'original', label: 'Back to original' }] },
      { key: 'style', label: 'Colours', type: 'select', value: this.preferredStyle(), options: THEME_STYLES.map(x => ({ value: x.id, label: x.name })) },
    ], 'Convert', `This document has ${count} image${count > 1 ? 's' : ''}.`);
    if (!f) return;
    const n = await this.withProgress('Converting images', p => convertAllImages(s, { mode: f.mode as 'match', style: String(f.style), keepPhotos: true }, (i, total) => {
      p.set(i / total, `Image ${i + 1} of ${total}`);
      return !p.cancelled();
    }));
    if (n) toast(`Converted ${n} image${n > 1 ? 's' : ''}. Undo brings them back.`, 'ok');
  }

  async scanCmd() {
    const shots = await cameraDialog();
    if (!shots.length) return;
    const s = this.session ?? this.newDocumentEmpty('Scan.pdf');
    const pages: PageRef[] = [];
    for (const b of shots) pages.push(await this.imagePage(s, b));
    s.setPages([...s.pages, ...pages], 'Add scanned pages');
    if (!this.sessions.includes(s)) this.add(s);
    this.viewer.goTo(s.pages.length - pages.length);
  }

  private newDocumentEmpty(name: string): Session {
    const s = new Session(name);
    s.pages = [];
    return s;
  }

  async convertImageCmd() {
    const [file] = await pickFiles('image/*,.heic,.heif,.dcm');
    if (!file) return;
    const f = await formDialog('Convert image', [
      { key: 'to', label: 'Save as', type: 'select', value: 'png', options: [{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }] },
    ], 'Convert');
    if (!f) return;
    const ext = String(f.to), type = ext === 'png' ? 'image/png' as const : 'image/jpeg' as const;
    await this.exportFile(`${baseName(file.name)}.${ext}`, [{ description: ext.toUpperCase(), accept: { [type]: [`.${ext}`] } }], 'Converting image', async () => convertImageFile(await readableImage(file), type));
  }

  async detectFieldsCmd() {
    const s = this.session;
    if (!s) return;
    const n = await this.withProgress('Finding form fields', p => detectFields(s, (i, total) => {
      p.set(i / total, `Page ${i + 1} of ${total}`);
      return !p.cancelled();
    }));
    toast(n ? `Found ${n} field${n > 1 ? 's' : ''}. Select one to move or resize it. Undo removes them all.` : 'No blank lines or boxes were found.', n ? 'ok' : 'info', 5000);
  }

  async textCompareDialog() {
    const a = h('textarea', { rows: 8, placeholder: 'First text', style: { width: '100%' } });
    const b = h('textarea', { rows: 8, placeholder: 'Second text', style: { width: '100%' } });
    const out = h('p', { class: 'cmp-words', dir: 'auto' });
    const run = () => {
      clear(out);
      const ops = diffWords(a.value, b.value);
      const added = ops.filter(o => o.type === 'add').length, removed = ops.filter(o => o.type === 'del').length;
      out.append(...ops.map(o => (o.type === 'same' ? h('span', null, ` ${o.text} `) : h(o.type === 'add' ? 'ins' : 'del', null, ` ${o.text} `))));
      if (!added && !removed && a.value) out.prepend(h('strong', null, 'They match. '));
    };
    await openDialog('Text compare', h('div', { class: 'form' }, h('div', { class: 'text-cmp' }, a, b), h('button', { class: 'btn', onclick: run }, 'Compare'), out),
      [{ label: 'Close', value: true, primary: true }], true, undefined, true);
  }

  async batchDialog() {
    const files = await pickFiles('.pdf', true);
    if (!files.length) return;
    const f = await formDialog('Batch', [
      { key: 'job', label: 'What to do to each file', type: 'select', value: 'compress', options: [
        { value: 'compress', label: 'Compress' }, { value: 'flatten', label: 'Flatten annotations and forms' }, { value: 'clean', label: 'Clean metadata' },
        { value: 'password', label: 'Add a password' }, { value: 'numbers', label: 'Add page numbers' }, { value: 'text', label: 'Convert to text' },
      ] },
      { key: 'password', label: 'Password (only for "Add a password")', type: 'password' },
    ], 'Start', `${files.length} file${files.length > 1 ? 's' : ''} chosen. The results go into one zip file. The originals are not changed.`);
    if (!f) return;
    if (f.job === 'password' && !String(f.password)) { toast('Enter a password first.', 'info'); return; }
    let summary = '';
    const ok = await this.exportFile('batch-results.zip', [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }], 'Batch', async p => {
      const r = await runBatch(files, String(f.job), String(f.password), (i, t) => { p.set(i / files.length, `${t} (${i + 1} of ${files.length})`); return !p.cancelled(); });
      summary = r.failed.length ? `${r.done} done. Could not process: ${r.failed.join(', ')}` : `${r.done} files done.`;
      return r.blob;
    });
    if (ok) toast(summary, 'ok', 6000);
  }

  async checkDocument() {
    const s = this.session;
    if (!s) return;
    const report = await this.withProgress('Checking', async p => {
      const { blob } = await buildFile(s, {}, s.pages, x => p.set(x * 0.7, 'Reading…'));
      return inspectFile(blob, this.savedPassword());
    });
    if (!report) return;
    const missing = report.fonts.filter(x => !x.embedded);
    const row = (ok: boolean | null, title: string, detail: string) => h('tr', null,
      h('td', { class: ok === null ? 'chk-info' : ok ? 'chk-ok' : 'chk-bad' }, ok === null ? 'Info' : ok ? 'Pass' : 'Fix'), h('td', null, h('strong', null, title), h('div', { class: 'muted' }, detail)));
    const table = h('table', { class: 'chk-table' },
      row(!!report.pdfa, 'PDF/A label', report.pdfa ? `Marked as PDF/A-${report.pdfa}.` : 'Not marked as PDF/A. Use Save as PDF/A.'),
      row(report.outputIntent, 'Colour profile', report.outputIntent ? 'Has an output colour profile.' : 'No colour profile. PDF/A needs one.'),
      row(!missing.length, 'Fonts embedded', missing.length ? `Not embedded: ${missing.map(x => x.name).slice(0, 8).join(', ')}. PDF/A needs every font inside the file.` : `All ${report.fonts.length} fonts are inside the file.`),
      row(!report.encrypted, 'No encryption', report.encrypted ? 'Has a password. PDF/A does not allow this.' : 'Not encrypted.'),
      row(!report.javascript, 'No scripts', report.javascript ? 'Contains JavaScript. PDF/A does not allow this.' : 'No scripts found.'),
      row(report.tagged, 'Tagged for screen readers', report.tagged ? 'Has a structure tree.' : 'No tags, so screen readers read it poorly.'),
      row(!!report.title, 'Title', report.title ? `"${report.title}"` : 'No title. Set one in Properties.'),
      row(!!report.language, 'Language', report.language ?? 'No language set.'),
      row(null, 'Transparency', report.transparency ? 'Uses transparency. Fine for PDF/A-2 and 3, not allowed in PDF/A-1.' : 'None found.'),
      row(null, 'Attachments', `${report.attachments}. Only PDF/A-3 allows general attachments.`));
    await openDialog('Check results', h('div', null, h('p', { class: 'muted' }, 'A quick check of the most common requirements. For a formal PDF/A certificate, use a dedicated validator such as veraPDF.'), table),
      [{ label: 'Close', value: true, primary: true }], true);
  }

  async savePdfA() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Save as PDF/A', [
      { key: 'level', label: 'Level', type: 'select', value: '2B', options: [{ value: '1B', label: 'PDF/A-1b (oldest, strictest)' }, { value: '2B', label: 'PDF/A-2b (recommended)' }, { value: '3B', label: 'PDF/A-3b (allows attachments)' }] },
    ], 'Save', 'Adds the archive label and colour profile. Text you added in Meletiq PDF uses standard fonts that are not embedded, so strict validators may flag those. Check the result with Check file.');
    if (!f) return;
    await this.exportFile(`${baseName(s.name)}-pdfa.pdf`, PDF_TYPES, 'Saving as PDF/A', async p =>
      (await buildFile(s, { pdfa: f.level as '1B', removePassword: true }, s.pages, x => p.set(x, 'Building the file…'))).blob);
  }

  // ---- Redaction ----

  async applyRedactionsCmd() {
    const s = this.session;
    if (!s) return;
    const marked = s.pages.filter(p => p.annots.some(a => a.kind === 'redact'));
    if (!marked.length) { toast('Nothing is marked yet. Use Mark redaction first.', 'info'); return; }
    const ok = await confirmDialog('Apply redactions',
      `This turns ${marked.length} page${marked.length > 1 ? 's' : ''} into pictures with the marked areas painted over. The text under them is gone from the saved file. Other text on those pages stops being selectable until you run OCR.`, 'Apply', true);
    if (!ok) return;
    const n = await this.withProgress('Applying redactions', async () => applyRedactions(s, marked));
    if (n) toast(`Redacted ${n} page${n > 1 ? 's' : ''}. Save to make it final.`, 'ok');
  }

  tellRedactionsMarked(n: number) { toast(`Marked ${n} result${n > 1 ? 's' : ''}.`, 'ok'); }

  // ---- Stamps and signatures ----

  async chooseStamp() {
    let chosen: string | null = null;
    const custom = h('input', { type: 'text', placeholder: 'Your own wording', style: { width: '100%', height: '30px', padding: '0 8px', marginTop: '8px' } });
    const ok = await openDialog<boolean>('Choose a stamp',
      h('div', null,
        h('div', { class: 'stamp-grid' }, ...STAMPS.map(([label, c]) => h('button', {
          class: 'stamp-opt', style: { color: c },
          onclick: (e: Event) => { chosen = label; (e.currentTarget as HTMLElement).closest('.overlay-bg')!.querySelector<HTMLButtonElement>('.dialog-foot .primary')!.click(); },
        }, label))),
        custom),
      [{ label: 'Cancel', value: false }, { label: 'Use', value: true, primary: true }], false);
    if (!ok) return;
    const text = custom.value.trim() || chosen;
    if (!text) return;
    this.stampLabel = text;
    const colour = STAMPS.find(x => x[0] === text)?.[1];
    if (colour) this.tools.setStyle({ color: colour }, 'stamp');
    this.tools.setTool('stamp');
  }

  async chooseSignature() {
    const blob = await signatureDialog();
    if (!blob) return;
    this.signature = await assetFromBlob(blob);
    this.tools.setTool('signature');
  }

  private loadMeasure(): { unit: string; scale: number } {
    try { return JSON.parse(localStorage.getItem('pdfy.measure') ?? '') as { unit: string; scale: number }; }
    catch { return { unit: 'in', scale: 1 / 72 }; }
  }

  async setMeasureScale() {
    const f = await formDialog('Measurement scale', [
      { key: 'real', label: 'One inch on the page equals', type: 'number', value: +(this.measure.scale * 72).toFixed(4), min: 0.0001, step: 0.1 },
      { key: 'unit', label: 'Unit', type: 'select', value: this.measure.unit, options: ['in', 'ft', 'yd', 'mm', 'cm', 'm', 'km', 'mi'].map(u => ({ value: u, label: u })) },
    ], 'Set scale', 'New measurements use this. Existing ones keep their value.');
    if (!f) return;
    this.measure = { unit: String(f.unit), scale: (+f.real || 1) / 72 };
    try { localStorage.setItem('pdfy.measure', JSON.stringify(this.measure)); } catch { /* Storage may be off. */ }
  }

  /** Names of video and voice notes and other files pinned in this document, for buttons to play. */
  private pinnedFiles(session: Session): string[] {
    const names = new Set<string>();
    for (const p of session.pages) for (const a of p.annots) if (a.attachment?.name) names.add(a.attachment.name);
    for (const a of session.attachments) names.add(a.name);
    // Notes recorded most recently first: the one just made is the likely choice.
    return [...names].reverse();
  }

  /** Choose what happens when a page is shown. */
  async pageOpenCmd(index = this.viewer.current) {
    const s = this.session;
    const page = s?.pages[index];
    if (!s || !page) return;
    const now = page.openAction !== undefined ? page.openAction : await fileOpenAction(s, index);
    const got = await actionDialog({ title: `When page ${index + 1} opens`, action: now, files: this.pinnedFiles(s), pages: s.pages.length });
    if (!got) return;
    s.setOpenAction(page, got.action);
    toast(got.action ? `Page ${index + 1}: ${describeAction(got.action)} when it opens. Save to keep it in the PDF.` : `Nothing happens now when page ${index + 1} opens.`, 'ok');
  }

  /** Change a button made here: its caption and what it does. */
  async editButton(page: PageRef, a: Annot) {
    const s = this.session;
    if (!s || !a.field) return;
    const got = await actionDialog({ title: 'Button', button: true, label: a.field.label, action: a.field.action, files: this.pinnedFiles(s), pages: s.pages.length });
    if (!got?.action) return;
    const now = page.annots.find(x => x.id === a.id);
    if (now?.field) s.replaceAnnot(page, now, { ...now, field: { ...now.field, label: got.label, action: got.action } }, 'Change button');
  }

  private async askField(type: string): Promise<{ name: string; options?: string[]; label?: string; action?: PdfAction } | null> {
    if (type === 'button') {
      const s = this.session;
      if (!s) return null;
      const got = await actionDialog({ title: 'Add button', button: true, files: this.pinnedFiles(s), pages: s.pages.length });
      if (!got?.action) return null;
      return { name: `button_${Date.now().toString(36).slice(-5)}`, label: got.label, action: got.action };
    }
    const fields: Field[] = [{ key: 'name', label: 'Field name', type: 'text', value: `${type}_${Date.now().toString(36).slice(-4)}`, hint: 'Must be unique in the document.' }];
    if (type === 'dropdown' || type === 'list') fields.push({ key: 'options', label: 'Choices, one per line', type: 'textarea', value: 'Option 1\nOption 2' });
    if (type === 'radio') fields.push({ key: 'options', label: 'Value when chosen', type: 'text', value: 'Yes' });
    const f = await formDialog('Add form field', fields, 'Add');
    if (!f) return null;
    return { name: String(f.name).trim() || `field_${uid()}`, options: f.options ? String(f.options).split('\n').map(x => x.trim()).filter(Boolean) : undefined };
  }

  /** Plain words on filling in forms and making your own. */
  async formsHelp() {
    const step = (title: string, text: string) => h('div', { class: 'help-step' }, h('strong', null, title), h('p', null, text));
    await openDialog('How forms work', h('div', { class: 'help-steps' },
      step('Filling in a form', 'Stay in Read, not Edit. Fields show a light blue box. Click one and type, tick or choose. Save keeps what you filled in, and any PDF app can read it.'),
      step('Making your own form', 'Open Edit, then Forms, and choose a kind of field: text, tick box, choice, drop-down or list. Drag a box where it goes and give it a name. Press Escape to go back to Read: the field is ready to fill in.'),
      step('Moving or resizing a field', 'In Edit, click the field’s box to move it or drag its corners. In Read, clicking a field fills it in instead.'),
      step('A printed or scanned form', 'Detect fields finds blank lines and boxes on the page and turns them into fields for you.'),
      step('When the form is finished', 'Flatten forms makes the answers part of the page, so they can no longer be changed.')),
    [{ label: 'Close', value: true, primary: true }], true);
  }

  // ---- Decorations ----

  private rangePages(text: string): PageRef[] {
    const s = this.session!;
    const t = text.trim();
    return t ? parseRanges(t, s.pages.length).map(i => s.pages[i]) : s.pages;
  }

  async watermarkDialog() {
    if (!this.session) return;
    const f = await formDialog('Watermark', [
      { key: 'text', label: 'Text', type: 'text', value: 'CONFIDENTIAL' },
      { key: 'size', label: 'Size', type: 'number', value: 60, min: 8, max: 300 },
      { key: 'color', label: 'Colour', type: 'color', value: '#888888' },
      { key: 'opacity', label: 'Opacity %', type: 'number', value: 25, min: 5, max: 100 },
      { key: 'angle', label: 'Angle', type: 'number', value: 45, min: -90, max: 90 },
      { key: 'range', label: 'Pages (empty for all)', type: 'text' },
    ], 'Add');
    if (!f || !String(f.text).trim()) return;
    addWatermark(this.session, this.rangePages(String(f.range)), { text: String(f.text), size: +f.size, color: String(f.color), opacity: +f.opacity / 100, angle: +f.angle });
  }

  async headerFooterDialog() {
    if (!this.session) return;
    const f = await formDialog('Header and footer', [
      { key: 'tl', label: 'Header left', type: 'text' }, { key: 'tc', label: 'Header centre', type: 'text' }, { key: 'tr', label: 'Header right', type: 'text' },
      { key: 'bl', label: 'Footer left', type: 'text' }, { key: 'bc', label: 'Footer centre', type: 'text', value: 'Page {page} of {pages}' }, { key: 'br', label: 'Footer right', type: 'text' },
      { key: 'size', label: 'Size', type: 'number', value: 10, min: 5, max: 48 }, { key: 'color', label: 'Colour', type: 'color', value: '#444444' },
      { key: 'range', label: 'Pages (empty for all)', type: 'text' },
    ], 'Add', 'You can use {page}, {pages}, {date} and {file}.');
    if (!f) return;
    const slots: Partial<Record<Pos, string>> = {};
    for (const k of ['tl', 'tc', 'tr', 'bl', 'bc', 'br'] as Pos[]) if (String(f[k]).trim()) slots[k] = String(f[k]);
    addHeaderFooter(this.session, this.rangePages(String(f.range)), { slots, size: +f.size, color: String(f.color), margin: 24, start: 1 });
  }

  async pageNumbersDialog() {
    if (!this.session) return;
    const f = await formDialog('Page numbers', [
      { key: 'pos', label: 'Position', type: 'select', value: 'bc', options: [{ value: 'bc', label: 'Bottom centre' }, { value: 'br', label: 'Bottom right' }, { value: 'bl', label: 'Bottom left' }, { value: 'tc', label: 'Top centre' }, { value: 'tr', label: 'Top right' }, { value: 'tl', label: 'Top left' }] },
      { key: 'format', label: 'Format', type: 'select', value: '{page}', options: [{ value: '{page}', label: '1' }, { value: 'Page {page}', label: 'Page 1' }, { value: '{page} / {pages}', label: '1 / 10' }, { value: 'Page {page} of {pages}', label: 'Page 1 of 10' }] },
      { key: 'start', label: 'Start at', type: 'number', value: 1, min: 0 },
      { key: 'size', label: 'Size', type: 'number', value: 10, min: 5, max: 48 },
      { key: 'range', label: 'Pages (empty for all)', type: 'text' },
    ], 'Add');
    if (!f) return;
    addHeaderFooter(this.session, this.rangePages(String(f.range)), { slots: { [String(f.pos)]: String(f.format) } as never, size: +f.size, color: '#333333', margin: 22, start: +f.start }, 'Add page numbers');
  }

  async batesDialog() {
    if (!this.session) return;
    const f = await formDialog('Bates numbers', [
      { key: 'prefix', label: 'Before the number', type: 'text', value: 'DOC-' }, { key: 'suffix', label: 'After the number', type: 'text' },
      { key: 'start', label: 'Start at', type: 'number', value: 1, min: 0 }, { key: 'digits', label: 'Digits', type: 'number', value: 6, min: 1, max: 12 },
      { key: 'pos', label: 'Position', type: 'select', value: 'br', options: [{ value: 'br', label: 'Bottom right' }, { value: 'bl', label: 'Bottom left' }, { value: 'bc', label: 'Bottom centre' }, { value: 'tr', label: 'Top right' }] },
    ], 'Add');
    if (!f) return;
    addBates(this.session, this.session.pages, { prefix: String(f.prefix), suffix: String(f.suffix), start: +f.start, digits: +f.digits, pos: f.pos as Pos, size: 9, color: '#111111', margin: 18 });
  }

  // ---- Protection ----

  async passwordDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Add password', [
      { key: 'user', label: 'Password to open', type: 'password', hint: 'Leave empty if anyone may open it.' },
      { key: 'owner', label: 'Password to change permissions', type: 'password', hint: 'Leave empty to use the same password.' },
      { key: 'print', label: 'Allow printing', type: 'check', value: true },
      { key: 'copy', label: 'Allow copying text', type: 'check', value: true },
      { key: 'edit', label: 'Allow editing', type: 'check', value: true },
    ], 'Save protected copy', 'Saved with AES-256 encryption. If the password is lost, the file cannot be opened.');
    if (!f) return;
    const user = String(f.user), owner = String(f.owner) || user;
    if (!user && !owner) { toast('Enter a password first.', 'info'); return; }
    await this.exportFile(`${baseName(s.name)}-protected.pdf`, PDF_TYPES, 'Protecting', async p =>
      (await buildFile(s, {
        encrypt: {
          userPassword: user, ownerPassword: owner,
          permissions: { printing: f.print ? 'highResolution' : false, copying: !!f.copy, modifying: !!f.edit, annotating: !!f.edit, fillingForms: true, contentAccessibility: true, documentAssembly: !!f.edit },
        },
      }, s.pages, x => p.set(x, 'Encrypting…'))).blob);
  }

  private pendingSign: { id: DigitalId; reason: string; location: string } | null = null;

  async certSignDialog() {
    const s = this.session;
    if (!s) return;
    const [file] = await pickFiles('.p12,.pfx');
    if (!file) return;
    const f = await formDialog('Digital signature', [
      { key: 'password', label: `Password for ${file.name}`, type: 'password' },
      { key: 'reason', label: 'Reason (optional)', type: 'text', placeholder: 'I approve this document' },
      { key: 'location', label: 'Location (optional)', type: 'text' },
      { key: 'visible', label: 'Show a signature box on the page', type: 'check', value: true },
    ], 'Continue', 'Signing saves a new copy. Any later change to that copy shows up as a broken signature, so sign last.');
    if (!f) return;
    const id = await readDigitalId(await file.arrayBuffer(), String(f.password));
    if (id.expires < new Date()) toast(`This digital ID expired on ${id.expires.toLocaleDateString()}.`, 'error');
    this.pendingSign = { id, reason: String(f.reason), location: String(f.location) };
    if (f.visible) {
      this.tools.setTool('cert-box');
    } else {
      await this.signWithId(s.pages[this.viewer.current], null);
    }
  }

  private async signWithId(page: PageRef, rect: Annot['rect'] | null) {
    const s = this.session, sign = this.pendingSign;
    this.pendingSign = null;
    if (!s || !sign) return;
    const pageIndex = s.pages.indexOf(page);
    await this.exportFile(`${baseName(s.name)}-signed.pdf`, PDF_TYPES, 'Signing', async p => {
      const { blob } = await buildFile(s, {
        removePassword: true,
        signature: { name: sign.id.name, reason: sign.reason, location: sign.location, pageIndex, rect },
      }, s.pages, x => p.set(x * 0.8, 'Building the file…'));
      p.set(0.9, 'Signing…');
      return applySignature(new Uint8Array(await blob.arrayBuffer()), sign.id);
    });
  }

  async createIdDialog() {
    const f = await formDialog('Create digital ID', [
      { key: 'name', label: 'Your name', type: 'text' },
      { key: 'email', label: 'Email (optional)', type: 'text' },
      { key: 'password', label: 'Password to protect it', type: 'password' },
      { key: 'years', label: 'Valid for (years)', type: 'number', value: 5, min: 1, max: 30 },
    ], 'Create', 'This proves a signed file has not changed. Others can only trust that it is really you if they already trust this ID. For legal use, get one from a certificate authority.');
    if (!f) return;
    if (!String(f.name).trim() || !String(f.password)) { toast('Enter a name and a password.', 'info'); return; }
    const name = `${String(f.name).trim().replace(/[^\p{L}\p{N} _-]/gu, '') || 'digital-id'}.p12`;
    await this.exportFile(name, [{ description: 'Digital ID', accept: { 'application/x-pkcs12': ['.p12'] } }], 'Creating your digital ID', async p => {
      p.set(0.3, 'This takes a few seconds…');
      return createDigitalId(String(f.name).trim(), String(f.email).trim(), String(f.password), +f.years || 5);
    });
  }

  async removePassword() {
    const s = this.session;
    if (!s) return;
    if (!this.savedPassword()) { toast('This document does not need a password to open.', 'info'); return; }
    await this.exportFile(`${baseName(s.name)}-unlocked.pdf`, PDF_TYPES, 'Removing password', async p =>
      (await buildFile(s, { removePassword: true }, s.pages, x => p.set(x, 'Building the file…'))).blob);
  }

  async cleanMetadata() {
    const s = this.session;
    if (!s) return;
    await this.exportFile(`${baseName(s.name)}-clean.pdf`, PDF_TYPES, 'Cleaning', async p =>
      (await buildFile(s, { stripMetadata: true }, s.pages, x => p.set(x, 'Building the file…'))).blob);
  }

  async propertiesDialog() {
    const s = this.session;
    if (!s) return;
    const src = [...s.sources.values()][0];
    let info: Record<string, unknown> = {};
    try { info = ((await src?.pdf.getMetadata())?.info ?? {}) as Record<string, unknown>; } catch { /* Shown as empty. */ }
    const size = [...s.sources.values()].reduce((n, x) => n + x.blob.size, 0);
    const f = await formDialog('Document properties', [
      { key: 'title', label: 'Title', type: 'text', value: String(s.pendingOptions.metadata?.title ?? info.Title ?? '') },
      { key: 'author', label: 'Author', type: 'text', value: String(s.pendingOptions.metadata?.author ?? info.Author ?? '') },
      { key: 'subject', label: 'Subject', type: 'text', value: String(s.pendingOptions.metadata?.subject ?? info.Subject ?? '') },
      { key: 'keywords', label: 'Keywords', type: 'text', value: String(s.pendingOptions.metadata?.keywords ?? info.Keywords ?? '') },
    ], 'Keep changes', `${s.pages.length} pages. File size ${formatSize(size)}. PDF version ${info.PDFFormatVersion ?? 'unknown'}. Made by ${info.Producer ?? 'unknown'}. Changes apply on the next save.`);
    if (!f) return;
    s.pendingOptions.metadata = { title: String(f.title), author: String(f.author), subject: String(f.subject), keywords: String(f.keywords) };
    s.markDirty();
  }

  /**
   * Flattens just these objects: each is drawn into its page when the file is saved, and from now
   * on cannot be chosen or moved. One undo step brings them all back.
   */
  flattenObjects(groups: { page: PageRef; annots: Annot[] }[]) {
    const s = this.session;
    if (!s) return 0;
    const changes = groups.flatMap(g => g.annots.filter(canFlatten).map(before => ({ page: g.page, before, after: { ...before, flat: true } as Annot })));
    if (!changes.length) { toast('Links, form fields, pinned files and redaction marks cannot be flattened this way.', 'info'); return 0; }
    s.replaceAcross(changes, changes.length > 1 ? `Flatten ${changes.length} objects` : 'Flatten');
    this.viewer.select(null);
    this.onSelection();
    toast(`${changes.length === 1 ? 'Flattened. It becomes' : `${changes.length} objects flattened. They become`} part of the page when you save. Ctrl+Z undoes it.`, 'ok', 5000);
    return changes.length;
  }

  /** Flatten by type, such as only ink or only arrows, on this page or on every page. */
  async flattenSomeDialog() {
    const s = this.session;
    if (!s) return;
    // Annotations already in the file are only read for pages that were shown, so read them all first.
    if (s.pages.some(p => !p.ghostsLoaded && p.source)) {
      await this.withProgress('Reading the annotations', async p => {
        for (let i = 0; i < s.pages.length; i++) {
          if (p.cancelled()) return;
          const page = s.pages[i];
          if (page.ghostsLoaded || !page.source) continue;
          try { const pdfPage = await s.pdfPage(page); if (pdfPage) await loadGhosts(s, page, pdfPage); } catch { /* A damaged page is skipped. */ }
          if (i % 10 === 0) p.set(i / s.pages.length, `Page ${i + 1} of ${s.pages.length}`);
        }
      });
    }
    if (this.session !== s) return;
    const current = s.pages[this.viewer.current] ?? s.pages[0];
    const count = (kinds: readonly Kind[], all: boolean) =>
      (all ? s.pages : [current]).reduce((n, p) => n + p.annots.filter(a => canFlatten(a) && kinds.includes(a.kind)).length, 0);
    const f = await formDialog('Flatten some objects', [
      { key: 'scope', label: 'Where', type: 'select', value: 'page', options: [{ value: 'page', label: `This page (page ${s.pages.indexOf(current) + 1})` }, { value: 'all', label: 'Every page' }] },
      ...FLATTEN_GROUPS.map(g => ({ key: g.key, label: `${g.label}: ${count(g.kinds, false)} on this page, ${count(g.kinds, true)} in all`, type: 'check' as const, value: false })),
    ], 'Flatten', 'Flattened objects are drawn into the page when you save, so they can no longer be moved, changed or deleted. Everything else stays editable. Ctrl+Z undoes it before saving.');
    if (!f || this.session !== s) return;
    const kinds = new Set<Kind>(FLATTEN_GROUPS.filter(g => f[g.key]).flatMap(g => [...g.kinds]));
    if (!kinds.size) { toast('Tick at least one kind of object to flatten.', 'info'); return; }
    const pages = f.scope === 'all' ? s.pages : [current];
    const groups = pages.map(page => ({ page, annots: page.annots.filter(a => kinds.has(a.kind)) })).filter(g => g.annots.length);
    if (!groups.length) { toast('Nothing of those kinds to flatten there.', 'info'); return; }
    this.flattenObjects(groups);
  }

  async flatten(annots: boolean, forms: boolean) {
    const s = this.session;
    if (!s) return;
    await this.exportFile(`${baseName(s.name)}-flat.pdf`, PDF_TYPES, 'Flattening', async p =>
      (await buildFile(s, { flattenAnnots: annots, flattenForms: forms }, s.pages, x => p.set(x, 'Building the file…'))).blob);
  }

  // ---- Convert ----

  /** The document as it would be saved, opened just long enough for the job. */
  private async withBuilt<T>(p: ProgressHandle, fn: (pdf: import('./core/engine').PDFDocumentProxy) => Promise<T>): Promise<T> {
    const s = this.session!;
    await this.tools.settle();
    const { blob } = await buildFile(s, {}, s.pages, x => p.set(x * 0.2, 'Preparing…'));
    return withSavedPdf(blob, this.savedPassword(), fn);
  }

  private tick(p: ProgressHandle): Progress {
    return (f, t) => { p.set(0.2 + f * 0.8, t); return !p.cancelled(); };
  }

  async exportAs(kind: 'txt' | 'html' | 'docx' | 'xlsx' | 'pptx') {
    const s = this.session;
    if (!s) return;
    const base = baseName(s.name);
    const meta = {
      txt: { d: 'Text', m: 'text/plain' }, html: { d: 'Web page', m: 'text/html' },
      docx: { d: 'Word document', m: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      xlsx: { d: 'Excel workbook', m: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      pptx: { d: 'PowerPoint', m: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    }[kind];
    await this.exportFile(`${base}.${kind}`, [{ description: meta.d, accept: { [meta.m]: [`.${kind}`] } }], `Converting to ${meta.d}`, p => this.withBuilt(p, pdf => {
      const t = this.tick(p);
      if (kind === 'txt') return exportText(pdf, t);
      if (kind === 'html') return exportHtml(pdf, base, t);
      if (kind === 'docx') return exportDocx(pdf, t);
      if (kind === 'xlsx') return exportXlsx(pdf, t);
      return exportPptx(pdf, t);
    }));
  }

  async exportImagesDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Export as images', [
      { key: 'format', label: 'Format', type: 'select', value: 'png', options: [{ value: 'png', label: 'PNG (sharpest)' }, { value: 'jpg', label: 'JPG (smallest)' }] },
      { key: 'dpi', label: 'Quality', type: 'select', value: '150', options: [{ value: '96', label: 'Screen (96 dpi)' }, { value: '150', label: 'Good (150 dpi)' }, { value: '300', label: 'Print (300 dpi)' }] },
    ], 'Export');
    if (!f) return;
    const base = baseName(s.name), fmt = f.format as 'png' | 'jpg';
    const single = s.pages.length === 1;
    const name = single ? `${base}.${fmt}` : `${base}-images.zip`;
    const type = single ? [{ description: fmt.toUpperCase(), accept: { [fmt === 'png' ? 'image/png' : 'image/jpeg']: [`.${fmt}`] } }] : [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }];
    await this.exportFile(name, type, 'Exporting images', async p => (await this.withBuilt(p, pdf => exportImages(pdf, base, +f.dpi, fmt, this.tick(p)))).blob);
  }

  async compressDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('Compress', [
      { key: 'level', label: 'Level', type: 'select', value: 'smart', options: [{ value: 'smart', label: 'Smart: pictures look the same' }, { value: 'light', label: 'Light: slightly softer pictures' }, { value: 'medium', label: 'Medium: softer pictures, smaller file' }, { value: 'strong', label: 'Strong: smallest file' }] },
    ], 'Compress', 'Shrinks pictures inside the PDF, removes unused data and saves a copy. Text stays sharp. Smart finds the smallest form for each picture that still looks the same, and leaves a picture as it is when there is none. It takes longer.');
    if (!f) return;
    const levels: Record<string, NonNullable<BuildOptions['compress']>> = { smart: { smart: true }, light: { quality: 0.85, maxSide: 2600 }, medium: { quality: 0.72, maxSide: 1800 }, strong: { quality: 0.55, maxSide: 1200 } };
    const before = [...s.sources.values()].reduce((n, x) => n + x.blob.size, 0);
    let after = 0;
    const ok = await this.exportFile(`${baseName(s.name)}-compressed.pdf`, PDF_TYPES, 'Compressing', async p => {
      const { blob } = await buildFile(s, { compress: levels[String(f.level)] }, s.pages, x => p.set(x, 'Working…'));
      after = blob.size;
      return blob;
    });
    if (ok && f.level === 'smart' && after > before * 0.98) toast('Saved a copy, but it is about the same size: the pictures in this file cannot get smaller without a visible change.', 'info', 7000);
    else if (ok && before) toast(`${formatSize(before)} → ${formatSize(after)} (${Math.max(0, Math.round((1 - after / before) * 100))}% smaller).`, 'ok', 6000);
  }

  async ocrDialog() {
    const s = this.session;
    if (!s) return;
    const f = await formDialog('OCR: make pages searchable', [
      { key: 'range', label: 'Pages', type: 'text', value: String(this.viewer.current + 1), hint: `For example 1-3, or leave empty for all ${s.pages.length} pages.` },
      { key: 'lang', label: 'Language', type: 'select', value: 'eng', options: [
        { value: 'eng', label: 'English' }, { value: 'ara', label: 'Arabic' }, { value: 'ara+eng', label: 'Arabic and English' },
        { value: 'fra', label: 'French' }, { value: 'deu', label: 'German' }, { value: 'spa', label: 'Spanish' },
      ] },
    ], 'Start', 'Words are found in Search straight away and saved as invisible text. It takes a few seconds a page.');
    if (!f) return;
    const pages = this.rangePages(String(f.range));
    if (!pages.length) return;
    const result = await this.withProgress('OCR', p => runOcr(s, pages, String(f.lang), (x, t) => { p.set(x, t); return !p.cancelled(); }));
    if (result) toast(`Read ${result.words.toLocaleString()} words on ${result.pages} page${result.pages > 1 ? 's' : ''}. Save to keep them.`, 'ok', 6000);
  }

  async compareDialog() {
    const s = this.session;
    if (!s) return;
    const [other] = await pickFiles('.pdf');
    if (!other) return;
    const mine = await this.withProgress('Preparing', async p => (await buildFile(s, {}, s.pages, x => p.set(x, 'Preparing…'))).blob);
    if (mine) await compareFiles(mine, s.name, other, other.name);
  }

  exportXfdfCmd() {
    const s = this.session;
    if (!s) return;
    downloadBlob(new Blob([exportXfdf(s)], { type: 'application/vnd.adobe.xfdf' }), `${baseName(s.name)}.xfdf`);
  }

  async importXfdfCmd() {
    const s = this.session;
    if (!s) return;
    const [f] = await pickFiles('.xfdf,.xml');
    if (!f) return;
    const n = importXfdf(s, await f.text());
    toast(n ? `Imported ${n} annotation${n > 1 ? 's' : ''}.` : 'No annotations were found in that file.', n ? 'ok' : 'info');
  }

  async print() {
    const s = this.session;
    if (!s) return;
    await this.withProgress('Preparing to print', p => this.withBuilt(p, pdf => printPdf(pdf, this.tick(p))));
  }

  // ---- Reading ----

  async reflow() {
    const s = this.session;
    if (!s) return;
    const body = h('div', { class: 'reflow', dir: 'auto' });
    let size = 16;
    const setSize = () => { body.style.fontSize = `${size}px`; };
    setSize();
    let next = this.viewer.current;
    const more = h('button', { class: 'btn small', onclick: safe(() => loadMore(), 'Reading') }, 'Load more pages');
    const loadMore = async () => {
      for (let n = 0; n < 5 && next < s.pages.length; n++, next++) {
        const page = s.pages[next];
        const src = page.source ? s.sources.get(page.source) : null;
        if (!src) continue;
        const lines = await linesOf(src.pdf, page.index);
        const sizes = lines.map(l => Math.round(l.size)).sort((a, b) => a - b);
        const bodySize = sizes[Math.floor(sizes.length / 2)] ?? 11;
        for (const p of toParagraphs(lines, next, bodySize)) body.append(p.heading ? h('h3', { dir: 'auto' }, p.text) : h('p', { dir: 'auto' }, p.text));
        body.append(h('hr'));
      }
      more.hidden = next >= s.pages.length;
    };
    await loadMore();
    if (!body.textContent?.trim()) body.append(h('p', null, 'No text was found. Run OCR first if these pages are scanned.'));
    await openDialog('Reflow', h('div', null,
      h('div', { class: 'reflow-bar' },
        h('button', { class: 'btn small', onclick: () => { size = Math.max(11, size - 1); setSize(); } }, 'A−'),
        h('button', { class: 'btn small', onclick: () => { size = Math.min(34, size + 1); setSize(); } }, 'A+'),
        more),
      body), [{ label: 'Close', value: true, primary: true }], true, undefined, true);
  }

  /** Reads from selected text, a chosen spot, or the top of this page; pressed again, it stops. */
  async readAloud(spot?: PageSpot) {
    const s = this.session;
    if (!s) return;
    if (!('speechSynthesis' in window)) { toast('Read aloud is not available on this PC.', 'info'); return; }
    if (this.speech.on && !spot) { this.stopReading(); return; }
    const from = spot ?? this.selectionSpot();
    const page = from?.page ?? s.pages[this.viewer.current];
    if (!page) return;
    // The sentence under the spot, or else the nearest one below it.
    const pick = from && ((list: { boxes: Box[] }[]) => {
      const [x, y] = from.point;
      const gap = (b: Box) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1) * 3);
      const far = list.map(p => Math.min(...p.boxes.map(gap)));
      return far.indexOf(Math.min(...far));
    });
    await this.speech.read({ pages: () => s.pages, pdfOf: p => (p.source ? s.sources.get(p.source)?.pdf : null) ?? null }, page, pick);
  }

  /** Where the selected text starts on its page. */
  private selectionSpot(): PageSpot | undefined {
    const sel = window.getSelection(), session = this.session;
    if (!session || !sel?.rangeCount || sel.isCollapsed || !this.viewer.scroller.contains(sel.anchorNode)) return;
    const r = [...sel.getRangeAt(0).getClientRects()].find(b => b.width > 1 && b.height > 1);
    if (!r) return;
    for (const v of this.viewer.views.values()) {
      const box = v.el.getBoundingClientRect(), x = r.left + 2, y = r.top + r.height / 2;
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return { session, page: v.page, point: toPdf(v.vp, x - box.left, y - box.top) };
    }
  }

  /** Stops Read aloud at once, including a reading still waiting for its page text. */
  stopReading() { this.speech.stop(); }

  /** Marks the sentence being read and keeps it in view, unless the reader has scrolled away to look at something else. */
  private followReading(now: Passage | null, before: Passage | null, jumped: boolean) {
    const view = this.viewer.scroller.getBoundingClientRect();
    const place = (p: Passage) => {
      const v = this.viewer.views.get(p.page.id);
      if (!v || !p.boxes.length) return null;
      const top = v.el.getBoundingClientRect().top, ys = p.boxes.flatMap(b => [toScreen(v.vp, b.x0, b.y0)[1], toScreen(v.vp, b.x1, b.y1)[1]]);
      return { top: top + Math.min(...ys), bottom: top + Math.max(...ys) };
    };
    const last = before && place(before);
    const watching = jumped || !before || (!!last && last.bottom > view.top && last.top < view.bottom);
    this.redrawMatches();
    if (!now || !watching || !this.session) return;
    const at = place(now);
    if (at) {
      if (at.top < view.top + 50 || at.bottom > view.bottom - Math.min(140, view.height * 0.25)) this.viewer.scroller.scrollBy({ top: at.top - view.top - view.height * 0.28, behavior: 'smooth' });
      return;
    }
    const vp = viewportFor(now.page, this.viewer.scale);
    const top = now.boxes.length ? Math.min(...now.boxes.flatMap(b => [toScreen(vp, b.x0, b.y0)[1], toScreen(vp, b.x1, b.y1)[1]])) : 0;
    this.viewer.goTo(this.session.indexOfPage(now.page), Math.max(0, top - view.height * 0.28));
  }

  // ---- Search highlights ----

  private drawMatchesOn(v: PageView) {
    const search = this.panels.search;
    const list = search.matchesFor(v.page.id);
    const cur = search.matches[search.current];
    const spoken = this.speech.reader.current;
    const reading = spoken?.page.id !== v.page.id ? [] : spoken.boxes.map(b => {
      const p0 = toScreen(v.vp, b.x0, b.y0), p1 = toScreen(v.vp, b.x1, b.y1);
      return h('div', { class: 'reading-now', style: {
        left: `${Math.min(p0[0], p1[0]) - 2}px`, top: `${Math.min(p0[1], p1[1])}px`,
        width: `${Math.abs(p1[0] - p0[0]) + 4}px`, height: `${Math.abs(p1[1] - p0[1])}px`,
      } });
    });
    v.matches.replaceChildren(...reading, ...list.flatMap(m => m.boxes.map(b => {
      const p0 = toScreen(v.vp, b.x, b.y), p1 = toScreen(v.vp, b.x + b.w, b.y + b.h);
      return h('div', {
        class: `match${m === cur ? ' current' : ''}`,
        style: {
          left: `${Math.min(p0[0], p1[0])}px`, top: `${Math.min(p0[1], p1[1])}px`,
          width: `${Math.abs(p1[0] - p0[0])}px`, height: `${Math.abs(p1[1] - p0[1])}px`,
        },
      });
    })));
  }

  redrawMatches() { for (const v of this.viewer.views.values()) this.drawMatchesOn(v); }

  redrawAllPages() {
    for (const v of this.viewer.views.values()) v.needsRender = true;
    this.viewer.schedule();
  }

  // ---- Start screen and recovery ----

  /** Draws the Home screen when it is showing. */
  private async drawStart() {
    if (this.startEl.hidden) return;
    await this.home.draw();
  }

  toggleHome() { if (this.showingHome) this.hideHome(); else { this.showingHome = true; this.refresh(); void this.drawStart(); } }

  hideHome() { if (this.showingHome) { this.showingHome = false; this.refresh(); } }

  /** Right-click on a document tab. */
  private tabMenu(e: MouseEvent, s: Session) {
    const siblings = this.sessions.filter(item => (this.paneOf.get(item) ?? 0) === (this.paneOf.get(s) ?? 0));
    showMenu(e.clientX, e.clientY, [
      { label: this.splitView ? 'Move to other pane' : 'Open beside', icon: 'compareHold', run: () => this.moveSessionToPane(s, (this.paneOf.get(s) ?? 0) === 0 ? 1 : 0) },
      { label: 'Reload from disk', icon: 'rotR', run: () => this.reloadFromDisk(s) },
      { label: 'Copy file path', icon: 'copy', run: () => this.copyFilePath(s) },
      { label: 'Add to collection…', icon: 'folder', run: () => this.addToCollection(s) },
      s.collectionId ? { label: 'Remove from group', icon: 'folder', run: () => this.moveToCollection(s, null) } : null,
      { label: 'Close', icon: 'close', key: keyLabel('close-tab'), run: () => this.closeSession(s) },
      siblings.length > 1 ? { label: 'Close the others', icon: 'close', run: () => this.closeTabs(siblings.filter(o => o !== s)) } : null,
      siblings.indexOf(s) < siblings.length - 1 ? { label: 'Close tabs to the right', icon: 'close', run: () => this.closeTabs(siblings.slice(siblings.indexOf(s) + 1)) } : null,
      null, {label:this.splitView?'Close all on this side':'Close all',icon:'close',run:()=>this.closeTabs(siblings)},
    ]);
  }

  private scheduleWorkspace() {
    if (this.restoringWorkspace || this.exiting) return;
    clearTimeout(this.workspaceTimer);
    this.workspaceTimer = window.setTimeout(() => { void this.persistWorkspace(); }, 200);
  }

  async persistWorkspace() {
    if (this.restoringWorkspace || this.exiting) return;
    clearTimeout(this.workspaceTimer);
    const tabs = this.sessions.filter(s => s.handle);
    const state: Workspace = {
      tabs: tabs.map(s => {
        const pane = this.paneOf.get(s) ?? 0, viewer = this.panes[pane].viewer;
        return { handle: s.handle!, pane, view: viewer.session === s ? viewer.viewState() : this.tabViewStates.get(s) };
      }),
      selected: [tabs.indexOf(this.panes[0].session!), tabs.indexOf(this.panes[1]?.session!)],
      activePane: this.activePane, split: this.splitView,
    };
    this.workspaceWrites = this.workspaceWrites.catch(() => {}).then(() => writeWorkspace(state)).catch(err => console.warn('Last session', err));
    await this.workspaceWrites;
  }

  /** First start after updating from a version that did not save the session: older versions put every
   *  tab in Recently closed when the window closed, so the files closed together last are that session. */
  private async lastExitTabs(): Promise<Workspace | null> {
    const closed = (await listClosed().catch(() => [] as ClosedFile[])).filter(c => c.handle);
    const burst: ClosedFile[] = [];
    for (const c of closed) {
      if (burst.length && burst[burst.length - 1].closedAt - c.closedAt > 60_000) break;
      burst.push(c);
    }
    if (!burst.length) return null;
    burst.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return { tabs: burst.map(c => ({ handle: c.handle!, pane: 0 })), selected: [0, -1], activePane: 0, split: false };
  }

  async restoreWorkspace() {
    if (!getSettings().reopenSession) return;
    const state = (await readWorkspace()) ?? await this.lastExitTabs();
    if (!state?.tabs?.length) return;
    if (state.split && !this.splitView) this.toggleSplitView();
    const opened = new Map<number, Session>();
    let skipped = 0, slow = 0; const initial = this.session;
    for (const [i, tab] of state.tabs.entries()) {
      try {
        const handle = await readableHandle(tab.handle, true);
        if (!handle) { skipped++; continue; }
        const s = await this.openPdfBlob(await handle.getFile(), handle.name, handle, state.split ? tab.pane : 0, true, done => {
          if (done) { if (tab.view && getSettings().reopenAtLastPage) this.tabViewStates.set(done, tab.view); this.drawTabs(); }
          else toast(`“${handle.name}” could not be reopened.`, 'info');
        });
        if (!s) { if (this.lastOpenLate) slow++; else skipped++; continue; }
        opened.set(i, s);
        if (tab.view && getSettings().reopenAtLastPage) this.tabViewStates.set(s, tab.view);
      } catch { skipped++; }
    }
    const order = [...opened.values()];
    this.sessions = [...order, ...this.sessions.filter(s => !order.includes(s))];
    const userOpened = this.session !== initial;
    if (skipped) toast(`${skipped} file${skipped===1 ? "" : "s"} could not be reopened.`, "info");
    if (slow) toast(`${slow} large file${slow===1 ? " is" : "s are"} still opening; ${slow===1 ? "its tab appears" : "their tabs appear"} when ready.`, "info");
    if (userOpened) { this.drawTabs(); this.refresh(); return; }
    for (const index of state.selected) { const s = opened.get(index); if (s) this.activate(s); }
    this.focusPane(state.activePane === 1 && this.splitView ? 1 : 0);
    this.drawTabs(); this.refresh();
  }

  /** The file on disk a tab came from: its handle, or the dropped or pasted file itself. Never a generated or converted one. */
  private diskFile(s: Session): FileSystemFileHandle | File | null {
    if (s.handle) return s.handle;
    if (s.reloadHandle) return s.reloadHandle;
    const first = [...s.sources.values()][0];
    return first?.blob instanceof File && first.name === s.name ? first.blob : null;
  }

  /** Puts the full path of the tab's file on the clipboard. */
  async copyFilePath(s = this.session) {
    if (!s) return;
    const of = this.diskFile(s);
    if (!of) { toast(`“${s.name}” is not on disk yet. Save it first.`, 'info', 5000); return; }
    let r = of instanceof File ? await locateFile(of) : await locateHandle(of);
    // Opened before PDFy kept locations: the user points at the same file once.
    if (r.error === 'unknown' && !(of instanceof File)) {
      toast(`Meletiq PDF does not know where “${s.name}” is yet. Choose that same file once in the window that opens.`, 'info', 7000);
      r = await confirmSameFile(of);
    }
    if (r.error === 'cancelled') return;
    if (!r.ok || !r.path) { toast(locationProblem(r, s.name), r.error === 'unsupported' ? 'info' : 'error', 6000); return; }
    try { await navigator.clipboard.writeText(r.path); }
    catch {
      // Right after a file window closes the page may not have focus back yet.
      window.focus();
      await new Promise(done => setTimeout(done, 100));
      try { await navigator.clipboard.writeText(r.path); }
      catch { toast(`The path could not be copied. It is: ${r.path}`, 'error', 10000); return; }
    }
    toast(`Copied: ${r.path}`, 'ok');
  }

  /** Reads the tab's file again, for changes another program made. Clicking again while it runs does nothing more. */
  reloadFromDisk(s = this.session): Promise<void> {
    if (!s) return Promise.resolve();
    const current = this.reloads.get(s);
    if (current) return current;
    const job = this.reloadOnce(s).catch(err => reportError('Reloading', err)).finally(() => this.reloads.delete(s));
    this.reloads.set(s, job);
    return job;
  }

  private async reloadOnce(s: Session) {
    await this.settleSession(s);
    await this.styleChanges;
    await this.saves.get(s)?.promise;
    await this.settleSession(s);
    if (!this.sessions.includes(s) || this.closing.has(s)) return;
    const originalHandle = s.handle, originalName = s.name;
    let handle = s.handle ?? s.reloadHandle;
    if (!handle) {
      const of = this.diskFile(s);
      if (!(of instanceof File)) { toast(`“${s.name}” has no file on disk to reload from. Save it first.`, 'info', 5000); return; }
      // A dropped or pasted file: the Windows app finds it and hands back a handle to read it again.
      const r = await locateFile(of);
      if (!r.ok || !r.handle) { toast(locationProblem(r, s.name), r.error === 'unsupported' ? 'info' : 'error', 6000); return; }
      handle = r.handle;
    }
    if (s.dirty && !await confirmDialog(`Reload “${s.name}”?`, 'Your unsaved changes to this document will be lost, and Undo starts afresh.', 'Reload', true)) return;
    const revision = s.revision;
    const allowed = await readableHandle(handle);
    if (!allowed) { toast(`File access was not granted for “${s.name}”. The tab was left as it was.`, 'info'); return; }
    handle = allowed;
    let file: File;
    try { file = await handle.getFile(); }
    catch { toast(`“${s.name}” could not be read. It may have been moved or deleted.`, 'error'); return; }
    // A separate document, so opening the same file again is not mistaken for the open tab.
    const fresh = new Session(s.name);
    try {
      this.setStatus(`Reloading ${s.name}…`);
      fresh.pages = await fresh.addSource(file, file.name, retry => askPassword(s.name, retry));
      await this.importBookmarks(fresh);
    } catch (err) {
      await fresh.close();
      if (!(err instanceof PdfOpenError && err.kind === 'password-cancelled')) await alertDialog('Could not reload', `${s.name}\n\n${(err as Error).message}`);
      return;
    } finally {
      this.setStatus('');
    }
    await this.settleSession(s);
    await this.styleChanges;
    let sameFile = false;
    try {
      const now = await handle.getFile();
      sameFile = now.lastModified === file.lastModified && now.size === file.size;
    } catch { /* A moved or changed backing file must not replace the working document. */ }
    // Closed, saved, moved or edited meanwhile: the tab keeps what it has.
    const i = this.sessions.indexOf(s);
    if (i < 0 || this.closing.has(s) || this.saves.has(s) || s.revision !== revision || s.handle !== originalHandle || s.name !== originalName || !sameFile) {
      await fresh.close();
      if (i >= 0) toast(`“${s.name}” changed while reloading, so it was left as it was.`, 'info');
      return;
    }
    rememberHandle(file, handle);
    fresh.handle = originalHandle ? handle : null;
    fresh.reloadHandle = originalHandle ? null : handle;
    fresh.tabOrder = s.tabOrder;
    fresh.collectionId = s.collectionId;
    const paneIndex = this.paneOf.get(s) ?? 0;
    this.paneOf.set(fresh, paneIndex);
    this.sessions[i] = fresh;
    this.unlisten(s);
    this.listen(fresh);
    if (this.session === s) {
      const page = this.viewer.current;
      this.activate(fresh);
      this.viewer.goTo(Math.min(page, fresh.pages.length - 1));
    } else {
      const pane = this.panes[paneIndex];
      if (pane.session === s) { const page = pane.viewer.current; pane.session = fresh; pane.viewer.attach(fresh); pane.viewer.goTo(Math.min(page, fresh.pages.length - 1)); }
      this.drawTabs();
    }
    await s.close();
    void addRecent(fresh.name, handle, fresh.pages.length);
    toast(`Reloaded ${fresh.name}.`, 'ok');
  }

  /** Puts the document into one or more collections on the Home screen. */
  async addToCollection(s = this.session) {
    if (!s) return;
    if (!s.handle) { toast('Save the document first. A collection keeps a link to the file on disk.', 'info', 5000); return; }
    const collection = await this.home.chooseCollectionFor({ name: s.name, handle: s.handle });
    if (collection !== undefined) {
      s.collectionId = collection;
      if (collection) this.ungroupedTabs.delete(s); else this.ungroupedTabs.add(s);
      await this.collectionsChanged();
    }
  }

  /** Open a library selection A–Z; failures stay available for retry. */
  async openLibraryFiles(files: HomeFile[]): Promise<string[]> {
    if (!files.length) return [];
    const paneIndex = this.activePane;
    await this.orderWrites;
    const entries = [...files].sort((a, b) => byName.compare(a.name, b.name));
    const collection = entries[0]?.collection;
    // Ask for every stored file's access first, while the click that started this still counts.
    const allowed = new Set<HomeFile>();
    for (const entry of entries) {
      const handle = entry.handle;
      if (!handle) continue;
      try {
        const readable = await readableHandle(handle);
        if (readable) { entry.handle = readable; allowed.add(entry); }
      } catch { /* Counted as failed below; the entry is kept. */ }
    }
    const located = new Map<string, { file: File; handle: FileSystemFileHandle | null }>();
    if (entries.some(file => !file.handle)) {
      try {
        if (window.showOpenFilePicker) {
          const handles = await window.showOpenFilePicker({ multiple: true, types: PDF_TYPES });
          for (const handle of handles) {
            try { const file = await handle.getFile(); located.set(file.name, { file, handle }); }
            catch { /* Other selected files can still open. */ }
          }
        } else {
          for (const file of await pickFiles('.pdf', true)) located.set(file.name, { file, handle: null });
        }
      } catch (error) { if ((error as Error).name === 'AbortError') return []; throw error; }
    }
    const ids: string[] = [], opened: Session[] = [], failed: string[] = [];
    for (const entry of entries) {
      try {
        if (entry.handle && !allowed.has(entry)) { failed.push(entry.name); continue; }
        const found = entry.handle ? { file: await entry.handle.getFile(), handle: entry.handle } : located.get(entry.name);
        if (!found) { failed.push(entry.name); continue; }
        let session: Session | null | undefined;
        if (entry.closed) session = await this.reopenClosedFile(entry.closed, found, paneIndex);
        else {
          if (found.handle) rememberHandle(found.file, found.handle);
          session = await this.openPdfBlob(found.file, found.file.name, found.handle, paneIndex);
        }
        if (session) { ids.push(entry.id); if (!opened.includes(session)) opened.push(session); }
        else failed.push(entry.name);
      } catch { failed.push(entry.name); }
    }
    // Reuse already-open documents; a tab closed while later files loaded stays closed.
    const live = opened.filter(s => this.sessions.includes(s));
    if (live.length) {
      if (collection) {
        for (const s of live) { s.collectionId = collection; this.ungroupedTabs.delete(s); }
        const group = this.tabGroups.get(collection);
        if (group) { group.collapsed = false; void updateCollection(group); }
      }
      this.sortOpenedTabs(); this.drawTabs();
    }
    if (failed.length) toast(`Could not open ${failed.slice(0, 3).map(name => `“${name}”`).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}. Their entries were kept.`, 'error', 6000);
    return ids;
  }

  /** Opens the document closed most recently, at the page it was on. */
  async reopenClosed() {
    const paneIndex = this.activePane;
    const [last] = await listClosed();
    if (!last) { toast('No recently closed documents.', 'info'); return; }
    await this.reopenClosedFile(last, undefined, paneIndex);
  }

  /** A closed entry stays in the list until its document has actually opened. */
  async reopenClosedFile(last: ClosedFile, located?: { file: File; handle: FileSystemFileHandle | null }, paneIndex = this.activePane) {
    let handle = last.handle;
    let file: File;
    if (located) { file = located.file; handle = located.handle; }
    else if (!handle) {
      toast(`Choose “${last.name}” to reopen it.`, 'info');
      try {
        if (window.showOpenFilePicker) {
          [handle] = await window.showOpenFilePicker({ multiple: false, types: PDF_TYPES });
          if (!handle) return;
          file = await handle.getFile();
        } else {
          [file] = await pickFiles('.pdf', false);
          if (!file) return;
        }
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
        throw error;
      }
      if (file.name !== last.name) { toast(`Choose “${last.name}” to reopen this entry.`, 'info'); return; }
    } else {
      const allowed = await readableHandle(handle);
      if (!allowed) { toast(`File access was not granted for “${last.name}”. Its history entry is still available.`, 'info'); return; }
      handle = allowed;
      try { file = await handle.getFile(); }
      catch { toast(`“${last.name}” could not be opened. It may have moved or been deleted.`, 'error'); return; }
    }
    if (handle) rememberHandle(file, handle);
    this.hideHome();
    const opened = await this.openPdfBlob(file, last.name, handle, paneIndex);
    if (!opened) return;
    this.viewer.goTo(Math.min(last.page, opened.pages.length - 1));
    await removeClosed(last.id);
    return opened;
  }

  private async checkRecovery() {
    const journals = await listJournals();
    if (!journals.length) return;
    const ok = await openDialog('Recover your work?',
      h('div', null, h('p', null, 'Meletiq PDF did not close normally. These documents have unsaved changes:'),
        h('ul', { class: 'plain-list' }, ...journals.map(j => h('li', null, j.name)))),
      [{ label: 'Discard', value: false }, { label: 'Recover', value: true, primary: true }], false);
    for (const j of journals) {
      if (!ok) { await dropJournal(j.id); continue; }
      try {
        await this.recover(j);
        await dropJournal(j.id);
      } catch (err) {
        // Keep the data, so it is offered again next time.
        reportError(`Recovering ${j.name}`, err);
      }
    }
  }

  private async recover(j: Journal) {
    const session = new Session(j.name);
    session.handle = j.handle;
    for (const attachment of j.attachments ?? []) {
      const blob = await loadAsset(attachment.asset);
      if (!blob) throw new Error(`The recovered attachment "${attachment.name}" could not be read.`);
      session.attachments.push({ name: attachment.name, blob });
    }
    session.ocrWords = new Map(j.ocrWords ?? []);
    session.pendingOptions = j.pendingOptions ?? {};
    const map = new Map<string, string>();
    const missing: string[] = [];
    for (const src of j.sources) {
      let blob: Blob | undefined;
      if (src.handle) {
        try {
          const ok = (await src.handle.queryPermission?.({ mode: 'read' })) === 'granted' || (await src.handle.requestPermission?.({ mode: 'read' })) === 'granted';
          if (ok) { blob = await src.handle.getFile(); rememberHandle(blob, src.handle); }
        } catch (err) { console.warn('Could not reach', src.name, err); }
      } else if (src.copy) {
        blob = await loadAsset(src.copy);
      }
      if (!blob) { missing.push(src.name); continue; }
      const before = new Set(session.sources.keys());
      await session.addSource(blob, src.name, retry => askPassword(src.name, retry));
      const id = [...session.sources.keys()].find(k => !before.has(k))!;
      map.set(src.id, id);
      const made = session.sources.get(id)!;
      if (src.forms) {
        const storage = made.pdf.annotationStorage as unknown as { setValue(k: string, v: unknown): void };
        for (const [k, v] of Object.entries(src.forms)) storage.setValue(k, v);
        made.formsEdited = true;
      }
    }
    const pages: PageRef[] = [];
    for (const p of j.pages) {
      const annots = await restoreAnnots(p.annots);
      const source = p.source ? map.get(p.source) ?? null : null;
      pages.push({ ...p, source, annots });
      // Existing annotations that had been edited or deleted must stay hidden from the engine.
      if (source) {
        const storage = session.sources.get(source)!.pdf.annotationStorage as unknown as { setValue(k: string, v: unknown): void };
        for (const id of p.removed) storage.setValue(id, { noView: true });
        for (const a of annots) if (a.importedFrom) storage.setValue(a.importedFrom, { noView: true });
      }
    }
    session.pages = pages;
    session.bookmarks = j.bookmarks;
    session.markDirty();
    this.add(session);
    if (missing.length) toast(`Could not find: ${missing.join(', ')}. Those pages are blank, and your edits on them were kept.`, 'error', 9000);
    else toast(`Recovered ${j.name}.`, 'ok');
    await saveJournal(session).catch(() => {});
  }
}

export const formatSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export { $, annotBounds, openPdf };
