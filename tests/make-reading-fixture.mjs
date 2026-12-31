// reading.pdf: chapters inside chapters, a running header, page numbers, two columns, a footnote mark,
// a hyphenated word and a page without text. Used by the Contents and Read aloud tests.
import { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { writeFileSync } from 'node:fs';

const doc = await PDFDocument.create();
const body = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold);
const pages = [];
const page = (n) => {
  const p = doc.addPage([595, 842]);
  p.drawText('Physiology notes, spring term', { x: 72, y: 806, size: 9, font: body });
  p.drawText(String(n), { x: 292, y: 30, size: 9, font: body });
  pages.push(p);
  return p;
};
const lines = (p, list, x, y, size = 12) => list.forEach((t, i) => p.drawText(t, { x, y: y - i * size * 1.25, size, font: body }));

let p = page(1);
p.drawText('Chapter 1: The heart', { x: 72, y: 740, size: 22, font: bold });
lines(p, ['The heart is a muscular pump. It moves about 5 L of blood every minute', 'at rest, and Dr. Harvey described its circu-', 'lation in 1628.'], 72, 700);
p.drawText('1', { x: 72 + body.widthOfTextAtSize('lation in 1628.', 12) + 0.5, y: 674, size: 7, font: body });
lines(p, ['Each beat has two phases, called systole and diastole.'], 72, 630);
p = page(2);
p.drawText('Valves', { x: 72, y: 740, size: 16, font: bold });
lines(p, ['The left column comes first.', 'It has two sentences in it.'], 72, 700);
lines(p, ['The right column comes second.', 'It ends the page.'], 320, 700);
p = page(3);
p.drawText('Chapter 2: The lungs', { x: 72, y: 740, size: 22, font: bold });
lines(p, ['Air reaches the alveoli through the bronchi.'], 72, 700);
p = doc.addPage([595, 842]); pages.push(p);
p.drawRectangle({ x: 100, y: 300, width: 300, height: 200, color: rgb(0.8, 0.85, 0.9) });
p = page(5);
p.drawText('Chapter 3: The kidneys', { x: 72, y: 740, size: 22, font: bold });
lines(p, ['Each kidney holds about a million nephrons.'], 72, 700);

const tree = [
  ['Chapter 1: The heart', 0, [['1.1 Structure', 0, [['Chambers', 0, [['Left ventricle', 0], ['Right ventricle', 0]]], ['Walls', 0]]], ['1.2 Valves', 1, [['Mitral valve', 1], ['Aortic valve', 1]]], ['1.3 The cardiac cycle', 1]]],
  ['Chapter 2: The lungs', 2, [['2.1 Airways', 2], ['2.2 Gas exchange', 2, [['Alveoli', 2]]]]],
  ['Chapter 3: The kidneys', 4, [['3.1 Nephrons', 4], ['3.2 Filtration', 4]]],
  ['Glossary', 4], ['Index', 4],
];
const ctx = doc.context;
function build(items, parent) {
  const refs = items.map(() => ctx.nextRef());
  let total = 0;
  items.forEach(([title, at, kids], i) => {
    const d = ctx.obj({ Parent: parent, Dest: [pages[at].ref, PDFName.of('XYZ'), null, 780, null] });
    d.set(PDFName.of('Title'), PDFHexString.fromText(title));
    if (i) d.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < items.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
    if (kids) { const k = build(kids, refs[i]); d.set(PDFName.of('First'), k.first); d.set(PDFName.of('Last'), k.last); d.set(PDFName.of('Count'), ctx.obj(k.total)); total += k.total; }
    ctx.assign(refs[i], d);
    total++;
  });
  return { first: refs[0], last: refs.at(-1), total };
}
const root = ctx.nextRef(), top = build(tree, root);
ctx.assign(root, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: top.total }));
doc.catalog.set(PDFName.of('Outlines'), root);
writeFileSync('tests/fixtures/reading.pdf', await doc.save());
