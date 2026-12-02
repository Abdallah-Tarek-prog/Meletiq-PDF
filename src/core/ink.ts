// Clip a polyline against a circular eraser, keeping exact boundary intersections.
export function erasePath(path: number[], x: number, y: number, radius: number): number[][] {
  if (path.length < 4) return Math.hypot(path[0] - x, path[1] - y) <= radius ? [] : [path];
  const out: number[][] = [];
  let clipped = false;
  let piece: number[] = [];
  const flush = () => { if (piece.length >= 4) { let length = 0; for (let i = 2; i < piece.length; i += 2) length += Math.hypot(piece[i]-piece[i-2],piece[i+1]-piece[i-1]); if (length >= Math.min(0.5, radius / 4)) out.push(piece); } piece = []; };
  for (let i = 0; i + 3 < path.length; i += 2) {
    const ax = path[i], ay = path[i + 1], dx = path[i + 2] - ax, dy = path[i + 3] - ay;
    const a = dx * dx + dy * dy;
    if (!a) { if (Math.hypot(ax - x, ay - y) < radius) clipped = true; continue; }
    const b = 2 * ((ax - x) * dx + (ay - y) * dy), c = (ax - x) ** 2 + (ay - y) ** 2 - radius ** 2;
    const disc = b * b - 4 * a * c;
    const cuts = [0, 1];
    if (disc > 0) for (const t of [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)]) if (t > 0 && t < 1) cuts.push(t);
    cuts.sort((u, v) => u - v);
    for (let j = 0; j < cuts.length - 1; j++) {
      const from = cuts[j], to = cuts[j + 1], mid = (from + to) / 2;
      if ((ax + dx * mid - x) ** 2 + (ay + dy * mid - y) ** 2 < radius ** 2) { clipped = true; flush(); continue; }
      if (!piece.length) piece.push(ax + dx * from, ay + dy * from);
      piece.push(ax + dx * to, ay + dy * to);
    }
  }
  flush(); return clipped ? out : [path];
}
