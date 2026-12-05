export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const perp = (a) => [-a[1], a[0]];
export function unit(a) {
  const length = Math.hypot(...a);
  if (length < 1e-12) throw new Error("Cannot normalize a zero-length vector");
  return mul(a, 1 / length);
}

export function projectPointToPolyline(pt, pts, closed = true) {
  if (pts.length < 2) throw new Error("A polyline needs at least two points");
  let best = null;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i], ab = sub(pts[(i + 1) % pts.length], a);
    const length2 = ab[0] ** 2 + ab[1] ** 2;
    const t = length2 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * ab[0] + (pt[1] - a[1]) * ab[1]) / length2)) : 0;
    const point = add(a, mul(ab, t));
    const distance = dist(pt, point);
    if (!best || distance < best.distance) best = { segmentIndex: i, t, distance, point };
  }
  return best;
}

export function detectCorners(pts, angleThresholdDeg) {
  if (pts.length < 3 || !Number.isFinite(angleThresholdDeg) || angleThresholdDeg < 0 || angleThresholdDeg > 180) {
    throw new Error("Invalid polygon or corner angle threshold");
  }
  return pts.flatMap((p, i) => {
    const a = sub(p, pts[(i + pts.length - 1) % pts.length]);
    const b = sub(pts[(i + 1) % pts.length], p);
    if (Math.hypot(...a) < 1e-12 || Math.hypot(...b) < 1e-12) return [];
    const turn = Math.atan2(Math.abs(a[0] * b[1] - a[1] * b[0]), a[0] * b[0] + a[1] * b[1]) * 180 / Math.PI;
    return turn >= angleThresholdDeg ? [i] : [];
  });
}

export function hasSelfIntersection(pts) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const on = (a, b, p) => Math.abs(cross(a, b, p)) < 1e-9 &&
    p[0] >= Math.min(a[0], b[0]) - 1e-9 && p[0] <= Math.max(a[0], b[0]) + 1e-9 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-9 && p[1] <= Math.max(a[1], b[1]) + 1e-9;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (dist(a, b) < 1e-12) return true;
    for (let j = i + 1; j < pts.length; j++) {
      if (j === i + 1 || (i === 0 && j === pts.length - 1)) continue;
      const c = pts[j], d = pts[(j + 1) % pts.length];
      const ab1 = cross(a, b, c), ab2 = cross(a, b, d), cd1 = cross(c, d, a), cd2 = cross(c, d, b);
      if ((ab1 * ab2 < 0 && cd1 * cd2 < 0) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return true;
    }
  }
  return false;
}
