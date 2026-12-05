import DxfParser from "dxf-parser";
import { dist, hasSelfIntersection, projectPointToPolyline } from "./geom-ops.js";

const xy = p => [p.x, p.y];
const near = (a, b, tolerance) => dist(a, b) <= tolerance;
const layerKind = layer => {
  const name = layer.toUpperCase();
  if (/NOTCH|POINT|MARK|REPERE/.test(name)) return "notch";
  if (/GRAIN|FIBR/.test(name)) return "grain";
  if (/SEW|STITCH|CUSAT/.test(name)) return "sew";
  if (/CUT|CONTUR|OUTER/.test(name)) return "cut";
  return "unknown";
};
function arcPoints(center, radius, start, sweep, tolerance) {
  if (!(radius > 0) || !Number.isFinite(sweep)) throw new Error("Invalid arc");
  const step = Math.min(Math.PI / 12, 2 * Math.acos(Math.max(-1, 1 - tolerance / radius))) || Math.PI / 12;
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  if (count > 10000) throw new Error("Arc requires too many segments");
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + sweep * i / count;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}
function polylinePoints(entity, tolerance) {
  const vertices = entity.vertices || [], closed = !!entity.shape;
  if (vertices.length < 2) throw new Error("Polyline has fewer than two vertices");
  const result = [];
  for (let i = 0; i < vertices.length - (closed ? 0 : 1); i++) {
    const a = vertices[i], b = vertices[(i + 1) % vertices.length], p = xy(a), q = xy(b), bulge = a.bulge || 0;
    if (!bulge) { result.push(p); continue; }
    const chord = dist(p, q);
    if (!chord) throw new Error("Bulge on a zero-length edge");
    const center = [(p[0] + q[0]) / 2 - (q[1] - p[1]) * (1 - bulge * bulge) / (4 * bulge),
      (p[1] + q[1]) / 2 + (q[0] - p[0]) * (1 - bulge * bulge) / (4 * bulge)];
    const points = arcPoints(center, dist(center, p), Math.atan2(p[1] - center[1], p[0] - center[0]), 4 * Math.atan(bulge), tolerance);
    result.push(...points.slice(0, -1));
  }
  if (!closed) result.push(xy(vertices.at(-1)));
  return { points: result, closed };
}
function splinePoints(entity, tolerance) {
  const controls = entity.controlPoints || [], knots = entity.knotValues || [], degree = entity.degreeOfSplineCurve;
  if (entity.rational) throw new Error("Rational SPLINE is not supported by dxf-parser (weights are unavailable)");
  if (!Number.isInteger(degree) || degree < 1 || controls.length <= degree || knots.length !== controls.length + degree + 1) {
    throw new Error("SPLINE requires control points and a valid knot vector");
  }
  const start = knots[degree], end = knots[controls.length];
  if (!(end > start) || knots.some((v, i) => i && v < knots[i - 1])) throw new Error("Invalid SPLINE knots");
  function evaluate(u) {
    let k = controls.length - 1;
    if (u < end) { k = degree; while (k < controls.length - 1 && u >= knots[k + 1]) k++; }
    const d = Array.from({ length: degree + 1 }, (_, j) => xy(controls[k - degree + j]));
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
      const i = k - degree + j, den = knots[i + degree - r + 1] - knots[i];
      const a = den ? (u - knots[i]) / den : 0;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1]];
    }
    return d[degree];
  }
  const result = [evaluate(start)];
  function sample(a, b, pa, pb, depth) {
    const q1 = evaluate(a + (b - a) * 0.25), middle = evaluate((a + b) / 2), q3 = evaluate(a + (b - a) * 0.75);
    const error = Math.max(...[q1, middle, q3].map(p => projectPointToPolyline(p, [pa, pb], false).distance));
    if (error <= tolerance) { result.push(pb); return; }
    if (depth >= 18 || result.length > 20000) throw new Error("SPLINE discretization exceeded its limit");
    sample(a, (a + b) / 2, pa, middle, depth + 1); sample((a + b) / 2, b, middle, pb, depth + 1);
  }
  // Sample each knot span, including repeated knots.
  for (let i = degree; i < controls.length; i++) {
    const a = knots[i], b = knots[i + 1];
    if (b > a) sample(a, b, evaluate(a), evaluate(b), 0);
  }
  const closed = !!entity.closed;
  if (closed && near(result[0], result.at(-1), tolerance)) result.pop();
  if (closed && !near(result[0], evaluate(end), tolerance)) throw new Error("Closed SPLINE endpoints do not meet");
  return { points: result, closed };
}
function joinFragments(fragments, tolerance) {
  const complete = [];
  while (fragments.length) {
    const current = fragments.shift(), path = current.points;
    if (current.closed) { complete.push(current); continue; }
    let changed = true;
    while (changed && !near(path[0], path.at(-1), tolerance)) {
      changed = false;
      for (let i = 0; i < fragments.length; i++) {
        const next = fragments[i];
        if (next.closed || next.layer !== current.layer) continue;
        const p = next.points;
        if (near(path.at(-1), p[0], tolerance)) path.push(...p.slice(1));
        else if (near(path.at(-1), p.at(-1), tolerance)) path.push(...p.slice(0, -1).reverse());
        else if (near(path[0], p.at(-1), tolerance)) path.unshift(...p.slice(0, -1));
        else if (near(path[0], p[0], tolerance)) path.unshift(...p.slice(1).reverse());
        else continue;
        fragments.splice(i, 1); changed = true; break;
      }
    }
    if (path.length > 2 && near(path[0], path.at(-1), tolerance)) { path.pop(); current.closed = true; }
    complete.push(current);
  }
  return complete;
}
function contains(poly, p) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
export function readDxf(text, tolerance = 0.1) {
  if (!(tolerance > 0)) throw new Error("Tolerance must be positive");
  const parsed = new DxfParser().parseSync(text);
  if (!parsed) throw new Error("Invalid DXF");
  const units = parsed.header?.$INSUNITS || 0, scale = { 0: 1, 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 }[units];
  if (!scale) throw new Error(`Unsupported DXF units: ${units}`);
  const fragments = [], marks = [], ignored = [];
  for (const entity of parsed.entities || []) {
    const layer = entity.layer || "0", kind = layerKind(layer);
    const normal = entity.extrusionDirection || entity.normalVector;
    if ((entity.extrusionDirectionX || 0) !== 0 || (entity.extrusionDirectionY || 0) !== 0 ||
        (entity.extrusionDirectionZ != null && entity.extrusionDirectionZ !== 1) ||
        (normal && ((normal.x || 0) !== 0 || (normal.y || 0) !== 0 || (normal.z != null && normal.z !== 1)))) {
      throw new Error(`Unsupported extrusion on ${entity.type}`);
    }
    const points3d = [...(entity.vertices || []), ...(entity.controlPoints || []), entity.center, entity.position].filter(Boolean);
    if ((entity.elevation || 0) !== 0 || points3d.some(p => (p.z || 0) !== 0)) throw new Error(`Non-planar XY geometry in ${entity.type}`);
    let path;
    if (entity.type === "LWPOLYLINE") path = polylinePoints(entity, tolerance / scale);
    else if (entity.type === "LINE") path = { points: entity.vertices.map(xy), closed: false };
    else if (entity.type === "ARC") {
      let sweep = entity.endAngle - entity.startAngle;
      if (sweep < 0) sweep += 2 * Math.PI;
      path = { points: arcPoints(xy(entity.center), entity.radius, entity.startAngle, sweep, tolerance / scale), closed: false };
    } else if (entity.type === "SPLINE") path = splinePoints(entity, tolerance / scale);
    else if (entity.type === "POINT") { marks.push({ layer, point: xy(entity.position).map(v => v * scale) }); continue; }
    else { ignored.push(entity.type); continue; }
    if (path.points.some(p => p.some(v => !Number.isFinite(v)))) throw new Error(`Invalid coordinates in ${entity.type}`);
    fragments.push({ ...path, points: path.points.map(p => p.map(v => v * scale)), layer, kind });
  }
  if (ignored.length) throw new Error(`Unsupported DXF entities: ${[...new Set(ignored)].join(", ")}`);
  const paths = joinFragments(fragments, Math.max(tolerance, 1e-6));
  const contours = paths.filter(p => p.closed && (p.kind === "cut" || p.kind === "unknown"));
  if (!contours.length) throw new Error("No closed cut contour found");
  if (paths.some(p => !p.closed && (p.kind === "cut" || p.kind === "unknown"))) throw new Error("Open or disconnected contour; close it before importing");
  for (const contour of contours) {
    if (contour.points.length < 3 || hasSelfIntersection(contour.points)) throw new Error(`Invalid contour on layer ${contour.layer}`);
  }
  if (contours.some((p, i) => contours.some((q, j) => i !== j && contains(q.points, p.points[0])))) {
    throw new Error("Nested contours need explicit SEW layer; holes are not yet supported");
  }
  const pieces = contours.map((p, i) => ({ name: `Piesa ${i + 1} · ${p.layer}`, polygon: p.points, notches: [], notchLines: [], sew: [], grain: [] }));
  const nearestPiece = pt => pieces.reduce((best, piece) => {
    const d = projectPointToPolyline(pt, piece.polygon).distance;
    return !best || d < best.distance ? { piece, distance: d } : best;
  }, null).piece;
  for (const path of paths.filter(p => !contours.includes(p))) {
    const piece = nearestPiece(path.points[0]);
    if (path.kind === "notch") piece.notchLines.push(path.points);
    else if (path.kind === "grain") piece.grain.push(path.points);
    else if (path.kind === "sew") piece.sew.push({ points: path.points, closed: path.closed });
    else throw new Error(`Unsupported path on layer ${path.layer}`);
  }
  for (const mark of marks) nearestPiece(mark.point).notches.push(mark.point);
  return { pieces, selected: 0, warnings: units === 0 ? ["DXF fără unități: s-au presupus milimetri."] : [] };
}

export function writeDxf(state) {
  const lines = [], pair = (code, value) => { lines.push(String(code), String(value)); };
  pair(0, "SECTION"); pair(2, "HEADER"); pair(9, "$ACADVER"); pair(1, "AC1015"); pair(9, "$INSUNITS"); pair(70, 4); pair(0, "ENDSEC");
  pair(0, "SECTION"); pair(2, "ENTITIES");
  function poly(points, layer, closed) {
    if (points.length < 2) throw new Error("Cannot export an empty polyline");
    pair(0, "LWPOLYLINE"); pair(8, layer); pair(90, points.length); pair(70, closed ? 1 : 0);
    for (const [x, y] of points) { if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("Invalid export coordinate"); pair(10, x); pair(20, y); }
  }
  function segments(points, layer) {
    for (let i = 1; i < points.length; i++) {
      pair(0, "LINE"); pair(8, layer); pair(10, points[i - 1][0]); pair(20, points[i - 1][1]); pair(30, 0);
      pair(11, points[i][0]); pair(21, points[i][1]); pair(31, 0);
    }
  }
  for (const piece of state.pieces) {
    poly(piece.polygon, "CUT", true);
    for (const seam of piece.sew || []) poly(seam.points, "SEW", seam.closed);
    for (const line of piece.grain || []) segments(line, "GRAIN");
    for (const line of piece.notchLines || []) segments(line, "NOTCH");
    for (const [x, y] of piece.notches || []) { pair(0, "POINT"); pair(8, "NOTCH"); pair(10, x); pair(20, y); pair(30, 0); }
  }
  pair(0, "ENDSEC"); pair(0, "EOF");
  return lines.join("\n") + "\n";
}
