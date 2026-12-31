// Takes the place of the Windows app's print engine, which turns an equation box into a small vector PDF
// that the save engine then places in the document. Only equations need it here.
import { PDFDocument, Path2D } from '@napi-rs/canvas';
import { parseMarkup } from './dom.mjs';

const numbers = text => (text ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

function transform(ctx, list) {
  for (const [, name, args] of (list ?? '').matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b, c, d, e, f] = numbers(args);
    if (name === 'translate') ctx.translate(a, b ?? 0);
    else if (name === 'scale') ctx.scale(a, b ?? a);
    else if (name === 'matrix') ctx.transform(a, b, c, d, e, f);
    else if (name === 'rotate') { ctx.translate(b ?? 0, c ?? 0); ctx.rotate((a * Math.PI) / 180); ctx.translate(-(b ?? 0), -(c ?? 0)); }
  }
}

function shapeOf(el) {
  const n = (name, fallback = 0) => Number(el.getAttribute(name) ?? fallback), path = new Path2D();
  switch (el.nodeName) {
    case 'path': return new Path2D(el.getAttribute('d') ?? '');
    case 'rect': path.rect(n('x'), n('y'), n('width'), n('height')); return path;
    case 'line': path.moveTo(n('x1'), n('y1')); path.lineTo(n('x2'), n('y2')); return path;
    case 'ellipse': path.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2); return path;
    case 'polygon': case 'polyline': {
      const p = numbers(el.getAttribute('points'));
      for (let i = 0; i + 1 < p.length; i += 2) path[i ? 'lineTo' : 'moveTo'](p[i], p[i + 1]);
      if (el.nodeName === 'polygon') path.closePath();
      return path;
    }
    default: return null;
  }
}

/** Draws one part of an equation. Colours and line widths pass down to the parts inside it. */
function draw(ctx, el, look) {
  if (el.nodeType !== 1) return;
  const own = name => el.getAttribute(name) ?? look[name];
  const now = { color: look.color, fill: own('fill'), stroke: own('stroke'), 'stroke-width': own('stroke-width'), 'stroke-dasharray': own('stroke-dasharray') };
  const paint = value => (value === 'currentColor' ? now.color : value);
  ctx.save();
  transform(ctx, el.getAttribute('transform'));
  if (el.nodeName === 'svg' && el.hasAttribute('viewBox') && look.inside) {
    // A stretched bracket or arrow is a smaller drawing of its own, cut to its box.
    const [vx, vy, vw, vh] = numbers(el.getAttribute('viewBox')), w = Number(el.getAttribute('width')), h = Number(el.getAttribute('height'));
    ctx.translate(Number(el.getAttribute('x') ?? 0), Number(el.getAttribute('y') ?? 0));
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    ctx.scale(w / vw, h / vh); ctx.translate(-vx, -vy);
  }
  if (el.nodeName === 'text') {
    ctx.font = `${parseFloat(el.getAttribute('font-size') ?? '1000')}px ${el.getAttribute('font-family') ?? 'serif'}`;
    ctx.fillStyle = paint(now.fill);
    ctx.fillText(el.textContent, 0, 0);
  } else {
    const shape = shapeOf(el), width = parseFloat(now['stroke-width']);
    if (shape && now.fill !== 'none') { ctx.fillStyle = paint(now.fill); ctx.fill(shape); }
    if (shape && now.stroke !== 'none' && width > 0) {
      ctx.strokeStyle = paint(now.stroke);
      ctx.lineWidth = width;
      ctx.setLineDash(numbers(now['stroke-dasharray']));
      ctx.stroke(shape);
    }
    for (const child of el.childNodes) draw(ctx, child, { ...now, inside: true });
  }
  ctx.restore();
}

export const canPrintToPdf = () => true;

export async function printToPdf({ html, widthIn, heightIn }) {
  const size = /\.page-wrap\{[^}]*?width:([\d.]+)px;height:([\d.]+)px/.exec(html);
  const box = parseMarkup(html.slice(html.indexOf('<body>') + 6, html.lastIndexOf('</body>'))).querySelector('.math-box'), svg = box?.querySelector('svg');
  if (!size || !svg) throw new Error('Only equations can be drawn without the Windows app.');
  const [w, h] = [Number(size[1]), Number(size[2])], [vx, vy, vw, vh] = numbers(svg.getAttribute('viewBox')), k = Math.min(w / vw, h / vh);
  const color = /color:\s*([^;]+)/.exec(box.getAttribute('style') ?? '')?.[1] ?? '#111111';
  const pdf = new PDFDocument(), ctx = pdf.beginPage(widthIn * 72, heightIn * 72);
  // In the middle of its box and in proportion, as the app shows it.
  ctx.translate((w - vw * k) / 2, (h - vh * k) / 2);
  ctx.scale(k, k);
  ctx.translate(-vx, -vy);
  draw(ctx, svg, { color, fill: 'currentColor', stroke: 'none', 'stroke-width': '1' });
  pdf.endPage();
  return new Blob([pdf.close()], { type: 'application/pdf' });
}
