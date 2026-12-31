// A lesson's own buttons (start again, back, next) work with Pan in Edit, by real mouse clicks, while the rest of
// the lesson is still chosen and moved like any other object.
const app=window.__pdfy, results=[], wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(value,message)=>{if(!value)throw new Error(message);};
const until=async(test,message)=>{for(let i=0;i<120;i++){const v=await test();if(v)return v;await wait(50);}throw new Error(message);};
const mouse=(type,x,y,buttons=0)=>window.__cdp('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!buttons?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1});
const click=async(x,y)=>{await mouse('mouseMoved',x,y);await mouse('mousePressed',x,y,1);await mouse('mouseReleased',x,y);await wait(60);};
async function test(name,run){console.log('TEST',name);try{await Promise.race([run(),wait(15000).then(()=>{throw new Error('Took over 15 seconds');})]);results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.message??e)});}await fetch('/__save/test-progress.json',{method:'PUT',body:JSON.stringify({done:results.length,passed:results.filter(r=>r.ok).length,heapMB:0,results})});}
const plan={title:'Splitting',width:400,height:200,caption_height:80,caption_size:16,steps:[{title:'One',caption:'First words'},{caption:'Second words'},{caption:'Third words'}],shapes:[{type:'rect',x:0,y:0,w:60,h:60,fill:'#ff0000'},{type:'rect',from:3,x:200,y:0,w:50,h:50,fill:'#0000ff'}]};
for(const s of [...app.sessions]){s.dirty=false;await app.closeSession(s);}
window.__ownerBatch.saveSettings({agentAccess:true});
const s=await app.openPdfBlob(await(await fetch('/fixtures/normal.pdf')).blob(),'lesson.pdf');
await window.__agentConnector.call('add_lesson',{document_id:s.id,page:1,rect:[60,380,520,740],lesson:plan},'Test',[]);
app.viewer.setScale(1);app.viewer.goTo(0);
const part=()=>document.querySelector('.media-lesson[data-step]'),step=()=>part()?.dataset.step,button=label=>part().querySelector(`[aria-label="${label}"]`);
const press=async label=>{const r=button(label).getBoundingClientRect();await click(r.left+r.width/2,r.top+r.height/2);};
const annot=()=>s.pages[0].annots.find(a=>a.media);
try{
  await until(part,'The lesson did not appear');
  await test('Next, back and start again work with Pan in Edit, and choose nothing',async()=>{
    app.setMode('edit');app.tools.setTool('hand');await wait(150);check(app.viewer.scroller.dataset.mode==='hand','Pan is not on');
    const was=JSON.stringify(annot().rect);check(step()==='1','It must start at step 1');
    await press('Next');check(step()==='2',`Next: step ${step()}`);await press('Next');check(step()==='3',`Next again: step ${step()}`);
    await press('Back');check(step()==='2',`Back: step ${step()}`);await press('Restart');check(step()==='1',`Restart: step ${step()}`);
    check(!app.viewer.selection,'A button also chose the lesson');check(JSON.stringify(annot().rect)===was,'A button moved the lesson');
  });
  await test('The buttons still work while the lesson is chosen',async()=>{
    app.viewer.select(s.pages[0].id,annot().id);await wait(80);await press('Next');check(step()==='2',`Next: step ${step()}`);app.viewer.select(null);
  });
  await test('Elsewhere on the lesson a click chooses it, and a drag moves it',async()=>{
    const r=part().getBoundingClientRect(),x=r.left+r.width*.4,y=r.top+r.height*.4,before=step();await click(x,y);
    check(app.viewer.selection?.annotId===annot().id,'A click did not choose it');check(step()===before,'A click on the lesson changed the step');
    const x0=annot().rect[0];await mouse('mouseMoved',x,y);await mouse('mousePressed',x,y,1);for(let i=1;i<=6;i++)await mouse('mouseMoved',x+i*8,y,1);await mouse('mouseReleased',x+48,y);await wait(150);
    check(annot().rect[0]>x0+20,`It did not move: ${annot().rect[0]} from ${x0}`);
  });
  await test('A drawing tool draws over the buttons instead of pressing them',async()=>{
    app.tools.setTool('pen');await wait(80);const before=step(),n=s.pages[0].annots.length,r=button('Next').getBoundingClientRect(),x=r.left+4,y=r.top+r.height/2;
    await mouse('mouseMoved',x,y);await mouse('mousePressed',x,y,1);for(let i=1;i<=5;i++)await mouse('mouseMoved',x+i*4,y+i,1);await mouse('mouseReleased',x+20,y+5);await wait(150);
    check(step()===before,'The pen pressed a button');check(s.pages[0].annots.length===n+1,'The pen did not draw');app.tools.setTool('hand');
  });
  await test('Read mode works as before: a click anywhere on the lesson goes on',async()=>{
    app.setMode('view');await wait(150);const before=+step(),r=part().getBoundingClientRect();await click(r.left+r.width*.4,r.top+r.height*.4);check(+step()===before+1,`Step ${step()} after ${before}`);
  });
}finally{app.setMode('view');for(const x of [...app.sessions]){x.dirty=false;await app.closeSession(x);}window.__ownerBatch.saveSettings({agentAccess:false});}
export default{summary:{passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length},results};
