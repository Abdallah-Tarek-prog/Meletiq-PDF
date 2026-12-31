// CLI tests for the live model. No browser, external files or desktop session.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
const src = `
  export { Session } from './src/core/session.ts';
  export { pageTool, searchDocument } from './src/features/agentPages.ts';
  export { agentDrawing } from './src/features/agentDrawing.ts';`;
const result = await build({
  stdin: { contents: src, loader: 'ts', resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'cli', setup(b) {
    // Reject unexpected calls to browser-only PDF, font or canvas services.
    b.onResolve({filter: /\/(engine|jobs|box|images|convert|rescale|createdoc|math)$/}, args => ({ path: args.path, namespace: 'browser' }));
    b.onLoad({filter: /.*/, namespace: 'browser'}, () => ({
      contents: "const unavailable=()=>{throw Error('browser-only')}; export const marksFor=()=>({}),openPdf=unavailable,buildFile=unavailable,annotationLooks=unavailable,fitMarkdown=unavailable,assetFromBlob=unavailable,makeImageAnnot=unavailable,renderSavedPage=unavailable,withSavedPdf=unavailable,rescalePage=unavailable,makePaperPdf=unavailable,PAPERS=[],mathBoxSize=unavailable,texToSvg=unavailable;"
    }));
  }}]
});
const { Session, pageTool, searchDocument, agentDrawing } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const s = new Session('Example.pdf');
const p = s.blankPage(720,405);
s.pages=[p,s.blankPage(612,792)];
const check=()=>assert.ok(s.pages.includes(p));
const page=(name,args={})=>pageTool(name,args,s,p,check);
const draw=(name,args)=>agentDrawing(name,args,s,p,'Agent: Test',[],check);
const elements=[
 {type:'text',text:'Vanishing gradients',color:'#bb0011',font_size:16,rect:[10,20,170,60]},
 {type:'arrow',points:[[20,120],[230,120]],dash:'dash'},
 {type:'ellipse',fill:'#aabbcc',rect:[305,100,350,150]},
 {type:'highlight',rect:[42,54,150,66]}
];
await assert.rejects(draw('draw_elements',{elements:[...elements,{type:'text',rect:[-1,1,50,50]}]}));
assert.equal(p.annots.length,0);
assert.equal(s.dirty,false);
const batch=await draw('draw_elements',{elements});
assert.equal(p.annots.length,4);
s.undo(); assert.equal(p.annots.length,0); s.redo();
const annotation_id=batch.annotations[0].annotation_id;
await draw('update_annotation',{annotation_id,text:'Chain rule',bold:true});
assert.equal(p.annots[0].bold,true);
assert.deepEqual((await searchDocument(s,{query:'CHAIN RULE'},check)).matches,[{page:1,snippet:'Chain rule'}]);
await draw('remove_annotation',{annotation_id});
assert.equal(p.annots.length,3);s.undo();
p.annots[0].author='Owner';
await assert.rejects(draw('remove_annotation',{annotation_id}),/agent/);
await page('add_bookmark',{title:'Backpropagation'});
assert.equal(s.bookmarks.length,1);s.undo();assert.equal(s.bookmarks.length,0);
assert.deepEqual((await page('extend_page',{bottom:50,right:60})).box,[0,-50,780,405]);
s.undo();assert.equal(p.crop,null);
await assert.rejects(page('crop_page',{rect:[0,0,901,405]}));
await page('crop_page',{rect:[10,10,600,300]});assert.equal(p.crop[2],600);s.undo();
await page('rotate_page',{degrees:90});assert.equal(p.rotate,90);s.undo();
await page('move_page',{to_page:2});assert.equal(s.pages[1],p);s.undo();
await page('duplicate_page');assert.equal(s.pages.length,3);
assert.notEqual(s.pages[1].annots[0].id,p.annots[0].id);s.undo();
assert.equal(s.pages.length,2);
console.log('Passed drawing, rollback, annotation edits, ownership, search, bookmarks, margins, crop, rotation, move, duplication and undo.');
