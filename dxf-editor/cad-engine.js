import { add, dist, hasSelfIntersection, mul, perp, projectPointToPolyline, sub, unit } from "./geom-ops.js";

export const cloneState = state => JSON.parse(JSON.stringify(state));
export function restoreState(snapshot) { return cloneState(snapshot); }

function indices(poly, start, end) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0 || start >= poly.length || end >= poly.length || start === end) {
    throw new Error("Select two distinct contour corners");
  }
  const result = [start];
  while (result.at(-1) !== end) result.push((result.at(-1) + 1) % poly.length);
  if (result.length === poly.length) throw new Error("The selected edge needs neighboring segments");
  return result;
}
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
function intersectLines(a, b, c, d) {
  const ab = sub(b, a), cd = sub(d, c), determinant = cross(ab, cd);
  if (Math.abs(determinant) < 1e-10 * Math.hypot(...ab) * Math.hypot(...cd)) throw new Error("Adjacent edges are parallel");
  return add(a, mul(ab, cross(sub(c, a), cd) / determinant));
}
function validate(poly, original) {
  if (hasSelfIntersection(poly)) throw new Error("Edit would create an invalid or self-intersecting contour");
  const area = pts => pts.reduce((sum, p, i) => sum + cross(p, pts[(i + 1) % pts.length]), 0);
  if (Math.abs(area(poly)) < 1e-10 || area(poly) * area(original) <= 0) throw new Error("Edit would invert or collapse the contour");
  return poly;
}

// mode selects normal to the directed cornerA -> cornerB edge.
export function stretchEdge(poly, cornerA, cornerB, delta, mode = "normal") {
  if (!Number.isFinite(delta) || !["normal", "reverse"].includes(mode)) throw new Error("Invalid edge displacement");
  const selected = indices(poly, cornerA, cornerB), out = poly.map(p => [...p]);
  const normal = mul(perp(unit(sub(poly[cornerB], poly[cornerA]))), mode === "reverse" ? -delta : delta);
  const before = (cornerA + poly.length - 1) % poly.length, after = (cornerB + 1) % poly.length;
  const movedA = add(poly[cornerA], normal), movedB = add(poly[cornerB], normal);
  const newA = intersectLines(poly[before], poly[cornerA], movedA, movedB);
  const newB = intersectLines(poly[cornerB], poly[after], movedA, movedB);
  let total = 0;
  const lengths = [0];
  for (let i = 1; i < selected.length; i++) { total += dist(poly[selected[i - 1]], poly[selected[i]]); lengths.push(total); }
  if (!total) throw new Error("Selected edge has zero length");
  const correctionA = sub(newA, movedA), correctionB = sub(newB, movedB);
  for (let i = 0; i < selected.length; i++) {
    const t = lengths[i] / total;
    out[selected[i]] = add(add(poly[selected[i]], normal), add(mul(correctionA, 1 - t), mul(correctionB, t)));
  }
  return validate(out, poly);
}

export function bendCurve(poly, vertexIdx, cornerA, cornerB, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error("Invalid curve displacement");
  const path = indices(poly, cornerA, cornerB), peak = path.indexOf(vertexIdx);
  if (peak <= 0 || peak >= path.length - 1) throw new Error("Select a vertex between the corners");
  const lengths = [0];
  for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + dist(poly[path[i - 1]], poly[path[i]]));
  const total = lengths.at(-1), peakLength = lengths[peak];
  if (peakLength <= 0 || peakLength >= total) throw new Error("Curve has zero-length segments");
  const result = poly.map(p => [...p]);
  path.forEach((idx, i) => {
    const ratio = i <= peak ? lengths[i] / peakLength : (total - lengths[i]) / (total - peakLength);
    const weight = (1 - Math.cos(Math.PI * ratio)) / 2;
    result[idx] = add(poly[idx], [dx * weight, dy * weight]);
  });
  return validate(result, poly);
}

export function movePointOnContour(poly, pt, targetPt) {
  projectPointToPolyline(pt, poly);
  return projectPointToPolyline(targetPt, poly).point;
}
