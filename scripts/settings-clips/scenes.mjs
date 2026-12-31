// What is filmed for each clip. "-off" and "-on" are the same movement with the setting off and on.
const plain = { smootherZoom: true, sharpScroll: true, fastColours: true, lowMemoryRendering: false, wheelZooms: false };
/** Turns of the wheel: how many, how far each, how long between them. */
const turns = async (t, n, dy, gap, ctrl = false) => { for (let i = 0; i < n; i++) { const from = Date.now(); void t.wheel(dy, ctrl); await t.wait(Math.max(0, gap - (Date.now() - from))); } };
const zoomInAndOut = (n, gap) => async t => { await t.ctrl(true); await t.wait(300); await turns(t, n, -100, gap, true); await t.wait(1000); await turns(t, n, 100, gap, true); await t.wait(900); await t.ctrl(false); };
const start = (scale, page = 0, down = 0) => `__pdfy.viewer.setScale(${scale}); await wait(300); __pdfy.viewer.goTo(${page}, ${down})`;
/** The wheel moves the page a step at a time, and each step glides, as it does under a hand. */
const glide = `const sc=__pdfy.viewer.scroller, turn=async(n,dy)=>{for(let i=0;i<n;i++){sc.scrollBy({top:dy,behavior:'smooth'});await wait(170)}}; await wait(300); await turn(7,120); await wait(700); await turn(7,-120); await wait(800);`;
/** Holds a zoom without laying the pages out, as while the wheel turns. */
const zoomTo = `const V=__pdfy.viewer,r=V.scroller.getBoundingClientRect(); V.previewZoom(v,r.left+r.width*.5,r.top+r.height*.45); clearTimeout(V.zoomTimer)`;

export const SCENES = {
  'wheel-scrolls': { settings: plain, before: start(1.1, 0, 60), play: t => t.run(glide) },
  'wheel-zooms': { settings: { ...plain, wheelZooms: true }, before: start(1.1, 0, 60), play: async t => { await t.wait(300); await turns(t, 4, -100, 170); await t.wait(1000); await turns(t, 4, 100, 170); await t.wait(1000); } },
  'smooth-zoom-off': { settings: { ...plain, smootherZoom: false }, before: start(1.1, 1), play: zoomInAndOut(5, 130) },
  'smooth-zoom-on': { settings: plain, before: start(1.1, 1), play: zoomInAndOut(5, 130) },
  'memory-off': { settings: plain, before: start(1.2, 3, 0), play: zoomInAndOut(8, 90) },
  'memory-on': { settings: { ...plain, lowMemoryRendering: true }, before: start(1.2, 3, 0), play: zoomInAndOut(8, 90) },
  'night-off': { settings: plain, before: `__pdfy.setReading('night'); ${start(1.6, 1)}`, measured: '__pdfy.viewer.scroller.scrollTop=v+1930' },
  'night-on': { settings: plain, before: `__pdfy.setReading('night'); ${start(1.6, 1)}`, measured: '__pdfy.viewer.scroller.scrollTop=v+1930' },
  'card-off': { settings: plain, before: start(1.6), measured: zoomTo },
  'card-on': { settings: plain, before: start(1.6), measured: zoomTo },
  'words': { settings: plain, before: start(5, 0, 735) },
  'colour-normal': { settings: plain, size: '900,700', before: start(1, 0, 0) },
  'colour-night': { settings: plain, size: '900,700', before: `__pdfy.setReading('night'); ${start(1, 0, 0)}` },
  'colour-sepia': { settings: plain, size: '900,700', before: `__pdfy.setReading('sepia'); ${start(1, 0, 0)}` },
};
