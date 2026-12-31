// Marked words inside a text box, such as highlighted ones. They belong to the text and not to a place on the
// page, so they stay on the same words when the box is moved, turned, resized, copied or typed in.

export type MarkKind = 'highlight' | 'underline' | 'strikeout' | 'squiggly';

/** from and to count the letters the box shows. */
export interface TextMark { kind: MarkKind; from: number; to: number; color: string; opacity?: number }

const KINDS: MarkKind[] = ['highlight', 'underline', 'strikeout', 'squiggly'];
const alike = (a: TextMark, b: TextMark) => a.kind === b.kind && a.color === b.color && (a.opacity ?? 1) === (b.opacity ?? 1);
const inOrder = (a: TextMark, b: TextMark) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.from - b.from;

/** Whether all these letters already have this very mark. */
export function isMarked(marks: TextMark[] | undefined, m: TextMark): boolean {
  let at = m.from;
  for (const x of (marks ?? []).filter(x => alike(x, m)).sort(inOrder)) if (x.from <= at) at = Math.max(at, x.to);
  return at >= m.to;
}

/** Marks these letters, in place of another mark of the same kind. Letters that all have this very mark lose it. */
export function setMark(marks: TextMark[] | undefined, m: TextMark): TextMark[] | undefined {
  const cut = (marks ?? []).flatMap(x => (x.kind !== m.kind ? [x] : [{ ...x, to: Math.min(x.to, m.from) }, { ...x, from: Math.max(x.from, m.to) }].filter(y => y.to > y.from)));
  const out: TextMark[] = [];
  for (const x of (isMarked(marks, m) ? cut : [...cut, m]).sort(inOrder)) {
    const last = out[out.length - 1];
    if (last && alike(last, x) && x.from <= last.to) out[out.length - 1] = { ...last, to: Math.max(last.to, x.to) };
    else out.push(x);
  }
  return out.length ? out : undefined;
}

/** The marks after the text was changed: they stay on their words, and go with words that were deleted. */
export function moveMarks(marks: TextMark[] | undefined, before: string, after: string): TextMark[] | undefined {
  if (!marks || before === after) return marks;
  const most = Math.min(before.length, after.length);
  let head = 0, tail = 0;
  while (head < most && before[head] === after[head]) head++;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  // Everything from head to end was replaced by what is now between head and end + shift.
  const end = before.length - tail, shift = after.length - before.length;
  const out = marks.map(m => ({
    ...m,
    from: m.from >= end ? m.from + shift : m.from <= head ? m.from : end + shift,
    to: m.to <= head ? m.to : m.to >= end ? m.to + shift : head,
  })).filter(m => m.to > m.from);
  return out.length ? out : undefined;
}

/** Marks read from a file, which can say anything. */
export function cleanMarks(v: unknown): TextMark[] | undefined {
  if (!Array.isArray(v) || v.length > 20_000) return undefined;
  const place = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1e6;
  const out = v.flatMap((m): TextMark[] => {
    if (!m || typeof m !== 'object' || !KINDS.includes(m.kind) || !place(m.from) || !place(m.to) || m.to <= m.from || !/^#[0-9a-f]{6}$/i.test(String(m.color))) return [];
    const opacity = typeof m.opacity === 'number' && m.opacity >= 0 && m.opacity <= 1 ? { opacity: m.opacity } : {};
    return [{ kind: m.kind, from: m.from, to: m.to, color: String(m.color), ...opacity }];
  });
  return out.length ? out : undefined;
}
