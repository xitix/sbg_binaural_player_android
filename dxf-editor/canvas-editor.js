import { detectCorners, dist, perp, projectPointToPolyline, sub, unit } from "./geom-ops.js";
import { bendCurve, cloneState, movePointOnContour, restoreState, stretchEdge } from "./cad-engine.js";
import { readDxf, writeDxf } from "./dxf-io.js";

const TEST_POLYGON = [[0, 0], [75, -2], [150, -4], [225, -2], [300, 0], [320, 180], [275, 260], [35, 245], [-20, 160]];

export class CanvasEditor {
  constructor(canvas, state = { pieces: [{ name: "Contur de probă", polygon: TEST_POLYGON, notches: [], grain: [] }], selected: 0 }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = structuredClone(state);
    this.original = structuredClone(state);
    this.preview = null;
    this.zoom = 1;
    this.offset = [0, 0];
    this.history = [JSON.stringify(state)];
    this.historyIndex = 0;
    this.mode = "pan";
    this.onError = console.error;
    this.onChange = () => {};
    this.onSelection = () => {};
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener("wheel", e => this.onWheel(e), { passive: false });
    canvas.addEventListener("pointerdown", e => this.pointerDown(e));
    canvas.addEventListener("pointermove", e => this.pointerMove(e));
    canvas.addEventListener("pointerup", e => this.pointerUp(e));
    canvas.addEventListener("pointercancel", () => { this.drag = null; this.preview = null; this.draw(); });
    this.resize();
    this.fit();
  }
  get piece() { return this.state.pieces[this.state.selected]; }
  screen(point) { return [point[0] * this.zoom + this.offset[0], -point[1] * this.zoom + this.offset[1]]; }
  world(point) { return [(point[0] - this.offset[0]) / this.zoom, -(point[1] - this.offset[1]) / this.zoom]; }
  eventPoint(e) { const rect = this.canvas.getBoundingClientRect(); return [e.clientX - rect.left, e.clientY - rect.top]; }
  resize() {
    const rect = this.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }
  fit() {
    const pts = this.piece.polygon, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.zoom = Math.max(0.01, Math.min((w - 60) / Math.max(1, Math.max(...xs) - Math.min(...xs)), (h - 60) / Math.max(1, Math.max(...ys) - Math.min(...ys))));
    this.offset = [w / 2 - (Math.min(...xs) + Math.max(...xs)) / 2 * this.zoom, h / 2 + (Math.min(...ys) + Math.max(...ys)) / 2 * this.zoom];
    this.draw();
  }
  onWheel(e) {
    e.preventDefault();
    const p = this.eventPoint(e), world = this.world(p);
    this.zoom = Math.max(0.01, Math.min(100, this.zoom * Math.exp(-e.deltaY * 0.001)));
    this.offset = [p[0] - world[0] * this.zoom, p[1] + world[1] * this.zoom];
    this.draw();
  }
  pointerDown(e) {
    const start = this.eventPoint(e), world = this.world(start);
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { start, offset: [...this.offset], state: cloneState(this.state), mode: this.mode };
    if (this.mode === "pan") return;
    const poly = this.piece.polygon;
    if (this.mode === "notch") {
      let closest = -1, distance = 12 / this.zoom;
      (this.piece.notches || []).forEach((p, i) => { if (dist(p, world) < distance) { closest = i; distance = dist(p, world); } });
      if (closest < 0) { this.drag = null; this.onError("Selectează un reper POINT albastru."); return; }
      this.drag.notch = closest;
      return;
    }
    const projection = projectPointToPolyline(world, poly);
    if (projection.distance > 12 / this.zoom) { this.drag = null; this.onError("Selectează o latură a conturului."); return; }
    const corners = detectCorners(poly, 20);
    if (corners.length < 2) { this.drag = null; this.onError("Conturul nu are suficiente colțuri detectabile."); return; }
    const edge = projection.segmentIndex;
    let a = edge;
    while (!corners.includes(a)) a = (a - 1 + poly.length) % poly.length;
    let b = (edge + 1) % poly.length;
    while (!corners.includes(b)) b = (b + 1) % poly.length;
    this.drag.a = a; this.drag.b = b;
    if (this.mode === "bend") {
      const candidates = [];
      for (let i = (a + 1) % poly.length; i !== b; i = (i + 1) % poly.length) candidates.push(i);
      if (!candidates.length) { this.drag = null; this.onError("Această latură nu are puncte intermediare pentru deformare."); return; }
      this.drag.vertex = candidates.reduce((best, i) => dist(poly[i], world) < dist(poly[best], world) ? i : best);
    }
    this.selection = { mode: this.mode, a, b, vertex: this.drag.vertex };
    this.onSelection();
  }
  pointerMove(e) {
    if (!this.drag) return;
    const p = this.eventPoint(e);
    if (this.drag.mode === "pan") {
      this.offset = [this.drag.offset[0] + p[0] - this.drag.start[0], this.drag.offset[1] + p[1] - this.drag.start[1]];
      this.draw(); return;
    }
    const delta = sub(this.world(p), this.world(this.drag.start));
    const base = this.drag.state.pieces[this.drag.state.selected];
    try {
      if (this.drag.mode === "notch") {
        this.previewNotch = movePointOnContour(base.polygon, base.notches[this.drag.notch], this.world(p));
      } else if (this.drag.mode === "stretch") {
        const normal = perp(unit(sub(base.polygon[this.drag.b], base.polygon[this.drag.a])));
        this.preview = stretchEdge(base.polygon, this.drag.a, this.drag.b, delta[0] * normal[0] + delta[1] * normal[1]);
      } else {
        this.preview = bendCurve(base.polygon, this.drag.vertex, this.drag.a, this.drag.b, ...delta);
      }
      this.drag.error = null;
    } catch (error) { this.preview = null; this.previewNotch = null; this.drag.error = error.message; }
    this.draw();
  }
  pointerUp() {
    if (!this.drag) return;
    if (this.drag.error) this.onError(this.drag.error);
    else if (this.preview || this.previewNotch) {
      if (this.preview) {
        this.piece.polygon = this.preview;
        this.piece.notches = (this.piece.notches || []).map(pt => movePointOnContour(this.preview, pt, pt));
      } else this.piece.notches[this.drag.notch] = this.previewNotch;
      this.pushState(); this.onChange();
    }
    this.drag = null; this.preview = null; this.previewNotch = null; this.draw();
  }
  pushState() {
    this.history.splice(this.historyIndex + 1);
    this.history.push(JSON.stringify(this.state));
    this.historyIndex = this.history.length - 1;
  }
  undo() { if (this.historyIndex > 0) { this.state = restoreState(JSON.parse(this.history[--this.historyIndex])); this.preview = null; this.onChange(); this.draw(); } }
  redo() { if (this.historyIndex < this.history.length - 1) { this.state = restoreState(JSON.parse(this.history[++this.historyIndex])); this.preview = null; this.onChange(); this.draw(); } }
  drawPolyline(points, color, closed = true, dashed = false) {
    if (!points?.length) return;
    const ctx = this.ctx;
    ctx.beginPath();
    points.forEach((p, i) => { const [x, y] = this.screen(p); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    if (closed) ctx.closePath();
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash(dashed ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
  }
  draw() {
    if (!this.ctx || !this.piece) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    this.drawPolyline(this.original.pieces[this.state.selected]?.polygon, "#aab1bb");
    this.drawPolyline(this.piece.polygon, "#172334");
    if (this.preview) this.drawPolyline(this.preview, "#ee5b20");
    for (const line of this.piece.sew || []) this.drawPolyline(line.points, "#397496", line.closed, true);
    for (const line of this.piece.notchLines || []) this.drawPolyline(line, "#216dda", false);
    for (const [i, point] of (this.piece.notches || []).entries()) {
      const shown = this.drag?.notch === i && this.previewNotch ? this.previewNotch : point;
      const [x, y] = this.screen(shown); ctx.fillStyle = "#216dda"; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill();
    }
    for (const line of this.piece.grain || []) this.drawPolyline(line, "#347b70", false, true);
  }
}

if (typeof document !== "undefined") {
  const editor = new CanvasEditor(document.querySelector("#canvas"));
  const status = document.querySelector("#status"), select = document.querySelector("#piece");
  const numeric = document.querySelector("#numeric"), amount = document.querySelector("#amount");
  const sync = () => {
    select.replaceChildren(...editor.state.pieces.map((piece, i) => {
      const option = document.createElement("option"); option.value = i; option.textContent = piece.name; return option;
    }));
    select.value = String(editor.state.selected);
  };
  editor.onError = message => { status.textContent = message; };
  editor.onChange = () => { editor.selection = null; numeric.hidden = true; sync(); status.textContent = "Verifică liniile de cusătură și reperele după editare; nu sunt redimensionate automat."; };
  editor.onSelection = () => {
    amount.value = 0;
    numeric.hidden = false;
    document.querySelector("#numeric-label").firstChild.textContent = editor.mode === "stretch" ? "Deplasare perpendiculară (mm)" : "Deplasare verticală (mm)";
  };
  sync();
  select.onchange = () => { editor.state.selected = Number(select.value); editor.selection = null; editor.preview = null; numeric.hidden = true; editor.fit(); };
  document.querySelector("#mode").onchange = e => {
    editor.mode = e.target.value;
    editor.selection = null; editor.preview = null; numeric.hidden = true; editor.draw();
    document.querySelector("#help").textContent = ({
      pan: "Trage pentru panoramare; rotește rotița pentru zoom.",
      stretch: "Trage o latură între colțurile detectate.",
      bend: "Trage un punct intermediar al unei laturi curbe.",
      notch: "Trage un reper albastru pe contur."
    })[editor.mode];
  };
  amount.oninput = () => {
    const selection = editor.selection, value = amount.valueAsNumber;
    if (!selection || !Number.isFinite(value)) { editor.preview = null; editor.draw(); return; }
    try {
      editor.preview = selection.mode === "stretch"
        ? stretchEdge(editor.piece.polygon, selection.a, selection.b, value)
        : bendCurve(editor.piece.polygon, selection.vertex, selection.a, selection.b, 0, value);
      status.textContent = "";
    } catch (error) { editor.preview = null; status.textContent = error.message; }
    editor.draw();
  };
  document.querySelector("#apply").onclick = () => {
    if (!editor.preview) return;
    editor.piece.polygon = editor.preview;
    editor.piece.notches = (editor.piece.notches || []).map(pt => movePointOnContour(editor.preview, pt, pt));
    editor.preview = null; editor.pushState(); editor.onChange(); editor.draw();
  };
  document.querySelector("#cancel").onclick = () => {
    editor.preview = null; editor.selection = null; numeric.hidden = true; editor.draw();
  };
  document.querySelector("#file").onchange = async e => {
    try {
      const file = e.target.files[0]; if (!file) return;
      const state = readDxf(await file.text());
      editor.state = cloneState(state); editor.original = cloneState(state);
      editor.history = [JSON.stringify(state)]; editor.historyIndex = 0; editor.preview = null; editor.selection = null; numeric.hidden = true;
      status.textContent = state.warnings.join(" "); sync(); editor.fit();
    } catch (error) { status.textContent = `Import eșuat: ${error.message}`; }
    e.target.value = "";
  };
  document.querySelector("#export").onclick = () => {
    try {
      const url = URL.createObjectURL(new Blob([writeDxf(editor.state)], { type: "application/dxf" }));
      const link = document.createElement("a"); link.href = url; link.download = "tipare-editate.dxf"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { status.textContent = `Export eșuat: ${error.message}`; }
  };
  document.querySelector("#undo").onclick = () => editor.undo();
  document.querySelector("#redo").onclick = () => editor.redo();
  document.querySelector("#fit").onclick = () => editor.fit();
}
