// Creates tests/fixtures/other-editor.pdf: a page with annotations the way other PDF editors make
// them. A picture placed as a Stamp annotation (as Xodo and Acrobat do), an ink stroke and a line.
// Used by tests/fixtures/new-features-tests.js. Run: node tests/make-stamp-fixture.mjs
import { PDFDocument, StandardFonts, PDFName, PDFHexString, rgb } from '@cantoo/pdf-lib';
import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const page = doc.addPage([612, 792]);
page.drawText('A page edited in another PDF app', { x: 60, y: 730, size: 20, font });
for (let l = 0; l < 6; l++) page.drawText('The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs.', { x: 60, y: 690 - l * 18, size: 11, font });

// A 40×24 picture: left half red, right half blue, as raw RGB pixels.
const W = 40, H = 24;
const raw = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 3;
  if (x < W / 2) { raw[i] = 220; raw[i + 1] = 30; raw[i + 2] = 30; } else { raw[i] = 20; raw[i + 1] = 60; raw[i + 2] = 210; }
}
const ctx = doc.context;
const image = ctx.register(ctx.stream(deflateSync(raw), { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' }));
// The appearance draws the picture over its whole box, in its own coordinates, as other apps do.
const ap = ctx.register(ctx.stream('q 160 0 0 96 0 0 cm /Im1 Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 160, 96], Resources: { XObject: { Im1: image } } }));
const stamp = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [300, 300, 460, 396], F: 4, Name: 'Image', AP: { N: ap } }));
const ctxDict = ctx.lookup(stamp);
ctxDict.set(PDFName.of('Contents'), PDFHexString.fromText('Picture'));

// An ink stroke and a line from another app, each with its own look.
const inkAp = ctx.register(ctx.stream('1 0 0 RG 3 w 1 J 100 200 m 150 260 l 200 200 l S', { Type: 'XObject', Subtype: 'Form', BBox: [90, 190, 210, 270] }));
const ink = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Ink', Rect: [90, 190, 210, 270], F: 4, C: [1, 0, 0], InkList: [[100, 200, 150, 260, 200, 200]], BS: { W: 3 }, AP: { N: inkAp } }));
const lineAp = ctx.register(ctx.stream('0 0 1 RG 2 w 100 150 m 400 150 l S', { Type: 'XObject', Subtype: 'Form', BBox: [95, 145, 405, 155] }));
const line = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Line', Rect: [95, 145, 405, 155], F: 4, C: [0, 0, 1], L: [100, 150, 400, 150], BS: { W: 2 }, AP: { N: lineAp } }));
page.node.set(PDFName.of('Annots'), ctx.obj([stamp, ink, line]));
void rgb;

await writeFile(new URL('./fixtures/other-editor.pdf', import.meta.url), await doc.save());
console.log('Wrote tests/fixtures/other-editor.pdf');
