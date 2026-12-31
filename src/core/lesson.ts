// Interactive lessons: pictures or simple shapes shown one step at a time, with a caption that changes in place.
// A lesson is plain data. Every value is checked when it is read, and nothing in it can load or run anything.
// Nothing here touches the screen, so the page, the saved file's picture, the connector and the tests share it.

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Raw = Record<string, unknown>;
type Point = [number, number];

export interface LessonStep { title?: string; caption: string; /** A PNG or JPEG as a data address, shown behind the shapes in this step only. */ picture?: string }

export const SHAPE_FIELDS = {
  rect: ['x', 'y', 'w', 'h', 'round', 'fill'], ellipse: ['x', 'y', 'w', 'h', 'fill'], line: ['points', 'arrow'], polygon: ['points', 'fill'],
  text: ['x', 'y', 'text', 'size', 'weight', 'align'], grid: ['x', 'y', 'cell', 'rows', 'colors'],
} as const;
export type ShapeType = keyof typeof SHAPE_FIELDS;
/** Fields every shape may have. from and to are the first and last step it shows in. */
const COMMON = ['type', 'from', 'to', 'effect', 'delay', 'color', 'thickness', 'opacity', 'dash'];

export interface LessonShape {
  type: ShapeType;
  from: number;
  /** Unset means until the end. */
  to?: number;
  effect?: 'fade' | 'draw' | 'none';
  /** Part of the step's time to wait before it comes in, from 0 to 0.9. */
  delay?: number;
  color?: string; fill?: string; thickness?: number; opacity?: number; dash?: boolean;
  x?: number; y?: number; w?: number; h?: number; round?: number; points?: Point[]; arrow?: boolean;
  text?: string; size?: number; weight?: number; align?: 'left' | 'center' | 'right';
  /** A board of squares: each row is a word of digits, and each digit picks a colour. */
  cell?: number; rows?: string[]; colors?: string[];
}

export interface Lesson {
  v: 1;
  title: string;
  /** Size of the drawing in its own units, with y going down. The caption gets caption_height more underneath. */
  width: number; height: number;
  background: string;
  caption_height: number; caption_size: number; title_color: string;
  /** How long a step takes to come in, in milliseconds. */
  ms: number;
  steps: LessonStep[];
  shapes: LessonShape[];
}

export const LESSON_FILE = /\.lesson\.json$/i;
export const MAX_LESSON_MB = 20;
const MAX_STEPS = 100, MAX_SHAPES = 2000, MAX_POINTS = 2000, MAX_PICTURE = 8 * 1024 * 1024;
const INK = '#101c2b';
/** Room at the right end of the caption for Restart, Back and Next, in the lesson's units. */
export const CONTROLS = { size: 46, gap: 8, edge: 20 };

// ---- Reading ----

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

/** A lesson from a file, a connector call or the editor. Says what is wrong and where. */
export function readLesson(data: unknown): Lesson {
  if (typeof data === 'string') {
    if (data.length > MAX_LESSON_MB * 1024 * 1024) throw new Error(`Lessons are limited to ${MAX_LESSON_MB} MB.`);
    try { data = JSON.parse(data); } catch { throw new Error('This is not a lesson file.'); }
  }
  if (!isObject(data)) throw new Error('A lesson must be an object with steps.');
  const only = (o: Raw, allowed: readonly string[], where: string) => {
    const extra = Object.keys(o).find(k => o[k] !== undefined && !allowed.includes(k));
    if (extra !== undefined) throw new Error(`${where}: ${extra.slice(0, 60)} is not accepted. Use: ${allowed.join(', ')}.`);
  };
  const num = (o: Raw, key: string, where: string, min: number, max: number, usual?: number): number => {
    const v = o[key] ?? usual;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`${where}: ${key} must be a number from ${min} to ${max}.`);
    return v;
  };
  const maybe = (o: Raw, key: string, where: string, min: number, max: number) => (o[key] === undefined || o[key] === null ? undefined : num(o, key, where, min, max));
  const whole = (o: Raw, key: string, where: string, min: number, max: number, usual?: number) => { const v = num(o, key, where, min, max, usual); if (!Number.isInteger(v)) throw new Error(`${where}: ${key} must be a whole number.`); return v; };
  const words = (v: unknown, name: string, where: string, max: number, empty = false): string => {
    if (typeof v !== 'string' || v.length > max || (!empty && !v.trim())) throw new Error(`${where}: ${name} must be ${empty ? '' : 'nonempty '}text, at most ${max} characters.`);
    return v;
  };
  const colour = (v: unknown, name: string, where: string): string => {
    if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${where}: ${name} must be a colour such as #1f3fa8.`);
    return v.toLowerCase();
  };
  const oneOf = <T extends string>(v: unknown, name: string, where: string, list: readonly T[]): T => { if (!list.includes(v as T)) throw new Error(`${where}: ${name} must be one of ${list.join(', ')}.`); return v as T; };

  const top = 'Lesson';
  only(data, ['v', 'title', 'width', 'height', 'background', 'caption_height', 'caption_size', 'title_color', 'ms', 'steps', 'shapes'], top);
  if (data.v !== undefined && data.v !== 1) throw new Error('This lesson was made by a newer version of the app.');
  const width = num(data, 'width', top, 100, 8000, 1280), height = num(data, 'height', top, 50, 8000, 560);
  if (!Array.isArray(data.steps) || !data.steps.length || data.steps.length > MAX_STEPS) throw new Error(`Lesson: steps must list 1 to ${MAX_STEPS} steps.`);
  const steps = data.steps.map((s: unknown, i): LessonStep => {
    const where = `Step ${i + 1}`;
    if (!isObject(s)) throw new Error(`${where} must be an object with a caption.`);
    only(s, ['title', 'caption', 'picture'], where);
    const out: LessonStep = { caption: words(s.caption ?? '', 'caption', where, 2000, true) };
    if (s.title !== undefined && s.title !== '') out.title = words(s.title, 'title', where, 200);
    if (s.picture !== undefined && s.picture !== null) {
      if (typeof s.picture !== 'string' || s.picture.length > MAX_PICTURE * 1.4 || !/^data:image\/(png|jpeg);base64,[a-z0-9+/]+={0,2}$/i.test(s.picture)) throw new Error(`${where}: picture must be a PNG or JPEG of at most 8 MB, as a data address.`);
      out.picture = s.picture;
    }
    return out;
  });
  const list = data.shapes ?? [];
  if (!Array.isArray(list) || list.length > MAX_SHAPES) throw new Error(`Lesson: shapes must list at most ${MAX_SHAPES} shapes.`);
  const FAR = 20000;
  const shapes = list.map((s: unknown, i): LessonShape => {
    const where = `Shape ${i + 1}`;
    if (!isObject(s)) throw new Error(`${where} must be an object with a type.`);
    const type = oneOf(s.type, 'type', where, Object.keys(SHAPE_FIELDS) as ShapeType[]), own = SHAPE_FIELDS[type] as readonly string[];
    only(s, [...COMMON, ...own], where);
    const from = whole(s, 'from', where, 1, steps.length, 1), out: LessonShape = { type, from };
    if (s.to !== undefined && s.to !== null) out.to = whole(s, 'to', where, from, steps.length);
    if (s.effect !== undefined) out.effect = oneOf(s.effect, 'effect', where, ['fade', 'draw', 'none'] as const);
    for (const [key, min, max] of [['delay', 0, 0.9], ['thickness', 0, 200], ['opacity', 0, 1]] as const) { const v = maybe(s, key, where, min, max); if (v !== undefined) out[key] = v; }
    if (s.color !== undefined && s.color !== null) out.color = colour(s.color, 'color', where);
    if (s.fill !== undefined && s.fill !== null) out.fill = colour(s.fill, 'fill', where);
    if (s.dash !== undefined) { if (typeof s.dash !== 'boolean') throw new Error(`${where}: dash must be true or false.`); out.dash = s.dash; }
    if (own.includes('x')) { out.x = num(s, 'x', where, -FAR, FAR); out.y = num(s, 'y', where, -FAR, FAR); }
    if (own.includes('w')) { out.w = num(s, 'w', where, 0, FAR); out.h = num(s, 'h', where, 0, FAR); }
    if (type === 'rect') out.round = maybe(s, 'round', where, 0, 1000);
    if (own.includes('points')) {
      const min = type === 'polygon' ? 3 : 2;
      if (!Array.isArray(s.points) || s.points.length < min || s.points.length > MAX_POINTS || !s.points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && Math.abs(n) <= FAR))) throw new Error(`${where}: points must list ${min} to ${MAX_POINTS} [x, y] pairs.`);
      out.points = (s.points as Point[]).map(([x, y]) => [x, y]);
      if (s.arrow !== undefined) out.arrow = !!s.arrow;
    }
    if (type === 'text') {
      out.text = words(s.text, 'text', where, 2000);
      out.size = num(s, 'size', where, 4, 400, 24);
      out.weight = num(s, 'weight', where, 100, 900, 600);
      out.align = oneOf(s.align ?? 'left', 'align', where, ['left', 'center', 'right'] as const);
    }
    if (type === 'grid') {
      out.cell = num(s, 'cell', where, 1, 1000);
      const { rows, colors } = s;
      if (!Array.isArray(colors) || !colors.length || colors.length > 10) throw new Error(`${where}: colors must list 1 to 10 colours.`);
      out.colors = colors.map(c => colour(c, 'colors', where));
      if (!Array.isArray(rows) || !rows.length || rows.length > 64 || !rows.every(r => typeof r === 'string' && /^\d{1,64}$/.test(r) && [...r].every(d => +d < colors.length))) throw new Error(`${where}: rows must list up to 64 words of digits, each digit the place of a colour in colors, counting from 0.`);
      out.rows = [...rows] as string[];
    }
    return JSON.parse(JSON.stringify(out)) as LessonShape; // Without the fields left unset.
  });
  return {
    v: 1, title: words(data.title ?? 'Lesson', 'title', top, 120).trim(), width, height, background: colour(data.background ?? '#ffffff', 'background', top),
    caption_height: num(data, 'caption_height', top, 40, 2000, Math.max(40, Math.round(height * 0.2))), caption_size: num(data, 'caption_size', top, 8, 200, Math.max(8, Math.round(width / 50))),
    title_color: colour(data.title_color ?? INK, 'title_color', top), ms: num(data, 'ms', top, 0, 10000, 600), steps, shapes,
  };
}

export const lessonFileName = (title: string) => `${title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Lesson'}.lesson.json`;
export const lessonBlob = (lesson: Lesson) => new Blob([JSON.stringify(lesson)], { type: 'application/json' });
/** Its shape on the page: the drawing with the caption under it. */
export const lessonSize = (l: Pick<Lesson, 'width' | 'height' | 'caption_height'>) => ({ w: l.width, h: l.height + l.caption_height });

// ---- Editing ----

const shows = (s: LessonShape, step: number) => step >= s.from && step <= (s.to ?? Infinity);

/**
 * The lesson with its steps in another order. order names the old steps, counting from 1: one left out is
 * removed and one named twice is repeated. Each shape stays with the steps it was in.
 */
export function withSteps(lesson: Lesson, order: number[]): Lesson {
  const steps = order.map(n => ({ ...lesson.steps[n - 1] }));
  const shapes = lesson.shapes.flatMap(s => {
    const out: LessonShape[] = [];
    order.forEach((n, i) => {
      if (!shows(s, n)) return;
      const last = out.at(-1);
      if (last && last.to === i) last.to = i + 1;
      else out.push({ ...s, from: i + 1, to: i + 1 });
    });
    for (const p of out) if (p.to === order.length) delete p.to;
    return out;
  });
  return { ...lesson, steps, shapes };
}

// ---- Drawing ----

const FONT = '"Segoe UI Semibold", "Segoe UI", Arial, sans-serif';
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (p: number) => p * p * (3 - 2 * p);

/** The first part of a line, by its length. */
function cut(points: Point[], part: number): Point[] {
  if (part >= 1) return points;
  const long = points.map((p, i) => (i ? Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0));
  let left = long.reduce((a, b) => a + b, 0) * part;
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length && left > 0; i++) {
    const k = long[i] ? Math.min(1, left / long[i]) : 1, [ax, ay] = points[i - 1], [bx, by] = points[i];
    out.push([ax + (bx - ax) * k, ay + (by - ay) * k]);
    left -= long[i];
  }
  return out;
}

function outline(s: LessonShape): Point[] {
  if (s.points) return s.type === 'polygon' ? [...s.points, s.points[0]] : s.points;
  const x = s.x!, y = s.y!, w = s.w!, h = s.h!;
  if (s.type === 'rect') return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  return Array.from({ length: 65 }, (_, i): Point => { const t = (i / 32 - 0.5) * Math.PI; return [x + w / 2 + (w / 2) * Math.cos(t), y + h / 2 + (h / 2) * Math.sin(t)]; });
}

const trace = (ctx: Ctx, points: Point[]) => { ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };

/** One shape, part of the way in. */
function drawShape(ctx: Ctx, s: LessonShape, part: number) {
  const effect = s.effect ?? (s.type === 'line' ? 'draw' : 'fade'), p = effect === 'none' ? 1 : part, color = s.color ?? INK;
  if (p <= 0) return;
  ctx.save();
  ctx.globalAlpha *= (s.opacity ?? 1) * (effect === 'fade' ? p : 1);
  ctx.lineWidth = s.thickness ?? (s.type === 'grid' ? 1 : 3);
  ctx.lineJoin = 'round';
  ctx.lineCap = s.dash ? 'butt' : 'round';
  if (s.dash) ctx.setLineDash([ctx.lineWidth * 3, ctx.lineWidth * 2]);
  ctx.strokeStyle = color;
  if (s.type === 'text') {
    ctx.font = `${s.weight} ${s.size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = s.align ?? 'left';
    ctx.textBaseline = 'middle';
    if (effect === 'draw') ctx.globalAlpha *= p;
    s.text!.split('\n').forEach((line, i) => ctx.fillText(line, s.x!, s.y! + i * s.size! * 1.25));
  } else if (s.type === 'grid') {
    if (effect === 'draw') ctx.globalAlpha *= p;
    s.rows!.forEach((row, j) => [...row].forEach((d, i) => {
      const at = [s.x! + i * s.cell!, s.y! + j * s.cell!, s.cell!, s.cell!] as const;
      ctx.fillStyle = s.colors![+d];
      ctx.fillRect(...at);
      if (ctx.lineWidth && s.color) ctx.strokeRect(...at);
    }));
  } else {
    const drawn = effect === 'draw' && p < 1, line = outline(s);
    if (s.type === 'rect' && s.round && !drawn) { ctx.beginPath(); ctx.roundRect(s.x!, s.y!, s.w!, s.h!, Math.min(s.round, s.w! / 2, s.h! / 2)); } else trace(ctx, line);
    if (s.fill) { ctx.save(); if (drawn) ctx.globalAlpha *= p; ctx.fillStyle = s.fill; ctx.fill(); ctx.restore(); }
    // Without a colour of its own, a filled shape has no outline.
    if ((s.thickness ?? 1) > 0 && (s.color || !s.fill)) {
      if (drawn) trace(ctx, cut(line, p));
      ctx.stroke();
      if (s.arrow && !drawn) {
        const [bx, by] = line.at(-1)!, [ax, ay] = line.at(-2)!, t = Math.atan2(by - ay, bx - ax), size = ctx.lineWidth * 2 + 8;
        trace(ctx, [[bx, by], [bx - size * Math.cos(t - 0.45), by - size * Math.sin(t - 0.45)], [bx - size * Math.cos(t + 0.45), by - size * Math.sin(t + 0.45)], [bx, by]]);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function wrap(ctx: Ctx, text: string, width: number): string[] {
  return text.split('\n').flatMap(line => {
    const out: string[] = [];
    let now = '';
    for (const word of line.split(/\s+/).filter(Boolean)) {
      const next = now ? `${now} ${word}` : word;
      if (now && ctx.measureText(next).width > width) { out.push(now); now = word; } else now = next;
    }
    return [...out, now];
  });
}

/** The words of a step, in lines that fit beside the controls. Long ones get smaller letters rather than being cut. */
export function captionLines(ctx: Ctx, lesson: Lesson, step: LessonStep): { size: number; title: string[]; caption: string[] } {
  const room = lesson.width - 48 - 3 * (CONTROLS.size + CONTROLS.gap) - CONTROLS.edge;
  for (let size = lesson.caption_size; ; size *= 0.92) {
    ctx.font = `700 ${size * 1.08}px ${FONT}`;
    const title = step.title ? wrap(ctx, step.title, room) : [];
    ctx.font = `600 ${size}px ${FONT}`;
    const caption = step.caption.trim() ? wrap(ctx, step.caption, room) : [];
    if ((title.length + caption.length) * size * 1.34 <= lesson.caption_height - 14 || size < lesson.caption_size * 0.45) return { size, title, caption };
  }
}

/** Pictures ready to draw, by their data address. */
export type Pictures = ReadonlyMap<string, { width: number; height: number }>;

/**
 * Draws one step, counting from 1, in the lesson's own units with its top left corner at the origin. part is
 * how much of it has come in. Only this step shows; what was there before stays, or is gone.
 */
export function drawLesson(ctx: Ctx, lesson: Lesson, step: number, part = 1, pictures?: Pictures) {
  const { w, h } = lessonSize(lesson), now = lesson.steps[step - 1], p = clamp(part);
  ctx.save();
  ctx.fillStyle = lesson.background;
  ctx.fillRect(0, 0, w, h);
  const picture = (address: string | undefined, alpha: number) => {
    const img = address && pictures?.get(address);
    if (!img || alpha <= 0) return;
    const k = Math.min(lesson.width / img.width, lesson.height / img.height), iw = img.width * k, ih = img.height * k;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(img as unknown as CanvasImageSource, (lesson.width - iw) / 2, (lesson.height - ih) / 2, iw, ih);
    ctx.restore();
  };
  if (p < 1 && now.picture) picture(lesson.steps[step - 2]?.picture, 1);
  picture(now.picture, smooth(p));
  ctx.beginPath();
  ctx.rect(0, 0, lesson.width, lesson.height);
  ctx.clip();
  for (const s of lesson.shapes) if (shows(s, step)) drawShape(ctx, s, s.from === step ? smooth(clamp((p - (s.delay ?? 0)) / (1 - (s.delay ?? 0)))) : 1);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, lesson.height, w, lesson.caption_height);
  ctx.globalAlpha = p < 1 ? 0.25 + 0.75 * smooth(p) : 1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const { size, title, caption } = captionLines(ctx, lesson, now), step1 = size * 1.34;
  let y = lesson.height + (lesson.caption_height - (title.length + caption.length) * step1) / 2 + step1 / 2;
  const say = (lines: string[], font: string, color: string) => { ctx.font = font; ctx.fillStyle = color; for (const line of lines) { ctx.fillText(line, 24, y); y += step1; } };
  say(title, `700 ${size * 1.08}px ${FONT}`, lesson.title_color);
  say(caption, `600 ${size}px ${FONT}`, INK);
  ctx.restore();
}
