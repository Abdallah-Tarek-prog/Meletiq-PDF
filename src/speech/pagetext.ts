// Turns a PDF page into what a person would read out loud: sentences in reading order, each with
// the boxes it covers on the page, without page numbers, repeated headers or footnote marks.

import type { PDFDocumentProxy } from '../core/engine';

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Spoken { text: string; boxes: Box[]; /** Milliseconds of quiet afterwards. */ pause: number; lang: string }

interface Seg { from: number; to: number; u0: number; u1: number }
interface Line { text: string; segs: Seg[]; v: number; size: number; u0: number; u1: number; font: string; far: boolean }
interface Item { str: string; dir: string; transform: number[]; width: number; fontName: string; hasEOL: boolean }

const LONGEST = 300;
const BULLET = /^\s*(?:[•●▪■◦‣∙➢➤✓✔–-]|\(?(?:\d{1,2}|[a-zA-Z]|[ivx]{1,4})[.)])\s/;
const SHORT_FORM = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|Figs?|figs?|Eqs?|Sec|Ch|No|Vol|al|vs|cf|approx|pp?|e\.g|i\.e|[A-Z])\.\s*$/;

/** The sentences of one page. "seen" carries headers and footers from page to page, so they are said once. */
export async function spokenPage(pdf: PDFDocumentProxy, index: number, seen: Set<string>): Promise<Spoken[]> {
  const page = await pdf.getPage(index + 1);
  const content = await page.getTextContent();
  const items = (content.items as unknown as Item[]).filter(i => typeof i.str === 'string');
  const [vx0, vy0, vx1, vy1] = page.view;
  page.cleanup();

  // Most pages run one way. Text at another angle is a watermark or a stamp in the margin.
  const turns = new Map<number, number>();
  const turnOf = (i: Item) => Math.round(Math.atan2(i.transform[1], i.transform[0]) * 180 / Math.PI);
  for (const i of items) if (i.str.trim()) turns.set(turnOf(i), (turns.get(turnOf(i)) ?? 0) + i.str.length);
  const turn = [...turns].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180);

  const corners = [[vx0, vy0], [vx1, vy1]].map(([x, y]) => -x * sin + y * cos);
  const bottom = Math.min(...corners), top = Math.max(...corners), edge = (top - bottom) * 0.08;

  const lines: Line[] = [];
  let line: Line | null = null;
  for (const it of items) {
    if (!it.str.trim()) { if (line && it.str && !line.text.endsWith(' ')) line.text += ' '; if (it.hasEOL) line = null; continue; }
    if (turnOf(it) !== turn) continue;
    const x = it.transform[4], y = it.transform[5];
    const size = Math.hypot(it.transform[2], it.transform[3]) || 10;
    const u = x * cos + y * sin, v = -x * sin + y * cos, end = u + it.width;
    const rtl = it.dir === 'rtl';
    const joins = line && Math.abs(v - line.v) < Math.max(size, line.size) * 0.6 && (rtl || (u >= line.u1 - size * 0.6 && u - line.u1 < size * 3));
    if (line && joins) {
      const small = size < line.size * 0.78 && v > line.v + line.size * 0.15 && /^[\d,*†‡–-]+$/.test(it.str.trim());
      if (small) {
        // A raised number after a word is a footnote; after a single letter or a digit it is a power.
        const power = /(?:^|[^\p{L}])(?:\p{L}|\d+)$/u.test(line.text) && /^\d$/.test(it.str.trim());
        if (power) line.text += it.str.trim() === '2' ? ' squared' : it.str.trim() === '3' ? ' cubed' : ` to the power of ${it.str.trim()}`;
        line.u1 = Math.max(line.u1, end);
        if (it.hasEOL) line = null;
        continue;
      }
      if (!rtl && u - line.u1 > size * 0.18 && !line.text.endsWith(' ')) line.text += ' ';
      line.segs.push({ from: line.text.length, to: line.text.length + it.str.length, u0: u, u1: end });
      line.text += it.str;
      line.u0 = Math.min(line.u0, u); line.u1 = Math.max(line.u1, end);
      if (size > line.size) { line.size = size; line.v = v; }
    } else {
      const far: boolean = !!line && Math.abs(v - line.v) < size * 0.6;
      line = { text: it.str, segs: [{ from: 0, to: it.str.length, u0: u, u1: end }], v, size, u0: u, u1: end, font: it.fontName, far };
      lines.push(line);
    }
    if (it.hasEOL) line = null;
  }

  const kept = lines.filter(l => {
    const t = l.text.trim();
    if (!/[\p{L}\p{N}]/u.test(t)) return false;
    if (l.v < top - edge && l.v > bottom + edge) return true;
    if (/^\W*(?:page\s*)?(?:\d{1,4}|[ivxl]{1,6})(?:\s*(?:of|\/)\s*\d+)?\W*$/i.test(t)) return false;
    const key = t.replace(/\d+/g, '#').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Lines into paragraphs. The gap, the size, the font and the shape of the line before all count.
  const widest = Math.max(0, ...kept.map(l => l.u1 - l.u0));
  const paragraphs: Line[][] = [];
  kept.forEach((l, i) => {
    const p = kept[i - 1];
    const ended = p && /[.!?:;"”)]\s*$/.test(p.text), capital = /^\s*["“(]?[\p{Lu}\p{N}]/u.test(l.text);
    const drop = p ? p.v - l.v : 0;
    const starts = !p || l.far || BULLET.test(l.text) || Math.abs(l.size - p.size) > p.size * 0.12
      || drop > Math.max(p.size, l.size) * 1.9 || (drop < 0 && (ended || capital))
      || (capital && !ended && (l.font !== p.font || p.u1 - p.u0 < widest * 0.6)) || (capital && ended && p.u1 - p.u0 < widest * 0.75);
    if (starts) paragraphs.push([l]); else paragraphs[paragraphs.length - 1].push(l);
  });

  const lang = languageOf(kept.map(l => l.text).join(' '));
  const body = [...kept].sort((a, b) => a.size - b.size)[kept.length >> 1]?.size ?? 11;
  const toBox = (l: Line, u0: number, u1: number): Box => {
    const pts = [[u0, l.v - l.size * 0.26], [u1, l.v + l.size * 0.86]].map(([u, v]) => [u * cos - v * sin, u * sin + v * cos]);
    return { x0: Math.min(pts[0][0], pts[1][0]), y0: Math.min(pts[0][1], pts[1][1]), x1: Math.max(pts[0][0], pts[1][0]), y1: Math.max(pts[0][1], pts[1][1]) };
  };

  const out: Spoken[] = [];
  for (const para of paragraphs) {
    let text = '';
    const spans: { from: number; to: number; line: Line }[] = [];
    for (const l of para) {
      if (/\p{Ll}-\s*$/u.test(text) && /^\p{Ll}/u.test(l.text)) text = text.replace(/-\s*$/, '');
      else if (text && !text.endsWith(' ')) text += ' ';
      spans.push({ from: text.length, to: text.length + l.text.length, line: l });
      text += l.text;
    }
    const pieces = sentences(text);
    pieces.forEach(([from, to], i) => {
      const said = text.slice(from, to).trim();
      if (!/[\p{L}\p{N}]/u.test(said)) return;
      const boxes = spans.filter(s => s.from < to && s.to > from).map(s => {
        const at = (n: number) => {
          const k = n - s.from, seg = s.line.segs.find(g => k <= g.to) ?? s.line.segs[s.line.segs.length - 1];
          return seg.u0 + (seg.u1 - seg.u0) * Math.max(0, Math.min(1, (k - seg.from) / Math.max(1, seg.to - seg.from)));
        };
        const whole = lang === 'ar' || lang === 'he';
        return toBox(s.line, whole || from <= s.from ? s.line.u0 : at(from), whole || to >= s.to ? s.line.u1 : at(to));
      });
      const last = i === pieces.length - 1;
      out.push({ text: said, boxes, lang, pause: !last ? 220 : para[0].size > body * 1.15 ? 700 : 480 });
    });
  }
  return out;
}

/** Start and end of each sentence. Short forms such as "Dr." do not end one, and very long ones are shared out at a comma. */
export function sentences(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const s of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    const prev = out[out.length - 1], end = s.index + s.segment.length;
    const before = prev ? text.slice(prev[0], prev[1]) : '';
    if (prev && (SHORT_FORM.test(before) || !/\p{L}/u.test(before) || !/[\p{L}\p{N}]/u.test(s.segment))) prev[1] = end;
    else out.push([s.index, end]);
  }
  return out.flatMap(([a, b]) => {
    const parts: [number, number][] = [];
    while (b - a > LONGEST) {
      const window = text.slice(a, a + LONGEST);
      const cut = [/^.*[;:—](?=\s)/s, /^.*,(?=\s)/s, /^.*\s/s].map(r => r.exec(window)?.[0].length ?? 0).find(n => n > LONGEST / 3) ?? LONGEST;
      parts.push([a, a + cut]);
      a += cut;
    }
    return [...parts, [a, b] as [number, number]];
  });
}

const COMMON: Record<string, string> = {
  en: 'the of and to in is that for it with as was are this be by on not from or have which', fr: 'le la les des et est une dans que pour qui sur pas avec sont par plus au ce',
  de: 'der die das und ist nicht ein eine zu den mit von auf im dem des sich auch als', es: 'el los las que una por con para es del se como más su lo pero este',
};

export function languageOf(text: string): string {
  const count = (r: RegExp) => text.match(r)?.length ?? 0;
  const latin = count(/\p{Script=Latin}/gu);
  const others: [string, number][] = [['ar', count(/\p{Script=Arabic}/gu)], ['he', count(/\p{Script=Hebrew}/gu)], ['ru', count(/\p{Script=Cyrillic}/gu)], ['ja', count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) * 3], ['zh', count(/\p{Script=Han}/gu) * 2], ['ko', count(/\p{Script=Hangul}/gu) * 2], ['hi', count(/\p{Script=Devanagari}/gu)]];
  const [other, n] = others.sort((a, b) => b[1] - a[1])[0];
  if (n > latin) return other;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = (l: string) => { const set = new Set(COMMON[l].split(' ')); return words.filter(w => set.has(w)).length; };
  const en = score('en');
  const [best, top] = ['fr', 'de', 'es'].map(l => [l, score(l)] as const).sort((a, b) => b[1] - a[1])[0];
  // English unless another language clearly wins, so formulas and short titles stay with the main voice.
  return top > 4 && top > en * 2 ? best : 'en';
}
