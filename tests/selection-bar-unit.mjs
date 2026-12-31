// CLI tests for the bar with colours, thickness, angle and the rest for what is chosen: where it sits, what
// takes the place of the file name, and what goes under More. No browser: the real code, with the methods that
// fill and place the bar taken from app.ts, runs on a small stand-in for the page.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, Element, finish, fireWindow, press, store, test } from './fixtures/page.mjs';

const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => { const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`)) + 1; assert.ok(at, name); return source.slice(at, source.indexOf('\n  }\n', at) + 4); };
const shared = source.slice(source.indexOf('const COLOURS = '), source.indexOf('const TOOL_HINTS'));
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { headsOf } from './src/core/geometry.ts';
      import { canChange } from './src/core/objects.ts';
      import { canStack } from './src/core/stack.ts';
      import { getSettings, saveSettings } from './src/core/settings.ts';
      import { DASHABLE, ROUNDABLE } from './src/view/tools.ts';
      import { ARRANGE } from './src/view/diagram.ts';
      import { icon, h, reportError, safe } from './src/ui/dom.ts';
      import { ImageBar } from './src/ui/imagebar.ts';
      import { showMenu } from './src/ui/menu.ts';
      import { keyLabel } from './src/ui/shortcuts.ts';
      import { angleControl, barPlace, numberField, section, SelectionBar } from './src/ui/selectionbar.ts';
      const colourButton = (colour, pick, title) => h('button', { class: 'colour-btn', title, 'aria-label': title }), fontButton = () => h('button', { class: 'font-btn', 'aria-label': 'Choose a font' }, 'Sans');
      ${shared}
      export class App { ${['drawStyleBar', 'redrawStyleBar', 'placeStyleBar', 'styleSelection', 'mixedStyle', 'drawStyleBarInner', 'drawLook', 'fillControl', 'drawNoteBar', 'drawEquationBar', 'arrangeItems'].map(method).join('\n')} }
      export { ImageBar, SelectionBar, saveSettings, getSettings, h };`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'without-the-editors', setup(b) {
    b.onResolve({ filter: /\/(viewer|overlay|box|md-editor|autocorrect|fonts)$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'const none = () => {}; export { none as annotNode, none as frameAt, none as marksFor, none as guideNodes, none as holdNode, none as screenBox, none as turnNodes, none as fitMarkdown, none as createMarkdownEditor, none as attachAutocorrect, none as fontCss, none as blobUrl, none as boxForSave, none as isRichBox };' }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

// Every control in the bar is 100 wide, and the bar has as much room as a test gives it.
let room = 5000;
const wide = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth').get, inner = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth').get;
Object.defineProperty(Element.prototype, 'scrollWidth', { get() { return this.className.startsWith('style-bar') ? this.children.filter(c => !c.hidden && !c.classList.contains('style-rest')).length * 100 : wide.call(this); } });
Object.defineProperty(Element.prototype, 'clientWidth', { get() { return this.className.startsWith('style-bar') ? room : inner.call(this); } });

const el = (cls, ...kids) => { const e = new Element('div'); e.className = cls; e.append(...kids); return e; };
const shape = (id, kind, more = {}) => ({ id, kind, rect: [0, 0, 100, 50], color: '#d92d20', opacity: 1, width: 2, ...more });

/** A window with one document, and the app's own code for the bar. */
function open(place, annots = []) {
  store.clear();
  document.body.replaceChildren();
  if (place) store.set('pdfy.settings', JSON.stringify({ styleBar: place }));
  const app = new m.App(), stage = el('stage'), status = el('reading-status'), col = el('pane-col', el('tabstrip'), stage, status), win = el('win-buttons');
  Object.assign(app, {
    bar: new m.SelectionBar(), titleText: el('title-text'), titleGrab: el('title-grab'), session: { id: 's' }, startEl: el('start'), activePane: 0, mode: 'edit', paneCols: [col],
    // Keeping the page still is checked on the real viewer in canvas-unit.mjs.
    held: 0, panes: [{ el: stage, viewer: { keepStill: change => { app.held++; change(); } } }],
    imageBar: { parts: [el('seg'), el('ib-turn'), el('ib-btn')] }, study: { themeSelect: () => m.h('select', { 'aria-label': 'Theme' }) }, chosen: [],
    tools: {
      tool: 'hand', style: () => ({ color: '#d92d20', width: 1.5, opacity: 1, fill: null, fontSize: 12 }), together: () => ({ align: true, space: false, group: true, ungroup: false }),
      angle: () => (app.chosen.length ? { now: app.now ?? 0 } : null), turnTo: d => { app.now = ((d % 360) + 360) % 360; app.drawStyleBar(); }, straightenUp: () => { app.now = 0; app.drawStyleBar(); },
      // What these do on the page is checked in canvas-unit.mjs.
      showTurn: d => { app.previews.push(d); }, live: { active: false, check() {} },
    },
    previews: [], showStyle: patch => { app.previews.push(patch); },
    viewer: { selection: null, extra: new Set(), views: new Map(), selectedAnnots: () => (app.chosen.length ? { page: { id: 'p' }, annots: app.chosen } : null) },
    applyStyle: async patch => { app.applied = patch; app.drawStyleBar(); },
  });
  app.panes[0].tools = app.tools;
  app.styleBar = app.bar.el;
  app.startEl.hidden = true;
  app.titlebar = el('titlebar', el('brand'), app.titleText, el('title-grab'), app.titleGrab, win);
  document.body.append(app.titlebar, col);
  const choose = (...list) => { app.chosen = list; app.viewer.selection = list[0] ? { pageId: 'p', annotId: list[0].id } : null; app.viewer.extra = new Set(list.slice(1).map(a => a.id)); app.drawStyleBar(); };
  choose(...annots);
  return { app, bar: app.styleBar, stage, col, status, choose, styling: () => app.titlebar.classList.contains('styling'), bars: () => document.body.querySelectorAll('.style-bar').length };
}
const labels = bar => bar.children.filter(c => !c.hidden).map(c => c.textContent.trim() || c.className);
const list = (bar, name) => bar.querySelectorAll('select').find(s => s.attrs['aria-label'] === name);
const button = (bar, text) => bar.querySelectorAll('button').find(b => b.textContent.trim() === text || b.attrs['aria-label'] === text);

console.log('In the title bar');
await test('choosing an oval puts its controls where the file name was, and letting go brings the name back', () => {
  const w = open(undefined);
  assert.deepEqual([w.bar.parent, w.styling(), w.bar.classList.contains('quiet')], [w.app.titlebar, false, true]);
  w.choose(shape('o', 'ellipse'));
  assert.deepEqual([w.styling(), w.bar.classList.contains('quiet'), w.bars(), w.stage.querySelector('.style-bar')], [true, false, 1, null]);
  const names = w.app.titlebar.children.map(c => c.className.split(' ')[0]);
  assert.deepEqual(names, ['brand', 'title-text', 'title-grab', 'style-bar', 'title-grab', 'win-buttons'], 'room to move the window stays on both sides');
  const text = labels(w.bar).join(' | ');
  for (const part of ['Flatten', 'Order', 'Angle', 'Thickness', 'Opacity', 'Line', 'Fill']) assert.ok(text.includes(part), `${part} is missing from ${text}`);
  w.choose();
  assert.deepEqual([w.styling(), w.bar.classList.contains('quiet')], [false, true]);
});
await test('several objects, arrows, text and a drawing tool each bring what suits them, once', () => {
  const w = open(undefined, [shape('a', 'rect', { round: 4 }), shape('b', 'rect')]), has = (...parts) => { const all = labels(w.bar).join(' | '); for (const p of parts) assert.equal(all.split(p).length, 2, `${p} in ${all}`); };
  has('2 selected', 'Align', 'Group', 'Corners');
  assert.equal(button(w.bar, 'Ungroup'), undefined);
  w.choose(shape('l', 'arrow', { pts: [0, 0, 100, 50], tips: { end: 'bar' } }));
  has('Arrow', 'HeadTriangle');
  assert.equal(list(w.bar, 'Look of the arrowheads').children.find(o => o.attrs.selected).value, 'bar');
  w.choose(shape('t', 'text', { text: 'Hi', align: 'center' }));
  assert.equal(list(w.bar, 'Side the text keeps to').children.find(o => o.attrs.selected).value, 'center');
  w.choose();
  w.app.tools.tool = 'diamond';
  w.app.drawStyleBar();
  has('Thickness', 'Corners', 'Fill');
  assert.ok(w.styling() && !labels(w.bar).join().includes('Angle'));
});
await test('a picture brings its own controls instead of a second bar', () => {
  const w = open(undefined, [shape('i', 'image', { image: {} })]);
  assert.deepEqual(w.bar.children.filter(c => !c.hidden), w.app.imageBar.parts);
  const over = open('floating', [shape('i', 'image', { image: {} })]);
  assert.ok(over.bar.classList.contains('quiet'), 'over the page, pictures keep the bar beside them');
});
await test('the angle can be typed and put back, and Home brings the file name back', () => {
  const w = open(undefined, [shape('o', 'ellipse')]), box = () => w.bar.querySelector('.style-angle');
  const type = (text, focus) => { if (focus) box().focus(); box().value = text; box().fire('change'); return [w.app.now, box().value, button(w.bar, 'Put it upright').disabled]; };
  assert.equal(box().attrs.step ?? box().step, 'any', 'not only whole degrees');
  for (const focus of [false, true]) {
    assert.deepEqual(type('27', focus), [27, '27', false]);
    assert.deepEqual(type('133.25', focus), [133.25, '133.25', false]);
    assert.deepEqual(type('370', focus), [10, '10', false], 'shown as what it became');
    assert.deepEqual(type('', focus), [10, '10', false], 'nothing typed changes nothing');
    assert.deepEqual(type('0', focus), [0, '0', true]);
  }
  type('37.5');
  button(w.bar, 'Put it upright').click();
  assert.deepEqual([w.app.now, button(w.bar, 'Put it upright').disabled], [0, true]);
  w.app.startEl.hidden = false; w.app.drawStyleBar();
  assert.deepEqual([w.bar.hidden, w.styling()], [true, false]);
});

console.log('What each kind brings');
/** The name of each control in the bar, with | where a new group starts. */
const order = bar => bar.children.filter(c => !c.hidden).map(c => (c.classList.contains('group-start') ? '| ' : '') + (c.attrs['aria-label'] ?? (c.classList.contains('style-turn') ? 'Angle' : c.classList.contains('style-set') ? 'Fill' : c.textContent.trim().match(/^(Thickness|Opacity|Corners|Size|Arrow|Head|Line|Theme|Font|Side|On paste|Keep photos|Erase)|$/)[0] || c.textContent.trim()))).join(' ').trim();
const KINDS = {
  ellipse: 'Colour Fill | Thickness Line | Angle Opacity | Order Flatten',
  rect: 'Colour Fill | Thickness Corners Line | Angle Opacity | Order Flatten',
  arrow: 'Colour | Thickness Arrow Head Line | Angle Opacity | Order Flatten',
  text: 'Colour Fill | Font Size Bold and italic Side | Angle Opacity | Order Flatten',
  math: 'Colour Size | Angle | Order Flatten',
};
await test('the options of the kind come first, then the angle, and what is used least is last', () => {
  const w = open();
  for (const [kind, want] of Object.entries(KINDS)) {
    w.choose(shape('x', kind, kind === 'arrow' ? { pts: [0, 0, 100, 50] } : { text: 'x' }));
    assert.equal(order(w.bar), want, kind);
  }
  w.choose(shape('a', 'rect'), shape('b', 'rect'));
  assert.equal(order(w.bar), '2 selected Align Group | ' + KINDS.rect);
  w.choose(shape('n', 'rect', { markdown: 'x', fontSize: 13 }));
  assert.equal(order(w.bar), 'Theme Size Edit themes… | Angle | Order Flatten');
  w.choose();
  for (const [tool, want] of [['pen', 'Colour | Thickness | Opacity'], ['highlight', 'Colour | Opacity'], ['eraser', 'Erase Size'], ['hand', '']]) {
    w.app.tools.tool = tool; w.app.drawStyleBar();
    assert.equal(order(w.bar).replace(' Line', ''), want, tool);
  }
});
await test('every control has a name, none is there twice, and icons are one size', () => {
  const w = open(), named = c => c.attrs['aria-label'] || c.textContent.trim() || (c.closest('label')?.textContent.trim() ?? '');
  const check = what => {
    const all = w.bar.querySelectorAll('button, input, select').filter(c => !c.classList.contains('style-more')), names = all.map(named);
    assert.ok(all.length > 5 && names.every(Boolean), `${what}: ${names}`);
    assert.equal(new Set(names).size, names.length, `${what}: ${names}`);
    for (const svg of w.bar.querySelectorAll('svg')) if (!svg.getAttribute('class')?.includes('stroke-preview') && !svg.closest('.style-more')) assert.equal(String(svg.getAttribute('width')), '16', what);
  };
  for (const kind of Object.keys(KINDS)) { w.choose(shape('x', kind, kind === 'arrow' ? { pts: [0, 0, 100, 50] } : { text: 'x' })); check(kind); }
  w.choose(shape('a', 'rect'), shape('b', 'rect')); check('two');
  // A picture's own controls, from the bar that also floats over it.
  const bar = new m.ImageBar({ sizer: el('sizer') }, () => {}, () => {}, () => {}, () => null);
  w.app.imageBar = bar;
  w.choose(shape('i', 'image', { image: {} }));
  check('picture');
  assert.equal(order(w.bar).replace(/ {2,}/g, ' '), 'Image theme Colour style Keep photos Hold to see the original | Crop Rotate 90° | Order Delete | On paste');
});
await test('a number keeps within its limits, and nonsense puts back what was there', () => {
  const w = open(undefined, [shape('r', 'rect', { round: 4 })]), field = name => w.bar.querySelectorAll('input').find(i => i.attrs['aria-label'] === name);
  const type = (name, text) => { w.app.applied = null; const f = field(name); f.focus(); f.value = text; f.fire('change'); return [w.app.applied, f.value]; };
  assert.deepEqual(type('Thickness in points', '1.75'), [{ width: 1.75 }, '1.75']);
  assert.deepEqual(type('Thickness in points', '900'), [{ width: 40 }, '40']);
  assert.deepEqual(type('Thickness in points', ''), [null, '2']);
  assert.deepEqual(type('Opacity in percent', '35'), [{ opacity: 0.35 }, '35']);
  assert.deepEqual(type('Opacity in percent', '-3'), [{ opacity: 0.01 }, '1']);
  assert.deepEqual(type('Corners, how round in points', '0'), [{ round: undefined }, '0']);
  w.choose(shape('a', 'rect', { width: 1 }), shape('b', 'rect', { width: 3 }));
  assert.deepEqual([field('Thickness in points').value, field('Thickness in points').attrs.placeholder ?? field('Thickness in points').placeholder], ['', 'Mixed']);
  assert.deepEqual(type('Thickness in points', 'x'), [null, '']);
});
await test('the control used with the keyboard keeps it when the bar is drawn again, and a clicked one does not', () => {
  const w = open(undefined, [shape('t', 'text', { text: 'x' })]);
  let keyboard = true;
  Element.prototype.matches = () => keyboard;
  try {
    const bold = button(w.bar, 'Bold');
    bold.focus(); bold.click();
    assert.ok(document.activeElement !== bold && document.activeElement === button(w.bar, 'Bold'));
    // Upright now, so the keyboard goes to the angle beside it.
    w.app.now = 30; w.app.drawStyleBar();
    const upright = button(w.bar, 'Put it upright');
    upright.focus(); upright.click();
    assert.equal(document.activeElement, w.bar.querySelector('.style-angle'));
    keyboard = false; document.activeElement = null; w.app.drawStyleBar();
    const again = button(w.bar, 'Italic');
    again.focus(); again.click();
    assert.equal(document.activeElement, again, 'left with the old button, which is gone, so keys are for the object');
  } finally { delete Element.prototype.matches; document.activeElement = null; }
});

console.log('While a control is used');
/** A window with one box chosen, or what a test gives it, and ways to use the controls. */
const using = (...annots) => {
  const w = open(undefined, annots.length ? annots : [shape('r', 'rect', { round: 4 })]), applied = [];
  w.app.applyStyle = async patch => { applied.push(patch); };
  const field = name => w.bar.querySelectorAll('input').find(i => i.attrs['aria-label'] === name);
  const enter = (control, text) => { control.value = String(text); control.fire('input'); };
  return {
    ...w, applied, field, enter, previews: w.app.previews, box: field('Thickness in points'), slider: field('Thickness'),
    sample: () => { const l = w.bar.querySelectorAll('line').find(n => n.attrs.x2 === '60'); return [l.attrs['stroke-width'], l.attrs.opacity].map(Number); },
    drag: (control, ...to) => { control.focus(); control.fire('pointerdown'); for (const n of to) enter(control, n); },
    drop: control => { fireWindow('pointerup'); control.fire('change'); },
  };
};
await test('a dragged slider moves its number, its sample and the object together, and is settled once', () => {
  const u = using();
  u.drag(u.slider, 20, 50, 60);
  assert.deepEqual(u.previews, [{ width: 1.84 }, { width: 10.19 }, { width: 14.56 }]);
  assert.deepEqual([u.box.value, u.sample(), document.activeElement === u.slider, u.applied], ['14.56', [14.56, 1], true, []]);
  u.drop(u.slider);
  assert.deepEqual([u.applied, u.box.value], [[{ width: 14.56 }], '14.56']);
  u.slider.fire('blur');
  assert.deepEqual([u.applied.length, u.previews.length], [1, 3]);
  const o = using(), opacity = o.field('Opacity');
  o.drag(opacity, 80, 30); o.drop(opacity);
  assert.deepEqual([o.previews, o.applied, o.field('Opacity in percent').value, o.sample()], [[{ opacity: 0.8 }, { opacity: 0.3 }], [{ opacity: 0.3 }], '30', [2, 0.3]]);
});
await test('a number is shown as it is typed when it makes sense, and what is being typed is never rewritten', () => {
  const u = using();
  u.box.focus();
  for (const text of ['1', '12', '12.', '12.5']) { u.enter(u.box, text); assert.equal(u.box.value, text); }
  assert.deepEqual([u.previews.at(-1), u.sample()[0], u.slider.value !== '', document.activeElement === u.box], [{ width: 12.5 }, 12.5, true, true]);
  const many = u.previews.length;
  u.enter(u.box, '900');
  assert.deepEqual([u.previews.length, u.box.value], [many, '900'], 'too much is not shown, and not corrected before it is entered');
  u.enter(u.box, '');
  assert.deepEqual([u.previews.at(-1), u.box.value, u.sample()[0]], [null, '', 2]);
  u.enter(u.box, '6'); u.box.fire('change');
  assert.deepEqual([u.previews.at(-1), u.applied], [{ width: 6 }, [{ width: 6 }]]);
  const r = using(), corners = r.field('Corners, how round in points');
  corners.focus(); r.enter(corners, '15'); r.enter(corners, '0');
  assert.deepEqual(r.previews, [{ round: 15 }, { round: undefined }]);
});
await test('an arrow key or an arrow of the box that is held down is one change', () => {
  const u = using();
  u.box.focus();
  for (const n of [3, 4, 5]) { press('ArrowUp'); u.enter(u.box, n); u.box.fire('change'); }
  assert.deepEqual([u.applied, u.previews.length], [[], 3]);
  u.box.fire('keyup');
  assert.deepEqual(u.applied, [{ width: 5 }]);
  u.box.fire('pointerdown');
  for (const n of [6, 7]) { u.enter(u.box, n); u.box.fire('change'); }
  assert.equal(u.applied.length, 1);
  fireWindow('pointerup');
  assert.deepEqual(u.applied, [{ width: 5 }, { width: 7 }]);
});
await test('Escape puts everything back and settles nothing, also for the rest of the drag', () => {
  const u = using(), rest = u.slider.value;
  u.drag(u.slider, 50);
  assert.equal(press('Escape').prevented, true);
  const asItWas = () => assert.deepEqual([u.box.value, u.slider.value, u.sample(), u.previews.at(-1), u.applied], ['2', rest, [2, 1], null, []]);
  asItWas();
  u.enter(u.slider, 70); asItWas();
  u.drop(u.slider); asItWas();
  assert.equal(press('Escape').prevented, undefined, 'the next Escape is for the page');
  u.drag(u.slider, 60); u.drop(u.slider);
  assert.deepEqual(u.applied, [{ width: 14.56 }], 'and the next drag counts');
  const t = using();
  t.box.focus(); t.enter(t.box, '7'); t.box.fire('blur');
  assert.deepEqual([t.box.value, t.previews.at(-1), t.applied], ['2', null, []], 'left without entering it');
  const mixed = using(shape('a', 'rect', { width: 1 }), shape('b', 'rect', { width: 3 }));
  mixed.drag(mixed.slider, 50); press('Escape');
  assert.deepEqual([mixed.box.value, mixed.previews], ['', [{ width: 10.19 }, null]]);
});
await test('the angle is shown while it is typed', () => {
  const u = using(), angle = u.bar.querySelector('.style-angle');
  angle.focus(); u.enter(angle, '4'); u.enter(angle, '45');
  assert.deepEqual([u.previews, u.app.now], [[4, 45], undefined]);
  press('Escape');
  assert.deepEqual([u.previews.at(-1), angle.value], [null, '0']);
  u.enter(angle, '45'); angle.fire('change');
  assert.equal(u.app.now, 45);
});
await test('switched off, only the number and the sample move, and the choice is kept', () => {
  store.clear();
  const u = using();
  assert.equal(m.getSettings().livePreview, true);
  m.saveSettings({ livePreview: false });
  assert.equal(JSON.parse(store.get('pdfy.settings')).livePreview, false);
  u.drag(u.slider, 50);
  assert.deepEqual([u.previews, u.box.value, u.sample()[0], u.applied], [[], '10.19', 10.19, []]);
  u.drop(u.slider);
  assert.deepEqual([u.applied, u.previews], [[{ width: 10.19 }], []]);
});
await test('the bar is not drawn again under the hand, and a drawing tool has nothing to show it on', () => {
  const u = using();
  u.drag(u.slider, 50);
  u.app.tools.live.active = true; u.app.drawStyleBar();
  assert.equal(u.field('Thickness'), u.slider);
  u.app.tools.live.active = false; u.app.drawStyleBar();
  assert.notEqual(u.field('Thickness'), u.slider);
  const t = using(), set = [];
  t.app.tools.setStyle = patch => { set.push(patch); };
  t.app.tools.tool = 'line'; t.choose();
  const slider = t.field('Thickness');
  t.drag(slider, 50);
  assert.deepEqual([t.previews, set, t.field('Thickness in points').value], [[], [{ width: 10.19 }], '10.19']);
});

console.log('Other places');
await test('it moves as soon as the setting changes, there is only ever one, and nonsense means the title bar', () => {
  const w = open(undefined, [shape('o', 'ellipse')]), where = () => [w.bar.parent.className.split(' ')[0], w.bar.parent.children.indexOf(w.bar), w.styling(), w.bars()];
  const put = place => { m.saveSettings({ styleBar: place }); w.app.drawStyleBar(); return where(); };
  assert.deepEqual(put('tabs'), ['pane-col', 1, false, 1], 'between the tabs and the page');
  assert.deepEqual(put('bottom'), ['pane-col', 2, false, 1], 'between the page and its page controls');
  assert.deepEqual(put('floating'), ['stage', 0, false, 1]);
  assert.deepEqual(put('left'), ['titlebar', 3, true, 1]);
  assert.equal(JSON.parse(store.get('pdfy.settings')).styleBar, 'left', 'kept as saved');
});

console.log('Nothing to change, no bar');
const PLACES = [undefined, 'tabs', 'bottom', 'floating'];
/** Nothing of the bar is left: no controls, no text, no strip, and the file name is where it was. */
const gone = (w, why) => {
  assert.deepEqual([w.bar.classList.contains('quiet'), labels(w.bar), w.bar.querySelectorAll('button, input, select, .style-hint').filter(c => !c.closest('.style-more') && !c.classList.contains('style-more')).length, w.styling()], [true, [], 0, false], why);
};
const shown = (w, why) => assert.deepEqual([w.bar.classList.contains('quiet'), labels(w.bar).length > 1, w.styling()], [false, true, w.bar.parent === w.app.titlebar], why);
await test('with nothing chosen and no drawing tool it is gone in all four places, and comes and goes with what is chosen', () => {
  for (const place of PLACES) {
    const w = open(place);
    gone(w, `${place}: at the start`);
    w.choose(shape('o', 'ellipse')); shown(w, `${place}: chosen`);
    w.choose(); gone(w, `${place}: let go`);
    w.choose(shape('a', 'rect'), shape('b', 'text', { text: 'x' })); shown(w, `${place}: two`);
    w.app.session = null; w.choose(); gone(w, `${place}: no document`); assert.equal(w.bar.hidden, true);
  }
});
await test('tools that draw bring it, and tools with nothing to set do not', () => {
  for (const place of PLACES) {
    const w = open(place), use = tool => { w.app.tools.tool = tool; w.app.drawStyleBar(); };
    for (const tool of ['pen', 'hand', 'text', 'multiselect', 'arrow', 'lasso', 'eraser', 'signature', 'highlight', 'attach', 'diamond', 'select', 'markdown', 'crop', 'note', 'snip', 'stamp', 'edit-text', 'line', 'redact', 'marker', 'whiteout', 'pen', 'link', 'pen', 'field-text', 'pen', 'hand']) {
      const empty = ['hand', 'multiselect', 'lasso', 'signature', 'attach', 'select', 'crop', 'snip', 'edit-text', 'redact', 'whiteout', 'link', 'field-text'].includes(tool);
      use(tool); (empty ? gone : shown)(w, `${place}: ${tool}`);
    }
    // What is chosen counts, whichever tool chose it.
    w.app.tools.tool = 'lasso'; w.choose(shape('o', 'ellipse')); shown(w, `${place}: chosen with the lasso`);
  }
});
await test('objects that cannot be changed bring nothing, unless one that can is chosen with them', () => {
  for (const place of PLACES) {
    const w = open(place);
    for (const no of [{ locked: true }, { hidden: true }, { flat: true }]) {
      w.choose(shape('o', 'ellipse', no)); gone(w, `${place}: ${Object.keys(no)}`);
      w.choose(shape('i', 'image', { image: {}, ...no })); gone(w, `${place}: picture, ${Object.keys(no)}`);
      w.choose(shape('a', 'ellipse', no), shape('b', 'rect', no)); gone(w, `${place}: two, ${Object.keys(no)}`);
    }
    w.choose(shape('a', 'text', { text: 'x', locked: true }), shape('b', 'text', { text: 'y', locked: true }), shape('c', 'rect', { round: 4 }));
    shown(w, `${place}: one of three`);
    assert.ok(w.bar.textContent.includes('Corners') && !button(w.bar, 'Bold'), 'for the one that can be changed');
    for (const kind of ['whiteout', 'redact', 'link']) { w.choose(shape('x', kind)); gone(w, `${place}: ${kind}`); }
  }
});
await test('locking what is chosen, another tab and another mode are followed at once', () => {
  for (const place of PLACES) {
    const w = open(place, [shape('o', 'ellipse')]), first = w.app.session;
    w.app.chosen[0].locked = true; w.app.drawStyleBar(); gone(w, `${place}: just locked`);
    w.app.chosen[0].locked = false; w.app.drawStyleBar(); shown(w, `${place}: unlocked in Layers`);
    // The other tab has nothing chosen; the first one still has when it comes back.
    const kept = w.app.chosen;
    w.app.session = { id: 'other' }; w.choose(); gone(w, `${place}: the other tab`);
    w.app.session = first; w.choose(...kept); shown(w, `${place}: back`);
    w.choose(); w.app.tools.tool = 'pen'; w.app.drawStyleBar(); shown(w, `${place}: pen`);
    // Reading puts the pen down.
    w.app.mode = 'view'; w.app.tools.tool = 'hand'; w.app.drawStyleBar(); gone(w, `${place}: reading`);
    w.app.mode = 'edit'; w.app.drawStyleBar(); gone(w, `${place}: editing again, no tool yet`);
    w.app.startEl.hidden = false; w.app.tools.tool = 'pen'; w.app.drawStyleBar();
    assert.equal(w.bar.hidden, true, `${place}: Home`);
  }
});
await test('a number box in use keeps the bar as it is, but never a bar for something that can no longer be changed', () => {
  const before = globalThis.HTMLInputElement;
  globalThis.HTMLInputElement = Element;
  try {
    const w = open('tabs', [shape('r', 'rect', { round: 4 })]);
    const use = () => { const box = w.bar.querySelectorAll('input').find(i => i.attrs['aria-label'] === 'Thickness in points'); box.type = 'number'; box.focus(); return box; };
    const box = use();
    w.app.drawStyleBar();
    assert.ok(w.bar.contains(box), 'not drawn again under the hand');
    w.app.chosen[0].locked = true; w.app.drawStyleBar(); gone(w, 'locked');
    w.app.chosen[0].locked = false; w.app.drawStyleBar(); use();
    w.app.mode = 'view'; w.app.chosen = []; w.app.viewer.selection = null; w.app.drawStyleBar(); gone(w, 'reading');
  } finally { globalThis.HTMLInputElement = before; document.activeElement = null; }
});
await test('only a strip of its own moves the page area, so only then is the page held still, in every pane', () => {
  for (const [place, held] of [[undefined, 0], ['floating', 0], ['tabs', 1], ['bottom', 1]]) {
    const w = open(place), before = w.app.held;
    w.choose(shape('o', 'ellipse'));
    assert.equal(w.app.held - before, held, place);
  }
  const w = open('tabs', [shape('o', 'ellipse')]), other = { el: el('stage'), tools: w.app.tools, viewer: { keepStill: change => { w.app.held += 10; change(); } } };
  w.app.panes.push(other); w.app.held = 0;
  m.saveSettings({ styleBar: 'title' }); w.app.drawStyleBar();
  assert.deepEqual([w.app.held, w.bar.parent === w.app.titlebar, w.bars()], [11, true, 1], 'also when it leaves its strip');
  w.app.drawStyleBar();
  assert.equal(w.app.held, 11);
});
await test('the style sheet has no text or height for an empty bar', async () => {
  const css = await readFile('public/styles.css', 'utf8'), features = await readFile('public/features.css', 'utf8');
  assert.match(css, /^\.style-bar\.quiet \{ display: none; \}$/m);
  for (const sheet of [css, features]) {
    assert.doesNotMatch(sheet, /Choose an object/);
    for (const [rule] of sheet.matchAll(/^[^{}\n]*\.quiet[^{}\n]*\{[^}]*\}/gm)) if (rule.includes('style-bar')) assert.match(rule, /\{ display: none; \}$/, rule);
  }
  assert.match(css, /body:has\(\.markdown-editor\) \.pane-col > \.style-bar \{ display: none; \}/, 'nor while a note has its own bar');
});

console.log('Not enough room');
await test('what does not fit goes under More, nothing is lost, and it comes back when there is room', () => {
  room = 5000;
  const w = open(undefined, [shape('o', 'ellipse')]), all = labels(w.bar), rest = w.bar.querySelector('.style-rest'), more = w.bar.querySelector('.style-more');
  assert.ok(more.hidden && all.length > 6);
  room = 400; w.app.bar.fit();
  assert.deepEqual([w.bar.scrollWidth, more.hidden, rest.hidden], [400, false, true]);
  assert.deepEqual([...labels(w.bar).slice(0, 3), ...rest.children.map(c => c.textContent.trim() || c.className)], all);
  more.click();
  assert.deepEqual([rest.hidden, more.attrs['aria-expanded'], rest.contains(document.activeElement)], [false, 'true', true]);
  room = 5000; w.app.bar.fit();
  assert.deepEqual([labels(w.bar), more.hidden, rest.hidden], [all, true, true]);
  // Over the page too, where it used to scroll sideways.
  m.saveSettings({ styleBar: 'floating' }); room = 400; w.app.drawStyleBar(); w.app.bar.fit();
  assert.deepEqual([w.bar.parent, w.bar.scrollWidth, more.hidden, rest.children.length], [w.stage, 400, false, all.length - 3]);
  room = 5000;
});
await test('More stays open while you change things, closes on Escape and elsewhere, and the keyboard is not lost', async () => {
  room = 300;
  const w = open(undefined, [shape('o', 'ellipse')]), rest = w.bar.querySelector('.style-rest'), more = w.bar.querySelector('.style-more');
  more.click();
  const line = list(rest, 'Line style');
  line.focus(); line.value = 'dash'; line.fire('change');
  assert.deepEqual([w.app.applied, rest.hidden, document.activeElement.attrs['aria-label']], [{ dash: 'dash' }, false, 'Line style']);
  assert.notEqual(document.activeElement, line, 'the bar was drawn again');
  press('Escape');
  assert.deepEqual([rest.hidden, document.activeElement], [true, more]);
  more.click();
  document.fire('pointerdown', { target: w.stage });
  assert.equal(rest.hidden, true);
  more.click();
  w.choose(shape('p', 'ellipse'));
  assert.equal(rest.hidden, true, 'another object starts afresh');
  room = 5000;
});

console.log('The look');
await test('the bar can be clicked in the title bar, the window can still be moved, and its buttons never shrink', async () => {
  const css = await readFile('public/styles.css', 'utf8');
  assert.match(css, /\.titlebar \{[^}]*-webkit-app-region: drag/);
  assert.match(css, /\.titlebar > \.style-bar \{[^}]*-webkit-app-region: no-drag/);
  assert.match(css, /\.style-bar \+ \.title-grab \{[^}]*min-width: 56px/);
  assert.match(css, /\.titlebar > :is\(\.brand, \.win-buttons\) \{ flex-shrink: 0/);
  assert.match(css, /\.titlebar\.styling > \.title-dirty:not\(\[hidden\]\) \{ display: block/);
  // A transform, filter or the like on the bar would hold the window under More inside it, cut off.
  for (const [rule] of css.matchAll(/^[^{}\n]*\.style-bar \{[^}]*\}/gm)) assert.doesNotMatch(rule, /[ {](transform|filter|backdrop-filter|contain|will-change):/, rule);
});
await test('names, numbers and what is on can be read in every theme, in the title bar and elsewhere', async () => {
  const css = await readFile('public/themes.css', 'utf8'), themes = [...css.matchAll(/\[data-ui-theme="(\w+)"\] \{([^}]*)\}/g)];
  const light = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }, poor = [];
  assert.ok(themes.length >= 13);
  for (const [, name, body] of themes) {
    const t = Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(x => [x[1], x[2]]));
    for (const [text, on, least] of [
      ['muted', 'surface', 4.5], ['muted', 'surface-2', 4.5], ['text', 'surface-2', 4.5], ['text', 'surface-3', 4.5], ['accent-text', 'accent-soft', 4.5], ['focus', 'surface', 3],
      ['chrome-muted', 'chrome', 4.5], ['chrome-muted', 'chrome-hover', 4.5], ['chrome-text', 'chrome-hover', 4.5], ['chrome-text', 'surface-3', 4.5], ['accent-text', 'chrome-active', 4.5], ['focus', 'chrome', 3],
    ]) if (!(contrast(t[text], t[on]) >= least)) poor.push(`${name}: ${text} on ${on} ${contrast(t[text], t[on]).toFixed(2)}`);
  }
  assert.deepEqual(poor, []);
});
finish();
