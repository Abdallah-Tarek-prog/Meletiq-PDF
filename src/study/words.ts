// The words of a text box as they stand on the page: drawing their marks, and finding the letter under the pointer.

import type { TextMark } from '../core/marks';

/** Drawings and tick boxes inside a note have no letters to mark. */
const NOT_WORDS = 'svg, .math-wait, .md-check, .md-math-error';

/** The pieces of text in a box, in reading order. */
function textsIn(root: Node): Text[] {
  const out: Text[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : (n as Element).matches(NOT_WORDS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP),
  });
  while (walk.nextNode()) out.push(walk.currentNode as Text);
  return out;
}

/** All the letters marks are counted in. */
export const lettersOf = (root: Node) => textsIn(root).map(t => t.data).join('');

function styleOf(m: TextMark): string {
  if (m.kind === 'highlight') {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(m.color.slice(i, i + 2), 16));
    return `background-color:rgba(${r},${g},${b},${m.opacity ?? 1});-webkit-print-color-adjust:exact;print-color-adjust:exact`;
  }
  const line = m.kind === 'strikeout' ? 'line-through' : m.kind === 'squiggly' ? 'underline wavy' : 'underline';
  return `text-decoration:${line} ${m.color};text-decoration-thickness:max(1px,.07em);text-decoration-skip-ink:none`;
}

/** Wraps the words of a box, so that the pointer meets the words and not the empty space beside them, and draws their marks. */
export function dressWords(root: Node, marks: TextMark[] = []) {
  let at = 0;
  for (const node of textsIn(root)) {
    const start = at, text = node.data, end = at += text.length;
    // The line breaks between the blocks of a note are not shown.
    if (!text.trim() && (text.includes('\n') || !marks.length)) continue;
    const here = marks.filter(m => m.from < end && m.to > start);
    const cuts = [...new Set([start, end, ...here.flatMap(m => [m.from, m.to]).filter(p => p > start && p < end)])].sort((a, b) => a - b);
    const words = document.createElement('span');
    words.className = 'words';
    for (let i = 0; i + 1 < cuts.length; i++) {
      let piece: Node = document.createTextNode(text.slice(cuts[i] - start, cuts[i + 1] - start));
      for (const m of here) {
        if (m.from > cuts[i] || m.to < cuts[i + 1]) continue;
        const span = document.createElement('span');
        span.style.cssText = styleOf(m);
        span.append(piece);
        piece = span;
      }
      words.append(piece);
    }
    node.replaceWith(words);
  }
}

/** The box some words on the page belong to, or null for text that is not in one. */
export const boxOfWords = (node: Node | null): HTMLElement | null => {
  const el = node instanceof Element ? node : node?.parentElement;
  return el?.closest('.overlay') ? el.closest<HTMLElement>('.annot-text, .md-box') : null;
};

/** Each selected piece of text in a box, and which of its letters are selected. */
function* chosenIn(root: Node, range: Range): Generator<{ node: Text; from: number; to: number; at: number }> {
  let at = 0;
  for (const node of textsIn(root)) {
    if (range.intersectsNode(node)) {
      const from = node === range.startContainer ? range.startOffset : 0, to = node === range.endContainer ? range.endOffset : node.length;
      if (to > from) yield { node, from, to, at };
    }
    at += node.length;
  }
}

/** Which letters of a box are selected. */
export function lettersChosen(root: Node, range: Range): { from: number; to: number } | null {
  const parts = [...chosenIn(root, range)], last = parts[parts.length - 1];
  return last ? { from: parts[0].at + parts[0].from, to: last.at + last.to } : null;
}

/** Where the selected words of a box are in the window, line by line. */
export function placesChosen(root: Node, range: Range): DOMRect[] {
  return [...chosenIn(root, range)].flatMap(({ node, from, to }) => {
    const part = document.createRange();
    part.setStart(node, from);
    part.setEnd(node, to);
    return [...part.getClientRects()];
  });
}

export interface Caret { node: Text; offset: number }

/** The place between two letters of a box nearest to a point. Above the box that is its start, and below it its end. */
export function caretNear(root: HTMLElement, x: number, y: number): Caret | null {
  const texts = textsIn(root).filter(t => t.parentElement?.closest('.words'));
  if (!texts.length) return null;
  const hit = (px: number, py: number): Caret | null => {
    const r = document.caretRangeFromPoint?.(px, py);
    return r && texts.includes(r.startContainer as Text) ? { node: r.startContainer as Text, offset: r.startOffset } : null;
  };
  const straight = hit(x, y);
  if (straight) return straight;
  const range = document.createRange();
  const lines = texts.flatMap(node => { range.selectNodeContents(node); return [...range.getClientRects()].map(r => ({ node, r })); }).filter(l => l.r.width > 0 && l.r.height > 0);
  if (!lines.length) return null;
  const first = texts[0], last = texts[texts.length - 1];
  if (y < Math.min(...lines.map(l => l.r.top))) return { node: first, offset: 0 };
  if (y > Math.max(...lines.map(l => l.r.bottom))) return { node: last, offset: last.length };
  const gap = ({ r }: { r: DOMRect }) => Math.max(r.left - x, 0, x - r.right) + Math.max(r.top - y, 0, y - r.bottom) * 3;
  const near = lines.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  const inside = hit(Math.max(near.r.left + 0.5, Math.min(near.r.right - 0.5, x)), Math.max(near.r.top + 1, Math.min(near.r.bottom - 1, y)));
  if (inside) return inside;
  // Something else covers the words there, such as a frame around them: measure the letters one by one.
  let best: Caret = { node: near.node, offset: 0 }, bestD = Infinity;
  for (let i = 0; i < near.node.length; i++) {
    range.setStart(near.node, i);
    range.setEnd(near.node, i + 1);
    const r = range.getBoundingClientRect(), dy = Math.max(r.top - y, 0, y - r.bottom) * 3;
    for (const [edge, offset] of [[r.left, i], [r.right, i + 1]]) {
      const d = Math.abs(edge - x) + dy;
      if (d < bestD) { bestD = d; best = { node: near.node, offset }; }
    }
  }
  return best;
}

/** The whole word around a place in the text. */
export function wordAround({ node, offset }: Caret): { from: number; to: number } | null {
  const letter = (i: number) => /[\p{L}\p{N}'’-]/u.test(node.data[i] ?? '');
  let from = offset, to = offset;
  while (from > 0 && letter(from - 1)) from--;
  while (to < node.length && letter(to)) to++;
  return to > from ? { from, to } : null;
}
