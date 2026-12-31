// Owner's November batch. Runs in an isolated, hidden browser.
const app = window.__pdfy, A = window.__api;
const results = [], wait = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, message) => { if (!v) throw new Error(message); };
const only = window.__only ? new RegExp(window.__only, 'i') : null;
async function test(name, run) {
  if (only && !only.test(name)) return;
  console.log('TEST', name);
  try { const note = await run(); results.push({ name, ok: true, note }); }
  catch (e) { results.push({ name, ok: false, error: String(e.stack ?? e) }); }
  for (const s of app.sessions) s.dirty = false;
  document.querySelectorAll('.overlay-bg, .ctx-menu, .dropdown').forEach(el => el.remove());
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, results }) });
}
async function clean() {
  if (app.splitView) app.toggleSplitView();
  for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); }
}
async function doc(name = 'Batch.pdf', keep = false) {
  if (!keep) await clean();
  const s = await app.openPdfBlob(A.makePaperPdf({ title: name, paper: 'lined', w: 595, h: 842, pages: 8 }), name);
  app.tools.setTool('hand'); app.setMode('view'); app.viewer.setScale(1); pointer(0,0); await wait(350); return s;
}
const image = async () => { const c = document.createElement('canvas'); c.width = c.height = 60; c.getContext('2d').fillRect(0, 0, 60, 60); return new Promise(r => c.toBlob(r)); };
function pointer(x, y) { document.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true })); }
async function pastedOn(s, index) {
  const before = s.pages.map(p => p.annots.length);
  await app.pasteImages([await image()]);
  ok(s.pages[index].annots.length === before[index] + 1, `Image missed page ${index + 1}; changed pages: ${s.pages.map((p,i) => p.annots.length > before[i] ? i+1 : '').filter(Boolean)}`);
  ok(s.pages.every((p, i) => i === index || p.annots.length === before[i]), 'Another page was changed');
}
await test('Paste: later page, full image already at its bottom', async () => {
  const s = await doc(); app.viewer.goTo(5); await wait(250); pointer(0, 0);
  const asset = await A.assetFromBlob(await image());
  s.addAnnots(s.pages[5], [A.makeImageAnnot(s.pages[5], asset, 36, 760, 80, 70)], 'Setup');
  await pastedOn(s, 5);
});
await test('Paste: zoomed page under pointer', async () => {
  const s = await doc(); app.viewer.setScale(4); app.viewer.goTo(4); await wait(300);
  const r = app.viewer.scroller.getBoundingClientRect(); pointer(r.left + 200, r.top + 200); await pastedOn(s, 4);
});
await test('Paste: focused split pane wins over pointer in other pane', async () => {
  const left = await doc('Left.pdf'); const right = await doc('Right.pdf', true);
  app.toggleSplitView(); app.focusPane(1); app.activate(right); app.viewer.goTo(6); await wait(350);
  const r = app.panes[0].viewer.scroller.getBoundingClientRect(); pointer(r.left + 80, r.top + 150);
  await pastedOn(right, 6); ok(left.pages.every(p => !p.annots.length), 'Other document changed');
});
await test('Paste: capture destination before asynchronous decode and tab switch', async () => {
  const first = await doc('First.pdf'); app.viewer.goTo(5); await wait(200); pointer(0, 0);
  const other = await doc('Other.pdf', true); app.activate(first); await wait(150);
  const blob = await image(); const job = app.pasteImages([blob]); app.activate(other); await job;
  ok(first.pages[5].annots.length === 1, 'Original document/page was lost during decode');
  ok(other.pages.every(p => !p.annots.length), 'Paste leaked into newly selected tab');
});
await test('Paste: pointer outside pages uses most visible page immediately after scroll', async () => {
  const s = await doc(), blob = await image(); pointer(0, 0);
  app.viewer.scroller.scrollTop = app.viewer.rows[6].y;
  await app.pasteImages([blob]); ok(s.pages[6].annots.length===1 && s.pages.every((p,i)=>i===6||!p.annots.length),'Paste used stale current page before scroll frame');
});
await test('Paste: pointer chooses a partly visible page rather than the most visible page', async () => {
  const s=await doc(); app.viewer.setScale(.5); app.viewer.goTo(0);await wait(250);
  const v=app.viewer.views.get(s.pages[1].id),r=v.el.getBoundingClientRect(),host=app.viewer.scroller.getBoundingClientRect();
  pointer(r.left+80,Math.min(r.bottom,host.bottom)-25);await pastedOn(s,1);
});
await test('Paste: with nothing open, pastes share one new document', async () => {
  await clean();const blob=await image();await Promise.all(Array.from({length:12},()=>app.pasteImages([blob])));
  ok(app.sessions.length===1,'Pasting with nothing open should create exactly one document');
  ok(app.sessions[0].pages.length===1&&app.sessions[0].pages[0].annots.filter(a=>a.kind==='image').length===12,'All pictures should land on the new document page');
});
await test('Zoom measurement: wheel handler and first visual frame (40 events)', async () => {
  await doc(); const v = app.viewer, r = v.scroller.getBoundingClientRect();
  const handler = [], visual = [];
  for (let i = 0; i < 40; i++) {
    const t = performance.now();
    v.scroller.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: i < 20 ? -8 : 8, clientX: r.left + 200, clientY: r.top + 200, bubbles: true, cancelable: true }));
    handler.push(performance.now() - t);
    await new Promise(resolve => requestAnimationFrame(() => { visual.push(performance.now() - t); resolve(); }));
  }
  const p = (a, q) => [...a].sort((x,y) => x-y)[Math.floor(a.length*q)].toFixed(2);
  const note = `handler median/p95 ${p(handler,.5)}/${p(handler,.95)} ms; first-frame median/p95 ${p(visual,.5)}/${p(visual,.95)} ms`;
  ok(Math.max(...handler)<30 && +p(visual,.95)<60,'Zoom response exceeded 30 ms handler / 60 ms first-frame budgets'); console.log('REAL', note); return note;
});
const B = window.__ownerBatch;
await test('Selection: duplicate PDF text must not stack selection blocks or copied words', async () => {
  await clean(); const blob=await (await fetch('/fixtures/selection-overlap.pdf')).blob();await app.openPdfBlob(blob,'Selection.pdf');app.tools.setTool('hand');app.viewer.setScale(1);await wait(400);
  const v=[...app.viewer.views.values()][0],spans=[...v.textHost.querySelectorAll('span')].filter(s=>s.textContent.includes('Overlapping'));
  const selectable=spans.filter(s=>getComputedStyle(s).userSelect!=='none');
  const range=document.createRange();range.selectNodeContents(v.textHost);window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  await window.__shot('owner-selection');
  ok(selectable.length===1, `${selectable.length} selectable spans overlap the same text; selection backgrounds and copied words stack`);
  ok(window.getSelection().toString().split('Overlapping').length===2,'Copied text is duplicated');
  app.viewer.setScale(4);await wait(450);ok(Math.abs(v.textHost.getBoundingClientRect().width-v.vp.width)<1,'Text layer size no longer matches the page');
  window.getSelection().removeAllRanges();
});
const mouse = (type, x, y, buttons = type === 'mouseReleased' ? 0 : 1) => window.__cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
async function drag(x, y, ex, ey) {
  await mouse('mouseMoved', x, y, 0); await mouse('mousePressed', x, y);
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x + (ex-x)*i/8, y + (ey-y)*i/8);
  await mouse('mouseReleased', ex, ey); await wait(60);
}
function screen(page, x, y) {
  const v = app.viewer.views.get(page.id), r = v.el.getBoundingClientRect(), m = v.vp.m;
  return [r.left + m[0]*x + m[2]*y + m[4], r.top + m[1]*x + m[3]*y + m[5]];
}
function ink(id = 'stroke') { return { id, kind: 'ink', color: '#1234aa', width: 2, opacity: 1, rect: [60, 500, 240, 500], paths: [[60, 500, 240, 500]], created: Date.now() }; }
await test('Eraser: partial splits sparse segments, sweep, undo and redo; remembered mode', async () => {
  const s = await doc(), p = s.pages[0]; const untouched={...ink('control'),rect:[41.1,650.2,241.1,652.7],paths:[Array.from({length:202},(_,i)=>i%2 ? 650.2+(i%7)*.1234567 : 41.1+i*.87654321)]}; s.addAnnots(p, [ink(),untouched], 'Setup'); s.clearHistory();
  app.setMode('edit'); app.tools.setTool('eraser'); const mode=document.querySelector('[aria-label="Eraser mode"]'); mode.value='partial'; mode.dispatchEvent(new Event('change')); app.tools.setTool('hand'); app.tools.setTool('eraser');
  await drag(...screen(p,150,520), ...screen(p,150,480));
  ok(p.annots.length === 2 && p.annots[0].paths.length === 2 && p.annots[1] === untouched, 'Sparse line was not split');
  ok(s.undoLabel === 'Erase ink', 'Eraser gesture is not one undo step');
  const cut = JSON.stringify(p.annots); s.undo(); ok(p.annots[0].paths[0].length === 4, 'Undo lost original line');
  s.redo(); ok(JSON.stringify(p.annots) === cut, 'Redo did not restore cuts');
  ok(JSON.parse(localStorage.getItem('pdfy.settings')).eraserMode === 'partial', 'Mode not persisted');
  ok(document.querySelector('[aria-label="Eraser mode"]').value === 'partial', 'Mode not visible');
});
await test('Eraser size: slider survives dragging, a bigger eraser cuts a wider gap, ring pointer follows the size', async () => {
  const gapAt = async size => {
    const s = await doc(), p = s.pages[0]; s.addAnnots(p,[ink()]); s.clearHistory();
    B.saveSettings({ eraserMode:'partial', eraserSize: 12 }); app.tools.setTool('hand'); app.tools.setTool('eraser');
    const slider=document.querySelector('[aria-label="Eraser size"]'); ok(slider,'No eraser size slider');
    const cursorBefore=app.viewer.scroller.style.getPropertyValue('--draw-cursor');
    slider.value=String(size); slider.dispatchEvent(new Event('input',{bubbles:true}));
    ok(slider.isConnected,'Slider was rebuilt while dragging'); slider.dispatchEvent(new Event('change',{bubbles:true}));
    ok(document.querySelector('[aria-label="Eraser size"]').value===String(size),'Slider forgot the size'); ok(JSON.parse(localStorage.getItem('pdfy.settings')).eraserSize===size,'Size not remembered');
    if (size!==12) ok(app.viewer.scroller.style.getPropertyValue('--draw-cursor')!==cursorBefore,'Eraser ring did not change size');
    await drag(...screen(p,150,520), ...screen(p,150,480));
    const [left,right]=p.annots[0].paths; ok(left && right,'Partial eraser did not cut the line');
    return (right[0]-left[left.length-2])*app.viewer.scale;
  };
  const small=await gapAt(12), big=await gapAt(60);
  ok(big>small+30,`Bigger eraser did not cut wider: ${small.toFixed(1)} vs ${big.toFixed(1)} screen px`);
  B.saveSettings({ eraserSize: 12 });
});
await test('Eraser: whole stroke, one undo for a gesture crossing several strokes', async () => {
  const s = await doc(), p = s.pages[0]; const a = ink(), b = { ...ink('second'), paths: [[60,460,240,460]], rect:[60,460,240,460] };
  const untouched={...ink('control'),rect:[35,650,400,654],paths:[Array.from({length:200},(_,i)=>i%2?650.123456789+i/1000:35.123456789+i*.87654321)]}; s.addAnnots(p,[a,b,untouched]); s.clearHistory(); B.saveSettings({ eraserMode:'stroke' }); app.tools.setTool('eraser');
  await drag(...screen(p,150,520), ...screen(p,150,440)); ok(p.annots.length===1 && p.annots[0]===untouched,'Touched strokes remain or untouched stroke changed'); s.undo();
  ok(p.annots.length === 3 && !s.canUndo,'Whole gesture did not undo together');
});
await test('Temporary ink: canvas only, no dirty/undo/save/recovery, eraser and clear, tab lifetime', async () => {
  const s = await doc(), p=s.pages[0]; s.clearHistory(); s.dirty=false; const rev=s.revision;
  app.tools.setTool('temporary-ink'); await drag(...screen(p,60,500), ...screen(p,240,500));
  ok(s.temporaryInk.get(p.id)?.length === 1,'No temporary stroke'); ok(!s.dirty && s.revision===rev && !s.canUndo,'Temporary ink changed document state');
  ok(!p.annots.length && document.querySelectorAll('.temporary-ink').length===1,'Temporary ink created annotations or extra canvases');
  const saved=await A.buildFile(s,{}); const reopened=await A.openPdf(saved.blob, async()=>null);
  try { ok(!(await (await reopened.pdf.getPage(1)).getAnnotations()).length,'Temporary ink saved'); } finally { await reopened.close(); }
  await A.saveJournal(s); const j=(await A.listJournals()).find(j=>j.id===s.id); ok(j && !j.pages[0].annots.length && !j.temporaryInk,'Temporary ink journalled'); await A.dropJournal(s.id);
  B.saveSettings({eraserMode:'partial'}); app.tools.setTool('eraser'); await drag(...screen(p,150,520),...screen(p,150,480));
  ok(s.temporaryInk.get(p.id)?.[0].paths.length===2,'Temporary partial eraser failed'); ok(!s.dirty && !s.canUndo,'Temporary eraser changed document');
  app.tools.setTool('temporary-ink'); [...document.querySelectorAll('.style-bar button')].find(b=>b.textContent==='Clear temporary ink').click(); ok(!s.temporaryInk.size && !document.querySelector('.temporary-ink'),'Clear failed');
  app.tools.setTool('temporary-ink'); await drag(...screen(p,60,500), ...screen(p,240,500)); await app.closeSession(s); ok(!s.temporaryInk.size,'Strokes survived tab close');
});
await test('Style controls: thickness/opacity sliders, live preview, separate remembered tools', async () => {
  await doc(); app.setMode('edit');
  for (const [tool,width,opacity] of [['pen',3.25,71],['marker',18,32],['temporary-ink',5.5,86]]) {
    app.tools.setTool(tool);
    const w=document.querySelector('input[type=range][aria-label="Thickness"]'), o=document.querySelector('input[type=range][aria-label="Opacity"]');
    ok(w&&o, `${tool} sliders missing`); w.value=Math.sqrt((width-.25)/39.75)*100; w.dispatchEvent(new Event('input',{bubbles:true})); o.value=opacity; o.dispatchEvent(new Event('input',{bubbles:true}));
    ok(+document.querySelector('.stroke-preview line').getAttribute('opacity')===opacity/100,'Preview did not update');
    ok(Math.abs(app.tools.style(tool).width-width)<.4&&app.tools.style(tool).opacity===opacity/100,'Tool not updated live');
  }
  const styles=JSON.parse(localStorage.getItem('pdfy.styles')); ok(Math.abs(styles.pen.width-3.25)<.4&&Math.abs(styles.marker.width-18)<.4&&Math.abs(styles['temporary-ink'].width-5.5)<.4,'Tool values not saved separately');
});
await test('Page and zoom controls: hidden by default, Ctrl+G peeks, floating and bottom-bar choices', async () => {
  await doc(); B.saveSettings({pageControls:'hidden'});
  const status=document.querySelector('.reading-status:not(.pane-reading-status)'), pill=document.querySelector('.zoom-pill'), page=document.querySelector('.page-pill');
  const shown=el=>!!el && el.getClientRects().length>0;
  ok(status.hidden && !shown(pill) && !shown(page),'Controls visible while set to Hidden');
  app.viewer.scroller.focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'g',code:'KeyG',ctrlKey:true,bubbles:true}));
  await wait(30); ok(shown(page) && shown(pill) && page.contains(document.activeElement),'Ctrl+G did not show and focus the page box');
  document.activeElement.blur(); page.querySelector('button')?.click(); await wait(30); ok(shown(page) && shown(pill),'Controls vanished when used or when the box lost focus');
  const box=page.querySelector('input'); box.value='1'; box.dispatchEvent(new Event('change',{bubbles:true})); await wait(30); ok(shown(page),'Controls vanished after going to a page');
  box.focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'g',code:'KeyG',ctrlKey:true,bubbles:true})); await wait(30);
  ok(!shown(page) && !shown(pill),'A second Ctrl+G did not hide the controls'); ok(!page.contains(document.activeElement),'Keyboard focus stayed in the hidden box');
  B.saveSettings({pageControls:'floating'}); ok(shown(document.querySelector('.stage > .zoom-pill')) && status.hidden,'Floating choice not applied');
  B.saveSettings({pageControls:'bar'}); ok(!status.hidden && status.querySelector('.zoom-pill'),'Bottom bar choice not applied');
  document.querySelector('[aria-label="Auto zoom"]').click(); const fit=[...document.querySelectorAll('.ctx-item')].find(x=>x.textContent.includes('Fit page'));
  ok(fit,'Fit menu missing'); fit.click(); ok(app.viewer.fit==='page','Auto fit did not apply');
  B.saveSettings({pageControls:'hidden'});
});
await test('Zoom: above old cap, bounded canvases and immediate compositor preview', async () => {
  const s=await doc(); const v=app.viewer; B.saveSettings({smootherZoom:true});
  const rows=v.rows, scale=v.scale, r=v.scroller.getBoundingClientRect(), el=v.views.get(s.pages[0].id).el, wide=el.getBoundingClientRect().width; v.previewZoom(2,r.left+200,r.top+200);
  ok(Math.abs(el.getBoundingClientRect().width/wide-2/scale)<.01&&v.scale===scale&&v.rows===rows,'Gesture triggered layout instead of a compositor preview');
  await wait(500); ok(v.scale===2&&!el.style.transform,'Gesture did not settle');
  v.setScale(64); await wait(1000); ok(v.scale===64,'Old zoom cap remains');
  for(const page of v.views.values()) { if(page.canvas) ok(page.canvas.width*page.canvas.height<=12_000_000&&Math.max(page.canvas.width,page.canvas.height)<=8192,'Base canvas unbounded'); if(page.detail) ok(page.detail.width*page.detail.height<10_020_000,'Detail canvas unbounded'); }
  B.saveSettings({smootherZoom:false}); v.previewZoom(1,r.left+200,r.top+200); ok(v.scale===1&&!el.style.transform,'Low-memory zoom option ignored'); B.saveSettings({smootherZoom:true});
});
await test('Text editor: both page edges cannot widen or internally scroll the page', async () => {
  const s=await doc(),p=s.pages[0],v=app.viewer.views.get(p.id); app.tools.setTool('hand');
  for(const x of [-20,580]) {
    const a={id:`edge${x}`,kind:'text',rect:[x,500,x+130,540],text:'A long line of text '.repeat(20),fontSize:12,color:'#111111',opacity:1,width:0};
    s.addAnnots(p,[a]); const before=app.viewer.scroller.scrollWidth; app.tools.openEditor(v,a,false); await wait(50);
    const ta=v.el.querySelector('textarea'),r=ta.getBoundingClientRect(),paper=v.el.getBoundingClientRect();
    ok(r.left>=paper.left&&r.right<=paper.right,'Editor extends horizontally past paper');
    ok(v.el.scrollLeft===0&&v.el.scrollWidth===v.el.clientWidth&&app.viewer.scroller.scrollWidth===before,'Editing widened/scrolled the page'); app.tools.commitEdit();
  }
  for(const x of [-20,580]) {
    const a={id:`md-edge${x}`,kind:'text',markdown:true,mdTheme:'obsidian-light',rect:[x,450,x+130,540],text:'# Edge\n\nStudy notes.',fontSize:12,color:'#111111',opacity:1,width:0};
    s.addAnnots(p,[a]);const before=app.viewer.scroller.scrollWidth;app.tools.openEditor(v,a,false);await wait(100);
    const editor=v.el.querySelector('.markdown-editor'),r=editor.getBoundingClientRect(),paper=v.el.getBoundingClientRect();
    ok(r.left>=paper.left&&r.right<=paper.right&&v.el.scrollLeft===0&&app.viewer.scroller.scrollWidth===before,'Markdown editor widened/scrolled the page');await app.tools.settle();
  }
});
await test('Highlights: click selects, recolour, delete and undo', async () => {
  const s=await doc(),p=s.pages[0],a={id:'mark',kind:'highlight',rect:[60,500,240,520],quads:[[60,520,240,520,60,500,240,500]],color:'#ffd400',width:1,opacity:.55};s.addAnnots(p,[a]); app.tools.setTool('hand');
  const [x,y]=screen(p,150,510);await mouse('mouseMoved',x,y,0);await mouse('mousePressed',x,y);await mouse('mouseReleased',x,y);await wait(60);
  ok(app.viewer.selectedAnnot()?.annot.id==='mark','Highlight cannot be clicked');
  await app.applyStyle({color:'#11aa22'}); ok(p.annots[0].color==='#11aa22','Highlight recolour failed'); app.deleteSelection(); ok(!p.annots.length,'Highlight delete failed');s.undo();ok(p.annots.length===1,'Highlight undo failed');
});
await test('Markdown overflow: a shortened note visibly reports hidden text', async () => {
  const s=await doc(),p=s.pages[0],a={id:'short-note',kind:'text',markdown:true,mdTheme:'obsidian-light',rect:[60,500,240,530],text:('# Notes\n\nA paragraph of study notes.\n\n').repeat(10),fontSize:12,color:'#111111',opacity:1,width:0};
  s.addAnnots(p,[a]);await wait(200);ok(document.querySelector('[data-id="short-note"] .overflow-indicator')?.textContent.includes('…'),'Short Markdown note has no overflow indicator');
  const fitted=await A.fitMarkdown(a);s.replaceAnnot(p,a,fitted);await wait(150);ok(!document.querySelector('[data-id="short-note"] .overflow-indicator'),'Fitted note still claims text is hidden');
});
await test('Insert pages: same paper/theme and size default, right-click before/after, dark saved background', async () => {
  const s=await doc(),p=s.pages[0];p.paper='grid';p.background='#202124';
  const job=app.insertPagesDialog(3,true); await wait(100);
  const type=document.querySelector('select[aria-label="Paper type"]'),theme=document.querySelector('select[aria-label="Page theme"]');
  ok(type.value==='same'&&theme.value==='same','Same as document not selected');ok(document.querySelector('select[aria-label="Page size"]').value==='same','Size not inherited');
  // The reference page is the one at insertion, even when it differs from page one.
  type.value='dotted';type.dispatchEvent(new Event('change'));theme.value='#202124';theme.dispatchEvent(new Event('change'));
  [...document.querySelectorAll('.dialog button')].find(x=>x.textContent==='Insert').click();await job;
  const added=s.pages[3];ok(s.pages.length===9&&added.paper==='dotted'&&added.background==='#202124','Page style not applied');ok(added.view[2]===595&&added.view[3]===842,'Same-size insertion changed dimensions');
  const saved=await A.buildFile(s),copy=new A.Session('Copy');try{const pages=await copy.addSource(saved.blob,'Copy.pdf');ok(pages[3].paper==='dotted'&&pages[3].background==='#202124','Paper defaults lost after PDF save/reopen');}finally{await copy.close();}
  const pdf=await s.pdfPage(added),vp=pdf.getViewport({scale:.1}),c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await pdf.render({canvas:c,viewport:vp}).promise;const rgb=c.getContext('2d').getImageData(1,1,1,1).data;c.width=0;ok(rgb[0]<50&&rgb[1]<50,'Chosen dark background missing from PDF');
  app.tools.setTool('hand'); app.viewer.goTo(3); await wait(250); const v=app.viewer.views.get(added.id);await wait(150); const r=v.el.getBoundingClientRect();v.el.dispatchEvent(new MouseEvent('contextmenu',{clientX:r.left+50,clientY:r.top+50,bubbles:true,cancelable:true}));
  ok(document.querySelector('.ctx-menu')?.textContent.includes('Insert page after (same size)')&&document.querySelector('.ctx-menu')?.textContent.includes('Insert page before (same size)'),'Page menu insert actions missing');
});
await test('Insert pages: suggested page colours and any colour from the spectrum picker', async () => {
  const s=await doc(),p=s.pages[0];p.background='#f8f0dc';
  const job=app.insertPagesDialog(1,true); await wait(100);
  const theme=document.querySelector('select[aria-label="Page theme"]');
  ok(document.querySelector('.cd-swatch.on')?.title==="Same as the document's pages",'Same-as swatch not marked by default');
  document.querySelector('[aria-label="Page colour: Soft blue"]').click(); ok(theme.value==='#e7f5ff','Suggested colour not chosen');
  ok(document.querySelector('.cd-swatch.on')?.title==='Soft blue','Chosen suggestion not marked');
  document.querySelector('.cd-any-colour').click(); await wait(50); const code=document.querySelector('.cp-hex'); ok(code,'Spectrum picker did not open');
  code.value='#123456'; code.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await wait(50);
  ok(document.querySelector('.dialog'),'Enter in the colour code closed the whole window');ok(theme.value==='#123456' && theme.selectedOptions[0].textContent.includes('#123456'),'Picked colour not used for the page: '+theme.value);
  [...document.querySelectorAll('.dialog button')].find(x=>x.textContent==='Insert').click();await job;
  ok(s.pages[1].background==='#123456','Inserted page lost the picked colour: '+s.pages[1].background);
});
await test('Tabs: context Close all on empty strip, Close right/others, Cancel preserves remaining dirty tabs', async () => {
  const a=await doc('A.pdf'),b=await doc('B.pdf',true),c=await doc('C.pdf',true); app.tabMenu(new MouseEvent('contextmenu',{clientX:200,clientY:150}),b);
  ok(document.querySelector('.ctx-menu').textContent.includes('Close tabs to the right'),'Close right missing');document.querySelector('.ctx-menu').remove();
  b.markDirty();app.tabsEl.dispatchEvent(new MouseEvent('contextmenu',{clientX:800,clientY:150,bubbles:true,cancelable:true})); [...document.querySelectorAll('.ctx-item')].find(b=>b.textContent.includes('Close all')).click(); await wait(150);ok(document.querySelector('.dialog')?.textContent.includes('Unsaved changes'),'Normal save prompt missing');
  [...document.querySelectorAll('.dialog button')].find(x=>x.textContent==='Cancel').click();await wait(100);
  ok(!app.sessions.includes(a)&&app.sessions.includes(b)&&app.sessions.includes(c),'Cancel did not stop the batch');
  app.tabsEl.dispatchEvent(new MouseEvent('contextmenu',{clientX:800,clientY:150,bubbles:true,cancelable:true}));ok(document.querySelector('.ctx-menu').textContent.includes('Close all'),'Empty strip Close all missing');
});
await test('Session: persisted order, selected tabs, both pane positions, missing files and opt-out', async () => {
  await clean(); const root=await navigator.storage.getDirectory(),name=`owner-session-${Date.now()}`,folder=await root.getDirectoryHandle(name,{create:true});
  try {
    const handles=[];for(const name of ['Z.pdf','A.pdf','Missing.pdf']){const h=await folder.getFileHandle(name,{create:true}),w=await h.createWritable();await w.write(A.makePaperPdf({paper:'blank',title:name,w:595,h:842,pages:8}));await w.close();handles.push(h);await app.openHandle(h);}
    const z=app.sessions.find(s=>s.name==='Z.pdf'),a=app.sessions.find(s=>s.name==='A.pdf');app.moveTab(z,0);app.activate(z);app.viewer.setScale(1.5);app.viewer.goTo(5);app.viewer.scroller.scrollTop+=92;await wait(150);
    app.moveSessionToPane(a,1);app.viewer.setScale(2);app.viewer.goTo(6);await wait(150);await app.persistWorkspace();const state=await B.readWorkspace();ok(state.tabs[0].handle.name==='Z.pdf'&&state.split,'Order/split not stored');
    await folder.removeEntry('Missing.pdf');app.restoringWorkspace=true;await clean();app.restoringWorkspace=false;await app.restoreWorkspace();await wait(200);
    ok(app.sessions.length===2&&app.sessions[0].name==='Z.pdf','Order/missing-file skip failed');ok(app.session.name==='A.pdf'&&app.activePane===1,'Selected pane/tab not restored');ok(app.viewer.current===6&&app.viewer.scale===2,'Right pane reading state lost');ok(app.panes[0].viewer.current===5&&app.panes[0].viewer.scale===1.5,'Left pane reading state lost');
    B.saveSettings({reopenSession:false});app.restoringWorkspace=true;await clean();app.restoringWorkspace=false;await app.restoreWorkspace();ok(!app.sessions.length,'Session opt-out ignored');B.saveSettings({reopenSession:true});
  }finally{await clean();await root.removeEntry(name,{recursive:true});}
});
await clean();
export default { summary: { total: results.length, passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
