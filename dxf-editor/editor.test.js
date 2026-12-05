import test from "node:test";
import assert from "node:assert/strict";
import { detectCorners, hasSelfIntersection, projectPointToPolyline } from "./geom-ops.js";
import { bendCurve, cloneState, movePointOnContour, restoreState, stretchEdge } from "./cad-engine.js";
import { readDxf, writeDxf } from "./dxf-io.js";

const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
test("projects onto closed segments and identifies corners and crossings", () => {
  assert.deepEqual(projectPointToPolyline([-2, 4], square), { segmentIndex: 3, t: 0.6, distance: 2, point: [0, 4] });
  assert.deepEqual(detectCorners(square, 45), [0, 1, 2, 3]);
  assert.equal(hasSelfIntersection(square), false);
  assert.equal(hasSelfIntersection([[0, 0], [10, 10], [0, 10], [10, 0]]), true);
});
test("stretch is non-destructive and intersects neighboring edges", () => {
  const edited = stretchEdge(square, 0, 1, 2);
  assert.deepEqual(edited, [[0, 2], [10, 2], [10, 10], [0, 10]]);
  assert.deepEqual(square[0], [0, 0]);
  assert.throws(() => stretchEdge(square, 0, 1, 12), /invalid|intersect|invert/i);
});
test("bend fixes endpoints and reaches the selected displacement", () => {
  const poly = [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]];
  const out = bendCurve(poly, 1, 0, 2, 0, 2);
  assert.deepEqual(out.slice(0, 3), [[0, 0], [5, 2], [10, 0]]);
  assert.deepEqual(poly[1], [5, 0]);
  assert.deepEqual(movePointOnContour(square, [1, 0], [9, 4]), [10, 4]);
});
test("snapshots do not alias their source", () => {
  const value = { pieces: [{ polygon: square }] };
  const snapshot = cloneState(value);
  const restored = restoreState(snapshot);
  restored.pieces[0].polygon[0][0] = 99;
  assert.equal(snapshot.pieces[0].polygon[0][0], 0);
});
test("DXF round trip preserves distinct layers and geometry", () => {
  const original = { selected: 0, pieces: [{ name: "test", polygon: square, sew: [{ points: [[1, 1], [9, 1], [9, 9], [1, 9]], closed: true }], notches: [[0, 3]], notchLines: [], grain: [[[5, 2], [5, 8]]] }] };
  const parsed = readDxf(writeDxf(original));
  assert.deepEqual(parsed.pieces[0].polygon, square);
  assert.deepEqual(parsed.pieces[0].notches, [[0, 3]]);
  assert.deepEqual(parsed.pieces[0].grain, [[[5, 2], [5, 8]]]);
  assert.equal(parsed.pieces[0].sew[0].closed, true);
});
test("bulges are expanded and unsupported DXF entities are reported", () => {
  const dxf = `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nCUT\n90\n4\n70\n1\n10\n0\n20\n0\n42\n0.41421356237\n10\n10\n20\n0\n10\n10\n20\n10\n10\n0\n20\n10\n0\nENDSEC\n0\nEOF\n`;
  const state = readDxf(dxf);
  assert.ok(state.pieces[0].polygon.length > 4);
  assert.throws(() => readDxf(dxf.replace("0\nENDSEC", "0\nCIRCLE\n8\n0\n10\n0\n20\n0\n40\n2\n0\nENDSEC")), /CIRCLE/);
});
test("joins an ARC and LINE segments into a closed contour", () => {
  const dxf = `0\nSECTION\n2\nENTITIES\n0\nARC\n8\nCUT\n10\n0\n20\n0\n40\n10\n50\n0\n51\n180\n0\nLINE\n8\nCUT\n10\n-10\n20\n0\n11\n10\n21\n0\n0\nENDSEC\n0\nEOF\n`;
  const piece = readDxf(dxf).pieces[0];
  assert.ok(piece.polygon.length > 10);
  assert.ok(piece.polygon.some(p => Math.abs(p[1] - 10) < 1e-8));
});
test("discretizes SPLINE segments and rejects rational splines", () => {
  const spline = `0\nSPLINE\n8\nCUT\n70\n8\n71\n2\n72\n6\n73\n3\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n10\n0\n20\n0\n10\n5\n20\n5\n10\n10\n20\n0\n`;
  const dxf = `0\nSECTION\n2\nENTITIES\n${spline}0\nLINE\n8\nCUT\n10\n10\n20\n0\n11\n0\n21\n0\n0\nENDSEC\n0\nEOF\n`;
  assert.ok(readDxf(dxf).pieces[0].polygon.length > 3);
  assert.throws(() => readDxf(dxf.replace("70\n8\n", "70\n12\n")), /Rational/);
});
