// Independent-review regressions. Real input for gestures, menus, clipboard and typing.
const app=window.__pdfy,A=window.__api,B=window.__ownerBatch,results=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const ok=(v,m)=>{if(!v)throw Error(m);};
async function until(f,m='condition'){for(let i=0;i<200;i++){const v=await f();if(v)return v;await wait(30);}throw Error('Timed out: '+m);}
async function clean(){app.tools.cancel();await app.tools.settle();if(app.pageEditor.isOpen)app.pageEditor.close();if(app.splitView)app.toggleSplitView();for(const s of [...app.sessions]){s.dirty=false;await app.closeSession(s);}window.getSelection().removeAllRanges();}
async function doc(){await clean();B.saveSettings({reopenSession:true,reopenAtLastPage:true,smootherZoom:true});const s=await app.openPdfBlob(A.makePaperPdf({title:'Checks',paper:'lined',w:595,h:842,pages:8}),'Checks.pdf');app.setMode('edit');app.tools.setTool('hand');app.viewer.setScale(1);await wait(300);return s;}
async function test(name,run){console.log('TEST',name);try{await run();results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.stack??e)});}finally{app.tools.cancel();document.querySelectorAll('.overlay-bg,.ctx-menu').forEach(e=>e.remove());await clean();}await fetch('/__save/test-progress.json',{method:'PUT',body:JSON.stringify({done:results.length,passed:results.filter(r=>r.ok).length,results})});}
const mouse=(type,x,y,buttons=type==='mouseReleased'?0:1,button='left')=>window.__cdp('Input.dispatchMouseEvent',{type,x,y,buttons,button,clickCount:1});
async function drag(x,y,ex,ey){await mouse('mouseMoved',x,y,0);await mouse('mousePressed',x,y);for(let i=1;i<=8;i++)await mouse('mouseMoved',x+(ex-x)*i/8,y+(ey-y)*i/8);await mouse('mouseReleased',ex,ey);await wait(60);}
async function key(key,code,vk,modifiers=0){for(const type of ['keyDown','keyUp'])await window.__cdp('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,modifiers});}
function point(p,x,y){const v=app.viewer.views.get(p.id),r=v.el.getBoundingClientRect(),m=v.vp.m;return[r.left+m[0]*x+m[2]*y+m[4],r.top+m[1]*x+m[3]*y+m[5]];}
async function png(){const c=document.createElement('canvas');c.width=c.height=90;c.getContext('2d').fillRect(0,0,90,90);return new Promise(r=>c.toBlob(r));}
async function pasteImage(){const dt=new DataTransfer();dt.items.add(new File([await png()],'paste.png',{type:'image/png'}));document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));}
function menu(text){const b=[...document.querySelectorAll('.ctx-item')].find(b=>b.textContent.includes(text));ok(b,'Missing menu: '+text);b.click();}
await test('Zoom: 10,000 pages at 64x, recenter, go-to, history and restored logical position',async()=>{
  await clean();const s=new A.Session('Long.pdf');s.pages=Array.from({length:10000},()=>s.blankPage(595,842));app.add(s);const v=app.viewer;
  app.zoomInput.value='6400%';app.zoomInput.dispatchEvent(new Event('change'));v.goTo(5000);await wait(500);
  ok(v.scale===64&&v.current===5000,'Long document reduced zoom or lost navigation');ok(v.sizer.offsetHeight<=4_000_000,'Native scroll extent unbounded');
  const top=v.logicalTop();v.scroller.scrollTop+=1_200_000;await wait(100);ok(Math.abs(v.logicalTop()-top-1_200_000)<2,'Recentring jumped logical position');
  const saved=v.viewState();v.goTo(900);await wait(60);v.restoreView(saved);await wait(100);ok(Math.abs(v.logicalTop()-saved.top)<2&&v.scale===64,'Deep reading state was lost');
  v.goTo(900);s.visits.read(s.pages[900].id,0);v.goTo(5000);v.back();await wait(100);ok(v.current===900,'History lost the logical page');
  const pages=[...v.views.values()];ok(pages.length<=3,'Too many high-zoom pages mounted');ok(pages.some(p=>p.canvas&&p.renderedAt===64),'High zoom never rendered');
  const pixels=pages.reduce((n,p)=>n+(p.canvas?.width??0)*(p.canvas?.height??0)+(p.detail?.width??0)*(p.detail?.height??0),0);ok(pixels<30_000_000,'Canvas memory exceeded 30 MP');
});
await test('Zoom: Ctrl+wheel and percentage render 256x and 1000x; smoothing off keeps neighbours',async()=>{
  await doc();const v=app.viewer,r=v.scroller.getBoundingClientRect();app.zoomInput.value='25600%';app.zoomInput.dispatchEvent(new Event('change'));await wait(600);ok(v.scale===256&&[...v.views.values()].some(p=>p.detail?.width),'256x sharp viewport missing');
  v.scroller.dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:-100,clientX:r.left+200,clientY:r.top+150,bubbles:true,cancelable:true}));ok(v.zoomScale>256&&v.scale===256&&v.scroller.classList.contains('zooming'),'Wheel did not preview above old limit');v.finishZoom();
  app.zoomInput.value='100000%';app.zoomInput.dispatchEvent(new Event('change'));await wait(600);ok(v.scale===1000&&[...v.views.values()].some(p=>p.detail?.width),'1000x sharp viewport missing');
  B.saveSettings({smootherZoom:false});v.setScale(1);v.goTo(3);await wait(400);ok(v.views.size>=2,'Disabling smoother zoom disabled neighbour caching');
});
await test('Low-memory rendering updates open pages and restores sharp detail when disabled', async () => {
  const session = await doc();
  const viewer = app.viewer;
  viewer.setScale(10);
  viewer.goTo(1);
  const view = await until(() => {
    const current = viewer.views.get(session.pages[1].id);
    return current?.detail && current;
  }, 'sharp detail at high zoom');
  const detail = view.detail;
  const basePixels = view.canvas.width * view.canvas.height;
  try {
    B.saveSettings({ lowMemoryRendering: true });
    await until(() => view.canvas && view.canvas.width * view.canvas.height <= 3_000_000, 'smaller page canvas');
    ok(view.canvas.width * view.canvas.height < basePixels, 'Page canvas did not shrink');
    ok(!view.detail && detail.width === 0 && detail.height === 0, 'Old detail canvas retained its backing store');
  } finally {
    B.saveSettings({ lowMemoryRendering: false });
  }
  await until(() => view.detail?.width, 'restored sharp detail');
});
await test('Paste: converted pages, facing right page, text and objects use the pointer page without scrolling',async()=>{
  const s=await doc();await A.convertPages(s,s.pages,'dark','neutral',()=>true);app.viewer.setLayout('facing');app.viewer.setScale(.65);app.viewer.goTo(4);await wait(350);
  const p=s.pages[5],v=app.viewer.views.get(p.id),r=v.el.getBoundingClientRect();await mouse('mouseMoved',r.left+80,r.top+100,0);const top=app.viewer.logicalTop();await pasteImage();await until(()=>p.annots.some(a=>a.kind==='image'&&a.image?.width===90),'converted-page paste');
  ok(s.pages.every(q=>q===p||!q.annots.some(a=>a.image?.width===90)),'Paste changed another page');ok(app.viewer.logicalTop()===top,'Paste jumped');
  const dt=new DataTransfer();dt.setData('text/plain','Current right page');document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));await wait(80);ok(p.annots.some(a=>a.text==='Current right page'),'Text used stale left/current page');
  const text=p.annots.find(a=>a.text==='Current right page');app.viewer.select(p.id,text.id);window.getSelection().removeAllRanges();app.viewer.scroller.focus();await key('c','KeyC',67,2);await wait(100);await key('v','KeyV',86,2);await until(()=>p.annots.filter(a=>a.kind==='text').length===2,'system object copy/paste');
});
await test('Paste: ribbon text and right-click image use frozen point and focused floating pane',async()=>{
  // The hidden test browser has no clipboard permission, so an in-memory clipboard stands in for the system one.
  let held=[];const clip=navigator.clipboard;clip.writeText=async t=>{held=[{types:['text/plain'],getType:async()=>new Blob([t],{type:'text/plain'})}];};clip.write=async items=>{held=items;};clip.read=async()=>held;
  const left=await doc();const right=app.newDocument();app.moveSessionToPane(right,1);app.setSplitLayout('float');app.viewer.setScale(2);await wait(250);
  const host=app.viewer.scroller.getBoundingClientRect(),x=host.left+100,y=host.top+100;await mouse('mouseMoved',x,y,0);await navigator.clipboard.writeText('Ribbon text');await app.pasteFromClipboard();ok(right.pages[0].annots.some(a=>a.text==='Ribbon text'),'Ribbon ignored text');
  await navigator.clipboard.write([new ClipboardItem({'image/png':await png()})]);document.elementFromPoint(x,y+160).dispatchEvent(new MouseEvent('contextmenu',{clientX:x,clientY:y+160,bubbles:true,cancelable:true}));menu('Paste'); // on the page itself, below the pasted text, like a real right-clickawait until(()=>right.pages[0].annots.some(a=>a.kind==='image'),'right-click paste');ok(left.pages.every(p=>!p.annots.length),'Floating paste changed underlying document');
});
await test('Highlight: click selects, drag selects underlying text, no resize or movement',async()=>{
  await clean();const s=await app.openPdfBlob(await(await fetch('/fixtures/normal.pdf')).blob(),'Text.pdf');app.viewer.setScale(1);app.tools.setTool('hand');await wait(500);const p=s.pages[0],v=app.viewer.views.get(p.id),span=[...v.textHost.querySelectorAll('span')].find(s=>s.textContent.trim().length>10),r=span.getBoundingClientRect(),page=v.el.getBoundingClientRect();
  const q=[r.left-page.left,r.top-page.top,r.right-page.left,r.top-page.top,r.left-page.left,r.bottom-page.top,r.right-page.left,r.bottom-page.top].map((n,i)=>i%2?p.view[3]-n:n),a={id:'mark',kind:'highlight',quads:[q],rect:[Math.min(q[0],q[2]),Math.min(q[1],q[5]),Math.max(q[0],q[2]),Math.max(q[1],q[5])],color:'#ffd400',opacity:.5,width:1};s.addAnnots(p,[a]);const before=JSON.stringify(a);
  await mouse('mousePressed',r.left+4,r.top+r.height/2);await mouse('mouseReleased',r.left+4,r.top+r.height/2);ok(app.viewer.selectedAnnot()?.annot.id==='mark','Click did not select');ok(!v.selG.querySelector('.sel-handle'),'Highlight exposes resize handles');
  await drag(r.left+3,r.top+r.height/2,r.right-3,r.top+r.height/2);ok(window.getSelection().toString().trim().length>3,'Highlight blocked text drag');ok(JSON.stringify(p.annots.find(a=>a.id==='mark'))===before,'Highlight moved');
});
await test('Insert: same-size context action is one click, themed, before/after and undoable',async()=>{
  const s=await doc(),p=s.pages[0];p.paper='grid';p.background='#202124';const v=app.viewer.views.get(p.id),r=v.el.getBoundingClientRect();
  for(const side of ['after','before']){const v=await until(()=>app.viewer.views.get(p.id),'page view'),r=v.el.getBoundingClientRect();v.el.dispatchEvent(new MouseEvent('contextmenu',{clientX:r.left+30,clientY:r.top+30,bubbles:true,cancelable:true}));menu(`Insert page ${side}`);await until(()=>s.pages.length===9,'one-click insert');ok(!document.querySelector('.dialog'),'Same-size action opened a chooser');const n=s.pages[side==='before'?0:1];ok(n.paper==='grid'&&n.background==='#202124'&&n.view[2]===595&&n.view[3]===842,'Same-size page changed size/theme');s.undo();ok(s.pages.length===8,'Insert did not undo');}
});
await test('Close-window cancellation at third dirty tab leaves every tab and persisted workspace intact',async()=>{
  await doc();const tabs=[app.session,app.newDocument(),app.newDocument()];tabs.forEach(s=>s.markDirty());const closing=app.closeAllForExit();
  for(let i=0;i<3;i++){await until(()=>document.querySelector('.dialog'),'save prompt');const label=i===2?'Cancel':"Don't save";[...document.querySelectorAll('.dialog button')].find(b=>b.textContent===label).click();await wait(50);}
  ok(!await closing,'Exit ignored Cancel');ok(tabs.every(s=>app.sessions.includes(s)),'Cancel closed earlier tabs');
});
await test('Lost mouse/pen release and split capture/blur do not leave selection blocked',async()=>{
  await doc();const v=app.viewer,r=v.scroller.getBoundingClientRect(),target=document.elementFromPoint(r.left+20,r.top+40);app.tools.setTool('pen');target.dispatchEvent(new PointerEvent('pointerdown',{pointerId:71,pointerType:'pen',button:0,buttons:1,bubbles:true,clientX:r.left+20,clientY:r.top+40}));
  target.dispatchEvent(new PointerEvent('pointerdown',{pointerId:72,pointerType:'mouse',isPrimary:true,button:0,buttons:1,bubbles:true,clientX:r.left+30,clientY:r.top+50}));window.dispatchEvent(new PointerEvent('pointerup',{pointerId:72,pointerType:'mouse',button:0,buttons:0}));ok(app.tools.pointerId===null&&!app.tools.gesture,'Stale foreign-pointer gesture blocked mouse');
  app.moveSessionToPane(app.newDocument(),1);const bar=document.querySelector('.pane-divider'),b=bar.getBoundingClientRect();await mouse('mousePressed',b.left+b.width/2,b.top+100);window.dispatchEvent(new Event('blur'));await mouse('mouseReleased',b.left,b.top+100);ok(!document.querySelector('.resizing-panes,.pane-divider.dragging'),'Divider left no-select class');
  app.setSplitLayout('float');const edge=document.querySelector('.float-edge.e-se'),e=edge.getBoundingClientRect();await mouse('mousePressed',e.left+1,e.top+1);window.dispatchEvent(new Event('blur'));await mouse('mouseReleased',e.left+1,e.top+1);ok(!document.querySelector('.document-col.moving,.document-col.resizing'),'Floating drag left no-select class');
});
await test('Typing at either page edge stays clipped; auxiliary text is not browser-selectable',async()=>{
  const s=await doc(),v=app.viewer,p=s.pages[0],pv=v.views.get(p.id),before=v.scroller.scrollWidth;app.tools.setTool('text');
  for(const x of [2,592]){const [cx,cy]=point(p,x,600);await mouse('mousePressed',cx,cy);await mouse('mouseReleased',cx,cy);const ta=await until(()=>pv.el.querySelector('.inline-editor'),'edge editor');await window.__cdp('Input.insertText',{text:'Long edge text '.repeat(30)});ok(pv.el.scrollLeft===0&&v.scroller.scrollWidth===before,'Typing widened or scrolled page');ok(getComputedStyle(pv.svg).userSelect==='none','Annotation text remains browser-selectable');await key('Escape','Escape',27);app.tools.setTool('text');}
});
await test('Auto-correct keeps real words and Markdown Backspace remembers rejected spelling',async()=>{
  const s=await doc(),p=s.pages[0],v=app.viewer.views.get(p.id);B.saveSettings({autocorrect:true,autoCapitalize:false});localStorage.removeItem('pdfy.autocorrectIgnore');const a={id:'md',kind:'text',markdown:true,rect:[30,400,330,650],text:'',fontSize:12,color:'#111111',width:0,opacity:1};app.tools.openEditor(v,a,true);const editor=await until(()=>document.querySelector('.md-editable'));editor.focus();
  for(const text of ['lightening ','therefor ','teh ']){for(const char of text)await window.__cdp('Input.insertText',{text:char});}ok(editor.textContent==='lightening therefor the ','Real word changed or spelling not corrected');await key('Backspace','Backspace',8);ok(editor.textContent.endsWith('teh '),'Markdown Backspace did not restore original');ok(JSON.parse(localStorage.getItem('pdfy.autocorrectIgnore')??'[]').includes('teh'),'Rejected Markdown word not remembered');
});
await test('Ctrl+Tab goes to the last tab used, like Alt+Tab, and further back while Ctrl is held',async()=>{
  await clean();const mk=n=>app.openPdfBlob(A.makePaperPdf({title:n,paper:'lined',w:595,h:842,pages:1}),n+'.pdf');
  const a=await mk('Alpha'),b=await mk('Bravo'),c=await mk('Charlie');
  app.activate(a);app.activate(c);await wait(50);
  const ctrlTab=async(shift=false)=>{await window.__cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:2});await window.__cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:2|(shift?8:0)});await window.__cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:2|(shift?8:0)});};
  const release=()=>window.__cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:0});
  await ctrlTab();await release();await wait(50);ok(app.session===a,'Ctrl+Tab did not go to the last tab used (Alpha)');
  await ctrlTab();await release();await wait(50);ok(app.session===c,'A second Ctrl+Tab did not come back (Charlie)');
  await ctrlTab();await ctrlTab();await release();await wait(50);ok(app.session===b,'Holding Ctrl and pressing Tab twice did not reach the older tab (Bravo)');
  await ctrlTab();await release();await wait(50);ok(app.session===c,'After choosing Bravo, Ctrl+Tab did not return to Charlie');
});
await test('Tabs arranged by hand keep their order when more tabs open; A–Z again after all tabs close',async()=>{
  await clean();const mk=n=>app.openPdfBlob(A.makePaperPdf({title:n,paper:'lined',w:595,h:842,pages:1}),n+'.pdf');
  const names=()=>app.sessions.map(s=>s.name).join(',');
  const a=await mk('Alpha'),b=await mk('Bravo'),c=await mk('Charlie');ok(names()==='Alpha.pdf,Bravo.pdf,Charlie.pdf','Opening is not A–Z at first');
  app.moveTab(c,0);ok(names()==='Charlie.pdf,Alpha.pdf,Bravo.pdf','Moving the tab did not work');
  await mk('Aardvark');ok(names()==='Charlie.pdf,Alpha.pdf,Bravo.pdf,Aardvark.pdf','Opening a file re-sorted hand-arranged tabs');
  await clean();await mk('Zulu');await mk('Mike');ok(names()==='Mike.pdf,Zulu.pdf','A–Z did not return after closing every tab');
});
await test('Ctrl+I picks temporary ink, and pressing it again goes back to Pan',async()=>{
  await clean();await app.openPdfBlob(A.makePaperPdf({title:'Ink',paper:'lined',w:595,h:842,pages:1}),'Ink.pdf');
  document.activeElement?.blur?.();
  await key('i','KeyI',73,2);await wait(50);ok(app.tools.tool==='temporary-ink','Ctrl+I did not pick temporary ink: '+app.tools.tool);
  await key('i','KeyI',73,2);await wait(50);ok(app.tools.tool!=='temporary-ink','A second Ctrl+I did not turn temporary ink off');
  await key('i','KeyI',73,0);await wait(50);ok(app.tools.tool==='pen','Plain I no longer picks the normal ink pen: '+app.tools.tool);
});
await test('Space glides smoothly to the next whole page at the same zoom; tall pages go a screen at a time',async()=>{
  await clean();const s=await app.openPdfBlob(A.makePaperPdf({title:'Slides',paper:'blank',w:842,h:595,pages:8}),'Slides.pdf');
  const v=app.viewer;v.setLayout('continuous');v.setFit('page');await wait(300);const scale=v.scale;v.scroller.focus();v.setLogicalTop(0);await wait(100);
  const space=async(shift=false)=>{const m=shift?8:0;await window.__cdp('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,text:' ',modifiers:m});await window.__cdp('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32,modifiers:m});};
  await space();await wait(90);const mid=v.logicalTop(),goal=v.rows[1].y-14;
  ok(mid>2&&mid<goal-2,`No glide in between (at ${Math.round(mid)} of ${Math.round(goal)})`);
  await wait(600);ok(Math.abs(v.logicalTop()-goal)<2,`Space did not land on page 2's top: ${Math.round(v.logicalTop())} vs ${Math.round(goal)}`);
  ok(v.scale===scale,'Space changed the zoom');
  await space();await wait(700);ok(Math.abs(v.logicalTop()-(v.rows[2].y-14))<2,'Second Space did not land on page 3: '+JSON.stringify({top:v.logicalTop(),r1:v.rows[1],r2y:v.rows[2].y,viewH:v.scroller.clientHeight}));
  await space(true);await wait(700);ok(Math.abs(v.logicalTop()-(v.rows[1].y-14))<2,'Shift+Space did not go back to page 2');
  v.setScale(scale*3);await wait(300);v.setLogicalTop(v.rows[1].y-14);await wait(100);const before=v.logicalTop();
  await space();await wait(700);const moved=v.logicalTop()-before;
  ok(moved>v.scroller.clientHeight*.6&&v.logicalTop()<v.rows[2].y-14,`Tall page: moved ${Math.round(moved)} px, should be about a screen and stay on page 2`);
});
await clean();
export default{summary:{passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length},results};
