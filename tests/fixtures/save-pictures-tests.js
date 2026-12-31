// Saving must always keep a document's real content, say why when the normal way does not work, and never touch
// the original then. Pictures of pages are a last resort that is off. Also: what scrolling speed depends on.
const app=window.__pdfy, A=window.__api, B=window.__ownerBatch, results=[], wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(value,message)=>{if(!value)throw new Error(message);};
const until=async(test,message)=>{for(let i=0;i<160;i++){if(await test())return;await wait(50);}throw new Error(message);};
const blob=await(await fetch('/fixtures/normal.pdf')).blob();
async function test(name,run){console.log('TEST',name);try{await Promise.race([run(),wait(15000).then(()=>{throw new Error('Took over 15 seconds');})]);results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.message??e)});}finally{for(let i=0;i<5&&buttons().length;i++){buttons()[0].click();await wait(100);}}await fetch('/__save/test-progress.json',{method:'PUT',body:JSON.stringify({done:results.length,passed:results.filter(r=>r.ok).length,heapMB:0,results})});}
const closeAll=async()=>{for(const s of [...app.sessions]){s.dirty=false;await app.closeSession(s);}};
/** Stands in for a file on disk, and counts what is written to it. */
const disk=name=>{const h={kind:'file',name,writes:0,size:0,queryPermission:async()=>'granted',requestPermission:async()=>'granted',isSameEntry:async o=>o===h,getFile:async()=>h.file??new File([],name),createWritable:async()=>({write:async b=>{h.writes++;h.size=b.size;h.blob=b;},close:async()=>{},abort:async()=>{}})};return h;};
const box=id=>({id,kind:'rect',rect:[100,100,200,200],color:'#ff0000',opacity:1,width:2});
const buttons=()=>[...document.querySelectorAll('.overlay-bg .dialog-foot .btn')];
const press=async label=>{const find=()=>buttons().find(b=>b.textContent.startsWith(label));await until(find,`No "${label}" button, only ${buttons().map(b=>b.textContent)}`);find().click();};
const words=async b=>{const o=await A.openPdf(b,async()=>null);try{return{pages:o.pdf.numPages,text:(await(await o.pdf.getPage(4)).getTextContent()).items.map(i=>i.str).join(''),annots:(await(await o.pdf.getPage(1)).getAnnotations()).map(a=>a.subtype)};}finally{await o.close();}};
/** Opens a file the save engine refuses: it sees another number of pages than the viewer. */
async function refused(){await closeAll();const s=await app.openPdfBlob(blob,'lecture.pdf'),src=[...s.sources.values()][0],n=src.pdf.numPages;Object.defineProperty(src.pdf,'numPages',{get:()=>n+1,configurable:true});s.handle=disk('lecture.pdf');s.disk=null;s.addAnnots(s.pages[0],[box('a')]);return s;}
/** The same, and no clean copy can be made either. */
async function hopeless(){const s=await refused(),src=[...s.sources.values()][0];await s.keep(src);src.kept=src.blob=new Blob([new Uint8Array([1,2,3])]);return s;}
const picker=window.showSaveFilePicker;
try{
  await test('The reason is shown, and Cancel leaves the original untouched and the edits open',async()=>{
    const s=await refused(),original=s.handle,saving=app.saveSession(s);await until(()=>document.querySelector('.save-reason'),'No reason shown');
    check(/Why:.*damaged inside/.test(document.querySelector('.save-reason').textContent),'The reason is missing');await press('Cancel');
    check(await saving===false,'It said the file was saved');check(original.writes===0,'The original was overwritten');check(s.dirty&&s.pages[0].annots.some(a=>a.id==='a'),'The edits were lost');
  });
  await test('Save as writes a separate copy with the real text and the edits, asked for once',async()=>{
    const s=await refused(),original=s.handle,copy=disk('lecture (copy).pdf');let name='';window.showSaveFilePicker=async o=>{name=o.suggestedName;return copy;};
    const saving=app.saveSession(s);await press('Save as');check(await saving,'The copy was not saved');
    check(name==='lecture (copy).pdf',`Suggested name: ${name}`);check(copy.writes===1&&original.writes===0,'The wrong file was written');
    const got=await words(copy.blob);check(got.text.includes('needle4'),`The real text is gone: ${got.text}`);check(got.annots.includes('Square'),'The edit is missing');check(copy.size<blob.size*3,`The file grew to ${copy.size}`);
    copy.file=new File([copy.blob],copy.name);s.disk=null;s.addAnnots(s.pages[0],[box('b')]);check(await app.saveSession(s),'The second save failed');check(copy.writes===2&&original.writes===0,'The second save went to the wrong file');
  });
  await test('Choosing the original as the copy is refused',async()=>{
    const s=await refused(),original=s.handle;window.showSaveFilePicker=async()=>original;const saving=app.saveSession(s);await press('Save as');
    check(await saving===false&&original.writes===0,'The original was overwritten');
  });
  await test('Pictures are never made unless Settings allows it, and then only as a separate file marked not recommended',async()=>{
    check(B.getSettings().pictureSave===false,'It must be off to begin with');
    let s=await hopeless(),saving=app.saveSession(s);await until(()=>document.querySelector('.save-reason'),'No reason shown');
    check(buttons().length===1&&buttons()[0].textContent==='Close','It offered pictures');await press('Close');check(await saving===false&&s.handle.writes===0,'Something was written');
    let error='';try{await A.buildFile(s);}catch(e){error=e.name;}check(error==='SaveProblem',`An export made something: ${error}`);
    B.saveSettings({pictureSave:true});s=await hopeless();const original=s.handle,copy=disk('p.pdf');let name='';window.showSaveFilePicker=async o=>{name=o.suggestedName;return copy;};
    saving=app.saveSession(s);await until(()=>buttons().some(b=>/not recommended/.test(b.textContent)),'Not marked as not recommended');await press('Save as pictures');
    check(await saving&&copy.writes===1&&original.writes===0,'The wrong file was written');check(name==='lecture (pictures).pdf',name);
  });
  await test('A file rewritten, or deleted, by another program while open still saves normally',async()=>{
    const root=await navigator.storage.getDirectory(),put=async(h,b)=>{const w=await h.createWritable();await w.write(b);await w.close();};
    for(const how of ['rewritten','deleted']){await closeAll();const h=await root.getFileHandle(`${how}.pdf`,{create:true});await put(h,blob);await app.openHandle(h);await wait(300);const s=app.session;
      if(how==='rewritten')await put(h,blob);else await root.removeEntry(`${how}.pdf`);
      s.addAnnots(s.pages[0],[box('a')]);const r=await A.buildFile(await s.snapshotForSave(),{},undefined,undefined,async()=>false);const got=await words(r.blob);
      check(got.text.includes('needle4')&&got.annots.includes('Square'),`${how}: content lost`);check(!r.warnings.length,`${how}: ${r.warnings}`);s.dirty=false;}
    await root.removeEntry('rewritten.pdf').catch(()=>{});
  });
  await test('A file changed by another program is not replaced without asking, but the same content again is no reason to ask',async()=>{
    await closeAll();const s=await app.openPdfBlob(blob,'lecture.pdf'),src=[...s.sources.values()][0];const h=s.handle=disk('lecture.pdf');s.disk={size:blob.size,when:1,print:async()=>'x'};
    s.disk.print=async()=>{const d=await crypto.subtle.digest('SHA-256',await(await s.keep(src)).arrayBuffer());return[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('');};
    h.file=new File([blob],h.name,{lastModified:2});s.addAnnots(s.pages[0],[box('a')]);check(await app.saveSession(s)&&h.writes===1,'The same content again stopped the save');
    s.disk={size:blob.size,when:1,print:async()=>'x'};h.file=new File([blob,'more'],h.name,{lastModified:3});s.addAnnots(s.pages[0],[box('b')]);
    let saving=app.saveSession(s);await press('Cancel');check(await saving===false&&h.writes===1,'It replaced the other program’s version');
    const other=disk('mine.pdf');window.showSaveFilePicker=async()=>other;saving=app.saveSession(s);await press('Save as');check(await saving&&other.writes===1&&h.writes===1,'Save as wrote to the wrong file');
  });
  await test('A healthy file saves in place without a question',async()=>{
    await closeAll();const s=await app.openPdfBlob(blob,'lecture.pdf');s.handle=disk('lecture.pdf');s.addAnnots(s.pages[0],[box('a')]);
    check(await app.saveSession(s),'Not saved');check(s.handle.writes===1&&!document.querySelector('.overlay-bg'),'It asked, or did not write');
  });
  await test('Pages sit on whole screen pixels, and Settings can turn that off',async()=>{
    await closeAll();await app.openPdfBlob(blob,'lecture.pdf');const v=app.viewer,k=devicePixelRatio,whole=n=>Math.abs(n*k-Math.round(n*k))<.05;
    const drawn=async scale=>{v.setScale(scale);await until(()=>[...v.views.values()].some(p=>p.canvas&&p.renderedAt===scale&&!p.needsRender),'Not drawn');return[...v.views.values()].filter(p=>p.canvas&&p.renderedAt===scale);};
    for(const scale of [.83,1.17,1.5])for(const p of await drawn(scale)){check(whole(parseFloat(p.el.style.left))&&whole(parseFloat(p.el.style.top)),`Between pixels at ${scale}`);check(Math.abs(p.canvas.getBoundingClientRect().width*k-p.canvas.width)<.1,`Resampled at ${scale}`);}
    B.saveSettings({sharpScroll:false});await until(()=>[...v.views.values()].some(p=>p.canvas&&!p.needsRender&&!p.canvas.style.width),'Turning it off changed nothing');B.saveSettings({sharpScroll:true});
    await until(()=>[...v.views.values()].some(p=>p.canvas&&!p.needsRender&&p.canvas.style.width),'Turning it on again changed nothing');
  });
  await test('Night and sepia are painted once, true colours stay readable, and Settings can turn that off',async()=>{
    const v=app.viewer,p=[...v.views.values()].find(p=>p.canvas),at=c=>[...__api.pixelsOf(c,2,2)].join(),was=at(p.canvas),look=()=>p.looks.get(p.canvas);let last=null;
    for(const mode of ['night','sepia']){app.setReading(mode);await until(()=>look()&&look()!==last,`${mode} not painted`);last=look();check(last.isConnected&&at(last)!==was,`${mode} looks the same`);check(at(p.canvas)===was,'The true colours changed');check(getComputedStyle(last).filter==='none',`${mode} still uses a filter`);}
    app.setReading('night');B.saveSettings({fastColours:false});await until(()=>!p.looks.size,'Off kept the painted look');check(getComputedStyle(p.canvas).filter.includes('invert'),'Off must use the filter');
    B.saveSettings({fastColours:true});await until(()=>look(),'On again must paint');check(getComputedStyle(look()).filter==='none','On again uses a filter');
    app.setReading('normal');await until(()=>!p.looks.size,'The painted look stayed');check(!document.querySelector('.page canvas.look')&&getComputedStyle(p.canvas).display!=='none','The normal look did not come back');
  });
}finally{window.showSaveFilePicker=picker;B.saveSettings({pictureSave:false,sharpScroll:true,fastColours:true});app.setReading('normal');await closeAll();}
export default{summary:{passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length},results};
