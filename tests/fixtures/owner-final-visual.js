const app=window.__pdfy,A=window.__api,B=window.__ownerBatch,wait=ms=>new Promise(r=>setTimeout(r,ms));
for(const s of [...app.sessions]){s.dirty=false;await app.closeSession(s);}
await app.openPdfBlob(A.makePaperPdf({title:'Study',paper:'grid',background:'#f8f0dc',w:595,h:842,pages:3}),'Study.pdf');
await wait(300);await window.__shot('owner-reading-status');
app.setMode('edit');app.tools.setTool('temporary-ink');await wait(100);await window.__shot('owner-temporary-options');
await window.__cdp('Emulation.setDeviceMetricsOverride',{width:640,height:850,deviceScaleFactor:1,mobile:false});await wait(150);await window.__shot('owner-narrow-options');
void app.settingsDialog('pages');await wait(150);await window.__shot('owner-settings-pages');document.querySelector('.dialog-foot .primary').click();
void app.insertPagesDialog(0);await wait(150);await window.__shot('owner-insert-theme');[...document.querySelectorAll('.dialog-foot .btn')].find(b=>b.textContent==='Cancel').click();
await window.__cdp('Emulation.clearDeviceMetricsOverride',{});
for(const s of [...app.sessions]){s.dirty=false;await app.closeSession(s);}
await fetch('/__save/test-progress.json',{method:'PUT',body:JSON.stringify({done:1,passed:1,results:[{ok:true,name:'Final desktop and narrow screenshots captured'}]})});
export default {summary:{passed:1,failed:0},results:[{ok:true,name:'Captured reading controls, temporary pen, narrow layout, settings and page theme'}]};
