import { ELEMENT_TYPES, ELEMENT_META, DEPENDENT_TYPES, formatEngineeringValue } from "./models.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const CELL = 60;
const PAD = 40;

export class CircuitEditor {
  constructor(svgEl, model, onChange) {
    this.svg = svgEl;
    this.model = model;
    this.onChange = onChange;

    this.activeTool = "resistor";
    this.selectedIds = new Set();
    this.pendingStart = null;
    this.hoverPoint = null;
    this.nodeRepresentatives = null;
    this.meshOverlays = null;
    this.branchOverlays = null;
    this.stepHighlight = null;
    this.flowSegments = null;
    this.showLabels = true;
    this.dragStart = null;
    this.isDragging = false;
    this.justDragged = false;
    this.isErasing = false;
    this.eraseSaved = false;
    this.editDrag = null;
    this.marquee = null;
    this.panDrag = null;
    this.externalDragTool = null;
    this.dropPreview = null;
    this.dropOrientation = "horizontal";
    this.onContextMenu = null;
    this.history = [];
    this.redoHistory = [];

    this.width = (model.cols - 1) * CELL + PAD * 2;
    this.height = (model.rows - 1) * CELL + PAD * 2;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this._updateViewBox();

    this._bindEvents();
    this.render();
  }

  get selectedId() {
    return this.selectedIds.size > 0 ? Array.from(this.selectedIds)[0] : null;
  }

  set selectedId(val) {
    this.selectedIds.clear();
    if (val) this.selectedIds.add(val);
  }

  _updateViewBox() {
    const vbW = this.width / this.zoom;
    const vbH = this.height / this.zoom;
    this.svg.setAttribute("viewBox", `${this.panX} ${this.panY} ${vbW} ${vbH}`);
  }

  setZoom(newZoom) {
    const clamped = Math.max(0.75, Math.min(2.2, newZoom));
    const oldW = this.width / this.zoom;
    const oldH = this.height / this.zoom;
    const newW = this.width / clamped;
    const newH = this.height / clamped;
    this.panX += (oldW - newW) / 2;
    this.panY += (oldH - newH) / 2;
    this.zoom = clamped;
    this._updateViewBox();
    this.render();
    this._notify();
  }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this._updateViewBox();
    this.render();
    this._notify();
  }

  setTool(tool) {
    this.activeTool = tool;
    this.pendingStart = null;
    if (tool !== "select") {
      this.selectedId = null;
    }
    this.render();
    this._notify();
  }

  setNodeLabels(nodeRepresentatives) {
    this.nodeRepresentatives = nodeRepresentatives;
  }

  setMeshOverlays(meshes) {
    this.meshOverlays = meshes;
  }

  setBranchOverlays(branchResults) {
    this.branchOverlays = branchResults ? new Map(branchResults.map((b) => [b.id, b])) : null;
  }

  setStepHighlight(highlight) {
    if (!highlight) {
      this.stepHighlight = null;
    } else {
      this.stepHighlight = {
        nodes: new Set(highlight.nodes || []),
        branches: new Set(highlight.branches || []),
        loopSegments: highlight.loopSegments || null,
        pointToNodeId: highlight.pointToNodeId || null,
        color: highlight.color || null,
      };
    }
  }

  setShowLabels(show) {
    this.showLabels = Boolean(show);
  }

  setFlowSegments(flowSegments) {
    this.flowSegments = flowSegments || null;
  }

  setExternalDragTool(tool) {
    this.externalDragTool = tool;
    this.dropPreview = null;
  }

  setContextMenuHandler(fn) {
    this.onContextMenu = fn;
  }

  getComponentScreenAnchor(comp) {
    if (!comp) return null;
    const rect = this.svg.getBoundingClientRect();
    const vbW = this.width / this.zoom;
    const vbH = this.height / this.zoom;
    const scaleX = rect.width / vbW;
    const scaleY = rect.height / vbH;
    const mx = comp.p2 ? (comp.p1.x + comp.p2.x) / 2 : comp.p1.x;
    const my = comp.p2 ? (comp.p1.y + comp.p2.y) / 2 : comp.p1.y;
    const svgPx = this._gridToPx({ x: mx, y: my });
    return {
      x: rect.left + (svgPx.x - this.panX) * scaleX,
      y: rect.top + (svgPx.y - this.panY) * scaleY,
    };
  }

  _placeWirePath(start, end) {
    if (start.x === end.x || start.y === end.y) {
      return this.model.addComponent({ type: ELEMENT_TYPES.WIRE, p1: start, p2: end });
    }
    const corner = { x: end.x, y: start.y };
    this.model.addComponent({ type: ELEMENT_TYPES.WIRE, p1: start, p2: corner });
    return this.model.addComponent({ type: ELEMENT_TYPES.WIRE, p1: corner, p2: end });
  }

  _computeDropPlacement(tool, pt) {
    if (!pt || !tool) return null;
    if (tool === ELEMENT_TYPES.GROUND) {
      return { p1: pt, p2: null };
    }
    if (this.dropOrientation === "vertical") {
      let y1 = pt.y - 1;
      let y2 = pt.y + 1;
      if (y1 < 0) {
        y1 = 0;
        y2 = 2;
      } else if (y2 >= this.model.rows) {
        y2 = this.model.rows - 1;
        y1 = y2 - 2;
      }
      return { p1: { x: pt.x, y: y1 }, p2: { x: pt.x, y: y2 } };
    }
    let x1 = pt.x - 1;
    let x2 = pt.x + 1;
    if (x1 < 0) {
      x1 = 0;
      x2 = 2;
    } else if (x2 >= this.model.cols) {
      x2 = this.model.cols - 1;
      x1 = x2 - 2;
    }
    return { p1: { x: x1, y: pt.y }, p2: { x: x2, y: pt.y } };
  }

  selectComponent(id) {
    this.selectedIds.clear();
    if (id) this.selectedIds.add(id);
    this.render();
    this._notify();
  }

  saveHistory() {
    this.history.push(JSON.stringify({
      components: this.model.components,
      counters: this.model.counters,
    }));
    if (this.history.length > 40) this.history.shift();
    this.redoHistory = [];
  }

  undo() {
    if (this.history.length === 0) return false;
    this.redoHistory.push(JSON.stringify({
      components: this.model.components,
      counters: this.model.counters,
    }));
    const prev = JSON.parse(this.history.pop());
    this.model.components = prev.components;
    this.model.counters = prev.counters;
    this.selectedIds.clear();
    this.pendingStart = null;
    this.render();
    this._notify();
    return true;
  }

  redo() {
    if (this.redoHistory.length === 0) return false;
    this.history.push(JSON.stringify({
      components: this.model.components,
      counters: this.model.counters,
    }));
    const nxt = JSON.parse(this.redoHistory.pop());
    this.model.components = nxt.components;
    this.model.counters = nxt.counters;
    this.selectedIds.clear();
    this.pendingStart = null;
    this.render();
    this._notify();
    return true;
  }

  nudgeSelected(dx, dy) {
    if (this.selectedIds.size === 0) return false;
    const comps = Array.from(this.selectedIds).map((id) => this.model.getById(id)).filter(Boolean);
    if (comps.length === 0) return false;

    for (const c of comps) {
      const pts = c.p2 ? [c.p1, c.p2] : [c.p1];
      for (const p of pts) {
        if (p.x + dx < 0 || p.x + dx >= this.model.cols || p.y + dy < 0 || p.y + dy >= this.model.rows) {
          return false;
        }
      }
    }

    this.saveHistory();
    for (const c of comps) {
      c.p1 = { x: c.p1.x + dx, y: c.p1.y + dy };
      if (c.p2) c.p2 = { x: c.p2.x + dx, y: c.p2.y + dy };
    }
    this.model.mergeCollinearWires();
    this.render();
    this._notify();
    return true;
  }

  _gridToPx(pt) {
    return {
      x: PAD + pt.x * CELL,
      y: PAD + pt.y * CELL,
    };
  }

  _pxToSvg(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const vbW = this.width / this.zoom;
    const vbH = this.height / this.zoom;
    return {
      x: this.panX + (clientX - rect.left) * (vbW / rect.width),
      y: this.panY + (clientY - rect.top) * (vbH / rect.height),
    };
  }

  _pxToGrid(clientX, clientY) {
    const { x: svgX, y: svgY } = this._pxToSvg(clientX, clientY);
    const gx = Math.round((svgX - PAD) / CELL);
    const gy = Math.round((svgY - PAD) / CELL);

    if (gx < 0 || gx >= this.model.cols || gy < 0 || gy >= this.model.rows) {
      return null;
    }
    return { x: gx, y: gy };
  }

  _snapOrthogonal(start, target) {
    if (!start || !target) return target;
    const dx = Math.abs(target.x - start.x);
    const dy = Math.abs(target.y - start.y);
    if (dx >= dy) {
      return { x: target.x, y: start.y };
    }
    return { x: start.x, y: target.y };
  }

  _bindEvents() {
    this.svg.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;

      // In Select mode: check endpoint handle drag or component body move drag
      if (this.activeTool === "select") {
        const handleEl = e.target.closest("[data-handle]");
        if (handleEl && this.selectedId) {
          const comp = this.model.getById(this.selectedId);
          if (comp && comp.p2) {
            this.editDrag = {
              mode: "handle",
              id: comp.id,
              handle: handleEl.getAttribute("data-handle"),
              origP1: { ...comp.p1 },
              origP2: { ...comp.p2 },
              saved: false,
            };
            return;
          }
        }

        const compGroup = e.target.closest("[data-comp-id]");
        const pt = this._pxToGrid(e.clientX, e.clientY);
        if (compGroup && pt) {
          const compId = compGroup.getAttribute("data-comp-id");
          const comp = this.model.getById(compId);
          if (comp) {
            if (e.shiftKey) {
              if (this.selectedIds.has(compId)) this.selectedIds.delete(compId);
              else this.selectedIds.add(compId);
            } else if (!this.selectedIds.has(compId)) {
              this.selectedIds.clear();
              this.selectedIds.add(compId);
            }
            const origMap = new Map();
            for (const sid of this.selectedIds) {
              const sc = this.model.getById(sid);
              if (sc) {
                origMap.set(sid, {
                  p1: { ...sc.p1 },
                  p2: sc.p2 ? { ...sc.p2 } : null,
                });
              }
            }
            this.editDrag = {
              mode: "move",
              id: compId,
              startPt: pt,
              origMap,
              saved: false,
            };
            this.render();
            this._notify();
            return;
          }
        }
        // Start marquee box selection on empty canvas
        const svgPt = this._pxToSvg(e.clientX, e.clientY);
        this.marquee = { x1: svgPt.x, y1: svgPt.y, x2: svgPt.x, y2: svgPt.y };
        return;
      }

      if (this.activeTool === "delete") {
        this.isErasing = true;
        this.eraseSaved = false;
        const compGroup = e.target.closest("[data-comp-id]");
        if (compGroup) {
          const compId = compGroup.getAttribute("data-comp-id");
          this.saveHistory();
          this.eraseSaved = true;
          this.model.removeById(compId);
          this.selectedIds.delete(compId);
          this.render();
          this._notify();
        }
        return;
      }

      if (this.activeTool === ELEMENT_TYPES.GROUND || this.pendingStart) {
        return;
      }
      const pt = this._pxToGrid(e.clientX, e.clientY);
      if (pt) {
        this.dragStart = pt;
        this.isDragging = false;
      }
    });

    this.svg.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.setZoom(this.zoom * factor);
      }
    }, { passive: false });

    this.svg.addEventListener("mousemove", (e) => {
      if (this.marquee) {
        const svgPt = this._pxToSvg(e.clientX, e.clientY);
        this.marquee.x2 = svgPt.x;
        this.marquee.y2 = svgPt.y;
        this.render();
        return;
      }

      if (this.isErasing) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const compGroup = el && el.closest("[data-comp-id]");
        if (compGroup) {
          const compId = compGroup.getAttribute("data-comp-id");
          if (!this.eraseSaved) {
            this.saveHistory();
            this.eraseSaved = true;
          }
          this.model.removeById(compId);
          this.selectedIds.delete(compId);
          this.justDragged = true;
          this.render();
          this._notify();
        }
        return;
      }

      const pt = this._pxToGrid(e.clientX, e.clientY);

      if (this.editDrag && pt) {
        if (this.editDrag.mode === "move") {
          let dx = pt.x - this.editDrag.startPt.x;
          let dy = pt.y - this.editDrag.startPt.y;

          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (const orig of this.editDrag.origMap.values()) {
            const pts = orig.p2 ? [orig.p1, orig.p2] : [orig.p1];
            for (const p of pts) {
              if (p.x < minX) minX = p.x;
              if (p.x > maxX) maxX = p.x;
              if (p.y < minY) minY = p.y;
              if (p.y > maxY) maxY = p.y;
            }
          }

          dx = Math.max(-minX, Math.min(this.model.cols - 1 - maxX, dx));
          dy = Math.max(-minY, Math.min(this.model.rows - 1 - maxY, dy));

          if (dx !== 0 || dy !== 0) {
            if (!this.editDrag.saved) {
              this.saveHistory();
              this.editDrag.saved = true;
            }
            for (const [sid, orig] of this.editDrag.origMap.entries()) {
              const sc = this.model.getById(sid);
              if (!sc) continue;
              sc.p1 = { x: orig.p1.x + dx, y: orig.p1.y + dy };
              if (sc.p2 && orig.p2) {
                sc.p2 = { x: orig.p2.x + dx, y: orig.p2.y + dy };
              }
            }
            this.render();
          }
        } else if (this.editDrag.mode === "handle") {
          const comp = this.model.getById(this.editDrag.id);
          if (!comp) return;
          const fixedPt = this.editDrag.handle === "p1" ? this.editDrag.origP2 : this.editDrag.origP1;
          const snappedEnd = this._snapOrthogonal(fixedPt, pt);
          if (snappedEnd.x !== fixedPt.x || snappedEnd.y !== fixedPt.y) {
            const curPt = this.editDrag.handle === "p1" ? comp.p1 : comp.p2;
            if (curPt.x !== snappedEnd.x || curPt.y !== snappedEnd.y) {
              if (!this.editDrag.saved) {
                this.saveHistory();
                this.editDrag.saved = true;
              }
              if (this.editDrag.handle === "p1") comp.p1 = snappedEnd;
              else comp.p2 = snappedEnd;
              this.render();
            }
          }
        }
        return;
      }

      if (this.dragStart && pt && (pt.x !== this.dragStart.x || pt.y !== this.dragStart.y)) {
        this.isDragging = true;
        this.pendingStart = this.dragStart;
      }

      const snapped =
        this.pendingStart && pt
          ? this.activeTool === ELEMENT_TYPES.WIRE
            ? pt
            : this._snapOrthogonal(this.pendingStart, pt)
          : pt;
      const changed =
        (snapped === null) !== (this.hoverPoint === null) ||
        (snapped && this.hoverPoint && (snapped.x !== this.hoverPoint.x || snapped.y !== this.hoverPoint.y));

      if (changed) {
        this.hoverPoint = snapped;
        this.render();
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (this.marquee) {
        const minX = Math.min(this.marquee.x1, this.marquee.x2);
        const maxX = Math.max(this.marquee.x1, this.marquee.x2);
        const minY = Math.min(this.marquee.y1, this.marquee.y2);
        const maxY = Math.max(this.marquee.y1, this.marquee.y2);
        const moved = Math.hypot(maxX - minX, maxY - minY) > 10;
        this.marquee = null;
        if (moved) {
          this.selectedIds.clear();
          for (const c of this.model.components) {
            const p1Px = this._gridToPx(c.p1);
            const p2Px = c.p2 ? this._gridToPx(c.p2) : p1Px;
            const mx = (p1Px.x + p2Px.x) / 2;
            const my = (p1Px.y + p2Px.y) / 2;
            if (mx >= minX && mx <= maxX && my >= minY && my <= maxY) {
              this.selectedIds.add(c.id);
            }
          }
          this.justDragged = true;
          setTimeout(() => { this.justDragged = false; }, 50);
          this.render();
          this._notify();
          return;
        }
        this.render();
      }

      if (this.isErasing) {
        const didErase = this.eraseSaved;
        this.isErasing = false;
        this.eraseSaved = false;
        if (didErase) {
          this.model.mergeCollinearWires();
          setTimeout(() => { this.justDragged = false; }, 50);
          this.render();
          this._notify();
        }
        return;
      }

      if (this.editDrag) {
        const wasSaved = this.editDrag.saved;
        this.editDrag = null;
        if (wasSaved) {
          this.model.mergeCollinearWires();
          this.justDragged = true;
          setTimeout(() => { this.justDragged = false; }, 50);
          this.render();
          this._notify();
        }
        return;
      }

      if (!this.dragStart) return;
      if (this.isDragging) {
        const pt = this._pxToGrid(e.clientX, e.clientY);
        const endPt = pt
          ? this.activeTool === ELEMENT_TYPES.WIRE
            ? pt
            : this._snapOrthogonal(this.dragStart, pt)
          : null;
        if (endPt && (endPt.x !== this.dragStart.x || endPt.y !== this.dragStart.y)) {
          this.saveHistory();
          const added =
            this.activeTool === ELEMENT_TYPES.WIRE
              ? this._placeWirePath(this.dragStart, endPt)
              : this.model.addComponent({
                  type: this.activeTool,
                  p1: this.dragStart,
                  p2: endPt,
                });
          if (this.activeTool === ELEMENT_TYPES.WIRE) this.model.mergeCollinearWires();
          if (added) this.selectedId = added.id;
          this.justDragged = true;
          setTimeout(() => { this.justDragged = false; }, 50);
          this.pendingStart = null;
          this.dragStart = null;
          this.isDragging = false;
          this.render();
          this._notify();
          return;
        }
      }
      this.dragStart = null;
      this.isDragging = false;
    });

    // Touch support for mobile/tablet devices
    let lastTouchPos = null;
    this.svg.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      lastTouchPos = { x: t.clientX, y: t.clientY };
      e.preventDefault();
      const target = document.elementFromPoint(t.clientX, t.clientY) || this.svg;
      target.dispatchEvent(new MouseEvent("mousedown", {
        bubbles: true, cancelable: true, button: 0, clientX: t.clientX, clientY: t.clientY,
      }));
    }, { passive: false });

    this.svg.addEventListener("touchmove", (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      lastTouchPos = { x: t.clientX, y: t.clientY };
      e.preventDefault();
      this.svg.dispatchEvent(new MouseEvent("mousemove", {
        bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY,
      }));
    }, { passive: false });

    this.svg.addEventListener("touchend", (e) => {
      if (!lastTouchPos) return;
      const { x, y } = lastTouchPos;
      lastTouchPos = null;
      const wasDragging = this.isDragging || (this.editDrag && this.editDrag.saved);
      window.dispatchEvent(new MouseEvent("mouseup", {
        bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
      }));
      if (!wasDragging) {
        const target = document.elementFromPoint(x, y) || this.svg;
        target.dispatchEvent(new MouseEvent("click", {
          bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
        }));
      }
    });

    // HTML5 Drag-and-Drop from Toolbar
    this.svg.addEventListener("dragover", (e) => {
      if (!this.externalDragTool) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const pt = this._pxToGrid(e.clientX, e.clientY);
      const placement = this._computeDropPlacement(this.externalDragTool, pt);
      const prev = this.dropPreview;
      const same =
        (!prev && !placement) ||
        (prev && placement && prev.p1.x === placement.p1.x && prev.p1.y === placement.p1.y);
      if (!same) {
        this.dropPreview = placement;
        this.render();
      }
    });

    this.svg.addEventListener("dragleave", () => {
      if (this.dropPreview) {
        this.dropPreview = null;
        this.render();
      }
    });

    this.svg.addEventListener("drop", (e) => {
      e.preventDefault();
      const tool = e.dataTransfer.getData("text/plain") || this.externalDragTool;
      const pt = this._pxToGrid(e.clientX, e.clientY);
      const placement = this._computeDropPlacement(tool, pt);
      this.externalDragTool = null;
      this.dropPreview = null;

      if (placement) {
        this.saveHistory();
        const added = this.model.addComponent({
          type: tool,
          p1: placement.p1,
          p2: placement.p2,
        });
        if (added) {
          this.activeTool = "select";
          this.selectedId = added.id;
        }
        this.render();
        this._notify();
      } else {
        this.render();
      }
    });

    this.svg.addEventListener("mouseleave", () => {
      this.hoverPoint = null;
      this.render();
    });

    this.svg.addEventListener("dblclick", (e) => {
      const compGroup = e.target.closest("[data-comp-id]");
      if (compGroup) {
        const compId = compGroup.getAttribute("data-comp-id");
        this.activeTool = "select";
        this.pendingStart = null;
        this.selectComponent(compId);
      }
    });

    this.svg.addEventListener("contextmenu", (e) => {
      if (this.pendingStart) {
        e.preventDefault();
        this.pendingStart = null;
        this.render();
        return;
      }
      const compGroup = e.target.closest("[data-comp-id]");
      if (compGroup && typeof this.onContextMenu === "function") {
        e.preventDefault();
        const compId = compGroup.getAttribute("data-comp-id");
        this.activeTool = "select";
        this.selectComponent(compId);
        this.onContextMenu(compId, e.clientX, e.clientY);
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.pendingStart) {
        this.pendingStart = null;
        this.render();
      }
      if (e.code === "Space" && (this.externalDragTool || this.dropPreview)) {
        e.preventDefault();
        this.dropOrientation = this.dropOrientation === "horizontal" ? "vertical" : "horizontal";
        if (this.externalDragTool && this.hoverPoint) {
          this.dropPreview = this._computeDropPlacement(this.externalDragTool, this.hoverPoint);
        }
        this.render();
        return;
      }
      if (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT") {
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && this.selectedIds.size > 0) {
        e.preventDefault();
        this.saveHistory();
        for (const sid of Array.from(this.selectedIds)) {
          this.model.removeById(sid);
        }
        this.selectedIds.clear();
        this.model.mergeCollinearWires();
        this.render();
        this._notify();
        return;
      }
      if (this.selectedIds.size > 0) {
        const arrowMap = {
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
        };
        if (arrowMap[e.key]) {
          e.preventDefault();
          const [dx, dy] = arrowMap[e.key];
          this.nudgeSelected(dx, dy);
        }
      }
    });

    this.svg.addEventListener("click", (e) => {
      if (this.justDragged) return;
      // Check if user clicked on a component in select or delete mode
      const compGroup = e.target.closest("[data-comp-id]");
      if (compGroup && (this.activeTool === "select" || this.activeTool === "delete")) {
        const compId = compGroup.getAttribute("data-comp-id");
        if (this.activeTool === "delete") {
          this.saveHistory();
          this.model.removeById(compId);
          this.selectedIds.delete(compId);
          this.model.mergeCollinearWires();
          this.render();
          this._notify();
        } else if (e.shiftKey) {
          if (this.selectedIds.has(compId)) this.selectedIds.delete(compId);
          else this.selectedIds.add(compId);
          this.render();
          this._notify();
        } else {
          this.selectComponent(compId);
        }
        return;
      }

      if (this.activeTool === "select") {
        this.selectedIds.clear();
        this.render();
        this._notify();
        return;
      }

      if (this.activeTool === "delete") return;

      const pt = this._pxToGrid(e.clientX, e.clientY);
      if (!pt) return;

      // Shift+Click: 1-click quick stamp for 2-terminal components
      if (e.shiftKey && this.activeTool !== ELEMENT_TYPES.GROUND && !this.pendingStart) {
        const placement = this._computeDropPlacement(this.activeTool, pt);
        if (placement) {
          this.saveHistory();
          const added = this.model.addComponent({
            type: this.activeTool,
            p1: placement.p1,
            p2: placement.p2,
          });
          if (this.activeTool === ELEMENT_TYPES.WIRE) this.model.mergeCollinearWires();
          if (added) this.selectedId = added.id;
          this.render();
          this._notify();
        }
        return;
      }

      if (this.activeTool === ELEMENT_TYPES.GROUND) {
        this.saveHistory();
        const added = this.model.addComponent({
          type: ELEMENT_TYPES.GROUND,
          p1: pt,
        });
        if (added) {
          this.selectedId = added.id;
          this.render();
          this._notify();
        }
        return;
      }

      // Two-terminal component placement
      if (!this.pendingStart) {
        this.pendingStart = pt;
        this.render();
      } else {
        const endPt =
          this.activeTool === ELEMENT_TYPES.WIRE ? pt : this._snapOrthogonal(this.pendingStart, pt);
        if (endPt.x === this.pendingStart.x && endPt.y === this.pendingStart.y) {
          this.pendingStart = null;
          this.render();
          return;
        }
        this.saveHistory();
        const added =
          this.activeTool === ELEMENT_TYPES.WIRE
            ? this._placeWirePath(this.pendingStart, endPt)
            : this.model.addComponent({
                type: this.activeTool,
                p1: this.pendingStart,
                p2: endPt,
              });
        this.pendingStart = null;
        if (added) {
          this.selectedId = added.id;
        }
        this.render();
        this._notify();
      }
    });
  }

  _notify() {
    if (typeof this.onChange === "function") {
      this.onChange();
    }
  }

  _el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  render() {
    this.svg.innerHTML = "";

    // 1. Grid lines & dots
    const gridGroup = this._el("g", { class: "grid-layer" }, this.svg);
    for (let x = 0; x < this.model.cols; x++) {
      const px = PAD + x * CELL;
      this._el("line", {
        x1: px, y1: PAD, x2: px, y2: this.height - PAD,
        stroke: "#1e293b", "stroke-width": 1,
      }, gridGroup);
    }
    for (let y = 0; y < this.model.rows; y++) {
      const py = PAD + y * CELL;
      this._el("line", {
        x1: PAD, y1: py, x2: this.width - PAD, y2: py,
        stroke: "#1e293b", "stroke-width": 1,
      }, gridGroup);
    }
    for (let x = 0; x < this.model.cols; x++) {
      for (let y = 0; y < this.model.rows; y++) {
        const { x: px, y: py } = this._gridToPx({ x, y });
        this._el("circle", {
          cx: px, cy: py, r: 2.3,
          fill: "#475569",
        }, gridGroup);
      }
    }

    // 2. Components (wires first, then elements, then grounds)
    const compLayer = this._el("g", { class: "components-layer" }, this.svg);
    const ordered = [
      ...this.model.components.filter((c) => c.type === ELEMENT_TYPES.WIRE),
      ...this.model.components.filter((c) => c.type !== ELEMENT_TYPES.WIRE && c.type !== ELEMENT_TYPES.GROUND),
      ...this.model.components.filter((c) => c.type === ELEMENT_TYPES.GROUND),
    ];

    for (const comp of ordered) {
      this._drawComponent(comp, compLayer, this.selectedIds.has(comp.id));
    }

    // 2.2 Alignment Snap Guides during Move / Handle Drag
    if (this.editDrag) {
      const guideLayer = this._el("g", { class: "guide-layer", "pointer-events": "none" }, this.svg);
      const movingIds = this.editDrag.origMap ? new Set(this.editDrag.origMap.keys()) : new Set([this.editDrag.id]);
      const activePts = [];
      for (const sid of movingIds) {
        const sc = this.model.getById(sid);
        if (sc) {
          activePts.push(sc.p1);
          if (sc.p2) activePts.push(sc.p2);
        }
      }
      const drawnX = new Set();
      const drawnY = new Set();
      for (const other of this.model.components) {
        if (movingIds.has(other.id)) continue;
        const oPts = other.p2 ? [other.p1, other.p2] : [other.p1];
        for (const op of oPts) {
          for (const ap of activePts) {
            if (ap.x === op.x && !drawnX.has(ap.x)) {
              drawnX.add(ap.x);
              const px = PAD + ap.x * CELL;
              this._el("line", {
                x1: px, y1: PAD, x2: px, y2: this.height - PAD,
                stroke: "rgba(251, 191, 36, 0.45)", "stroke-width": 1.2, "stroke-dasharray": "4 4",
              }, guideLayer);
            }
            if (ap.y === op.y && !drawnY.has(ap.y)) {
              drawnY.add(ap.y);
              const py = PAD + ap.y * CELL;
              this._el("line", {
                x1: PAD, y1: py, x2: this.width - PAD, y2: py,
                stroke: "rgba(251, 191, 36, 0.45)", "stroke-width": 1.2, "stroke-dasharray": "4 4",
              }, guideLayer);
            }
          }
        }
      }
    }

    // 2.3 Marquee Selection Box
    if (this.marquee) {
      const mx = Math.min(this.marquee.x1, this.marquee.x2);
      const my = Math.min(this.marquee.y1, this.marquee.y2);
      const mw = Math.abs(this.marquee.x2 - this.marquee.x1);
      const mh = Math.abs(this.marquee.y2 - this.marquee.y1);
      this._el("rect", {
        x: mx, y: my, width: mw, height: mh,
        fill: "rgba(56, 189, 248, 0.12)",
        stroke: "#38bdf8",
        "stroke-width": 1.5,
        "stroke-dasharray": "5 3",
        "pointer-events": "none",
      }, this.svg);
    }

    // 2.5 Node ID badges (Phase 2) + Animated Node Highlight
    if (this.nodeRepresentatives) {
      const nodeLayer = this._el("g", { class: "nodes-layer", "pointer-events": "none" }, this.svg);
      for (const [nodeId, pt] of this.nodeRepresentatives.entries()) {
        const px = this._gridToPx(pt);
        const isHighlighted = this.stepHighlight && this.stepHighlight.nodes.has(nodeId);
        const hColor = this.stepHighlight && this.stepHighlight.color ? this.stepHighlight.color : (nodeId === 0 ? "#34d399" : "#38bdf8");
        if (isHighlighted) {
          this._el("circle", {
            cx: px.x, cy: px.y, r: 14,
            fill: this.stepHighlight.color ? "rgba(251, 113, 133, 0.2)" : "rgba(56, 189, 248, 0.16)",
            stroke: hColor,
            "stroke-width": 2.2,
            class: "anim-pulse-node",
          }, nodeLayer);
        }
        if (!this.showLabels && !isHighlighted) continue;
        const bx = px.x - 14;
        const by = px.y - 16;
        const isGnd = nodeId === 0;
        this._el("rect", {
          x: bx - 10, y: by - 9, width: 20, height: 15, rx: 4,
          fill: isGnd ? "rgba(52, 211, 153, 0.25)" : "rgba(56, 189, 248, 0.25)",
          stroke: isGnd ? "#34d399" : "#38bdf8",
          "stroke-width": isHighlighted ? 1.8 : 1,
        }, nodeLayer);
        const txt = this._el("text", {
          x: bx, y: by + 2,
          fill: isGnd ? "#34d399" : "#38bdf8",
          "font-size": "9.5",
          "font-weight": "700",
          "text-anchor": "middle",
        }, nodeLayer);
        txt.textContent = `N${nodeId}`;
      }
    }

    // 2.55 Animated Step Highlight Overlay (Closed Mesh Loops & KCL Nodes/Wires)
    if (this.stepHighlight) {
      const animLayer = this._el("g", { class: "anim-layer", "pointer-events": "none" }, this.svg);

      if (this.stepHighlight.loopSegments && this.stepHighlight.loopSegments.length > 0) {
        // Draw full closed perimeter (including wires!) in clockwise order
        for (const seg of this.stepHighlight.loopSegments) {
          const p1 = this._gridToPx(seg.p1);
          const p2 = this._gridToPx(seg.p2);
          this._el("line", {
            x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
            stroke: "rgba(167, 139, 250, 0.28)",
            "stroke-width": 11,
            "stroke-linecap": "round",
          }, animLayer);
          this._el("line", {
            x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
            stroke: "#a78bfa",
            "stroke-width": 3.2,
            "stroke-linecap": "round",
            class: "anim-flow-line",
          }, animLayer);
        }
      } else if (this.stepHighlight.branches.size > 0 || this.stepHighlight.nodes.size > 0) {
        for (const comp of this.model.components) {
          if (!comp.p2) continue;
          const isHighlightedBranch = this.stepHighlight.branches.has(comp.id);
          const isHighlightedWire =
            comp.type === ELEMENT_TYPES.WIRE &&
            this.stepHighlight.pointToNodeId &&
            this.stepHighlight.nodes.has(this.stepHighlight.pointToNodeId.get(`${comp.p1.x},${comp.p1.y}`));

          if (!isHighlightedBranch && !isHighlightedWire) continue;

          const bColor = this.stepHighlight.color || "#38bdf8";
          const bHalo = this.stepHighlight.color ? "rgba(251, 113, 133, 0.28)" : "rgba(56, 189, 248, 0.25)";
          const p1 = this._gridToPx(comp.p1);
          const p2 = this._gridToPx(comp.p2);
          this._el("line", {
            x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
            stroke: bHalo,
            "stroke-width": 10,
            "stroke-linecap": "round",
          }, animLayer);
          this._el("line", {
            x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
            stroke: bColor,
            "stroke-width": 3,
            "stroke-linecap": "round",
            class: "anim-flow-line",
          }, animLayer);
        }
      }
    }

    // 2.58 Proportional Current Flow Dots Animation
    if (this.flowSegments && this.flowSegments.length > 0) {
      const flowLayer = this._el("g", { class: "flow-layer", "pointer-events": "none" }, this.svg);
      const maxI = Math.max(...this.flowSegments.map((s) => s.current), 1e-6);

      for (const seg of this.flowSegments) {
        const p1 = this._gridToPx(seg.p1);
        const p2 = this._gridToPx(seg.p2);
        // Speed proportional to current: duration = base * (maxI / I)
        const dur = Math.max(0.28, Math.min(3.5, 0.7 * (maxI / seg.current)));
        this._el("line", {
          x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
          stroke: "#34d399",
          "stroke-width": 4.2,
          "stroke-linecap": "round",
          class: "anim-flow-dots",
          style: `animation-duration: ${dur.toFixed(2)}s;`,
        }, flowLayer);
      }
    }

    // 2.6 Mesh Current Overlays (Phase 4)
    if (this.meshOverlays && this.meshOverlays.length > 0) {
      const meshLayer = this._el("g", { class: "mesh-layer", "pointer-events": "none" }, this.svg);
      for (const m of this.meshOverlays) {
        const c = this._gridToPx(m.centroid);
        // Draw clockwise circular arc + arrow
        this._el("path", {
          d: `M ${c.x - 16} ${c.y} A 16 16 0 1 1 ${c.x + 12} ${c.y + 10}`,
          fill: "none",
          stroke: "rgba(167, 139, 250, 0.75)",
          "stroke-width": 2,
          "stroke-dasharray": "4 2",
        }, meshLayer);
        this._el("polygon", {
          points: `${c.x + 16},${c.y + 6} ${c.x + 9},${c.y + 13} ${c.x + 15},${c.y + 14}`,
          fill: "#a78bfa",
        }, meshLayer);
        const lbl = this._el("text", {
          x: c.x, y: c.y - 2,
          fill: "#c4b5fd",
          "font-size": "11",
          "font-weight": "700",
          "text-anchor": "middle",
        }, meshLayer);
        lbl.textContent = m.id;
        const val = this._el("text", {
          x: c.x, y: c.y + 11,
          fill: "#e9d5ff",
          "font-size": "10",
          "font-weight": "600",
          "text-anchor": "middle",
        }, meshLayer);
        val.textContent = `${m.current.toFixed(2)}A`;
      }
    }

    // 2.7 Draggable Endpoint Handles for Selected Component
    if (this.activeTool === "select" && this.selectedId) {
      const selComp = this.model.getById(this.selectedId);
      if (selComp && selComp.p2) {
        const handleLayer = this._el("g", { class: "handles-layer" }, this.svg);
        const hp1 = this._gridToPx(selComp.p1);
        const hp2 = this._gridToPx(selComp.p2);
        this._el("circle", {
          cx: hp1.x, cy: hp1.y, r: 7,
          fill: "#38bdf8", stroke: "#ffffff", "stroke-width": 2,
          "data-handle": "p1", style: "cursor: grab;",
        }, handleLayer);
        this._el("circle", {
          cx: hp2.x, cy: hp2.y, r: 7,
          fill: "#38bdf8", stroke: "#ffffff", "stroke-width": 2,
          "data-handle": "p2", style: "cursor: grab;",
        }, handleLayer);
      }
    }

    // 3. Pending placement preview or Drag-and-Drop Ghost Symbol preview
    if (this.dropPreview && this.externalDragTool) {
      const ghostLayer = this._el("g", { opacity: "0.65", "pointer-events": "none" }, this.svg);
      const meta = ELEMENT_META[this.externalDragTool];
      this._drawComponent({
        id: `${meta.prefix}?`,
        type: this.externalDragTool,
        value: meta.defaultValue,
        p1: this.dropPreview.p1,
        p2: this.dropPreview.p2,
      }, ghostLayer, false);
    } else if (this.pendingStart) {
      const startPx = this._gridToPx(this.pendingStart);
      this._el("circle", {
        cx: startPx.x, cy: startPx.y, r: 6,
        fill: "rgba(56, 189, 248, 0.35)", stroke: "#38bdf8", "stroke-width": 2,
      }, this.svg);

      if (this.hoverPoint && (this.hoverPoint.x !== this.pendingStart.x || this.hoverPoint.y !== this.pendingStart.y)) {
        if (this.activeTool === ELEMENT_TYPES.WIRE) {
          const endPx = this._gridToPx(this.hoverPoint);
          if (this.hoverPoint.x !== this.pendingStart.x && this.hoverPoint.y !== this.pendingStart.y) {
            const cornerPx = this._gridToPx({ x: this.hoverPoint.x, y: this.pendingStart.y });
            this._el("polyline", {
              points: `${startPx.x},${startPx.y} ${cornerPx.x},${cornerPx.y} ${endPx.x},${endPx.y}`,
              fill: "none", stroke: "#38bdf8", "stroke-width": 2.5, "stroke-dasharray": "6 4",
            }, this.svg);
          } else {
            this._el("line", {
              x1: startPx.x, y1: startPx.y, x2: endPx.x, y2: endPx.y,
              stroke: "#38bdf8", "stroke-width": 2.5, "stroke-dasharray": "6 4",
            }, this.svg);
          }
        } else {
          const ghostLayer = this._el("g", { opacity: "0.65", "pointer-events": "none" }, this.svg);
          const meta = ELEMENT_META[this.activeTool];
          this._drawComponent({
            id: `${meta.prefix}?`,
            type: this.activeTool,
            value: meta.defaultValue,
            p1: this.pendingStart,
            p2: this.hoverPoint,
          }, ghostLayer, false);
        }
      }
    } else if (this.hoverPoint && this.activeTool !== "select" && this.activeTool !== "delete") {
      const hp = this._gridToPx(this.hoverPoint);
      this._el("circle", {
        cx: hp.x, cy: hp.y, r: 5,
        fill: "none", stroke: "#38bdf8", "stroke-width": 1.8,
      }, this.svg);
    }
  }

  _drawComponent(comp, parent, isSelected) {
    const g = this._el("g", {
      "data-comp-id": comp.id,
      class: `comp-item ${isSelected ? "selected" : ""}`,
      style: "cursor: pointer;",
    }, parent);

    const strokeColor = isSelected ? "#38bdf8" : "#e2e8f0";

    if (comp.type === ELEMENT_TYPES.GROUND) {
      const p = this._gridToPx(comp.p1);
      // Invisible hit area
      this._el("circle", { cx: p.x, cy: p.y + 10, r: 16, fill: "transparent" }, g);
      this._el("circle", { cx: p.x, cy: p.y, r: 4, fill: "#34d399" }, g);
      this._el("line", { x1: p.x, y1: p.y, x2: p.x, y2: p.y + 12, stroke: isSelected ? "#38bdf8" : "#34d399", "stroke-width": 2.2 }, g);
      this._el("line", { x1: p.x - 12, y1: p.y + 12, x2: p.x + 12, y2: p.y + 12, stroke: isSelected ? "#38bdf8" : "#34d399", "stroke-width": 2.2 }, g);
      this._el("line", { x1: p.x - 8, y1: p.y + 17, x2: p.x + 8, y2: p.y + 17, stroke: isSelected ? "#38bdf8" : "#34d399", "stroke-width": 2.2 }, g);
      this._el("line", { x1: p.x - 4, y1: p.y + 22, x2: p.x + 4, y2: p.y + 22, stroke: isSelected ? "#38bdf8" : "#34d399", "stroke-width": 2.2 }, g);
      return;
    }

    const p1 = this._gridToPx(comp.p1);
    const p2 = this._gridToPx(comp.p2);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;

    // Wide invisible hit line for easy clicking
    this._el("line", {
      x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
      stroke: "transparent", "stroke-width": 18,
    }, g);

    // Terminal dots
    this._el("circle", { cx: p1.x, cy: p1.y, r: 3.5, fill: isSelected ? "#38bdf8" : "#94a3b8" }, g);
    this._el("circle", { cx: p2.x, cy: p2.y, r: 3.5, fill: isSelected ? "#38bdf8" : "#94a3b8" }, g);

    if (comp.type === ELEMENT_TYPES.WIRE) {
      this._el("line", {
        x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
        stroke: isSelected ? "#38bdf8" : "#94a3b8", "stroke-width": 2.5,
      }, g);
      return;
    }

    // Group rotated along p1 -> p2 centered at midpoint (mx, my)
    const sym = this._el("g", {
      transform: `translate(${mx}, ${my}) rotate(${angle})`,
    }, g);

    const half = len / 2;

    if (comp.type === ELEMENT_TYPES.RESISTOR) {
      const bodyHalf = Math.min(20, half - 4);
      this._el("line", { x1: -half, y1: 0, x2: -bodyHalf, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: bodyHalf, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      // Zigzag
      const step = (bodyHalf * 2) / 6;
      const pts = [
        [-bodyHalf, 0],
        [-bodyHalf + step * 0.5, -7],
        [-bodyHalf + step * 1.5, 7],
        [-bodyHalf + step * 2.5, -7],
        [-bodyHalf + step * 3.5, 7],
        [-bodyHalf + step * 4.5, -7],
        [-bodyHalf + step * 5.5, 7],
        [bodyHalf, 0],
      ].map((p) => p.join(",")).join(" ");
      this._el("polyline", {
        points: pts, fill: "none",
        stroke: isSelected ? "#38bdf8" : "#fbbf24", "stroke-width": 2.2, "stroke-linejoin": "round",
      }, sym);
    } else if (comp.type === ELEMENT_TYPES.CAPACITOR) {
      const gap = 5;
      const plateH = 12;
      const capColor = isSelected ? "#38bdf8" : "#22d3ee";
      this._el("line", { x1: -half, y1: 0, x2: -gap, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: gap, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: -gap, y1: -plateH, x2: -gap, y2: plateH, stroke: capColor, "stroke-width": 2.8 }, sym);
      this._el("line", { x1: gap, y1: -plateH, x2: gap, y2: plateH, stroke: capColor, "stroke-width": 2.8 }, sym);
    } else if (comp.type === ELEMENT_TYPES.INDUCTOR) {
      const bodyHalf = Math.min(20, half - 4);
      const coilW = (bodyHalf * 2) / 4;
      const indColor = isSelected ? "#38bdf8" : "#34d399";
      this._el("line", { x1: -half, y1: 0, x2: -bodyHalf, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: bodyHalf, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      let d = `M ${-bodyHalf} 0`;
      for (let i = 0; i < 4; i++) {
        const xEnd = -bodyHalf + (i + 1) * coilW;
        d += ` A ${coilW / 2} ${coilW / 2} 0 0 1 ${xEnd} 0`;
      }
      this._el("path", {
        d, fill: "none", stroke: indColor, "stroke-width": 2.4, "stroke-linecap": "round",
      }, sym);
    } else if (comp.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
      const r = 16;
      this._el("line", { x1: -half, y1: 0, x2: -r, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: r, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("circle", {
        cx: 0, cy: 0, r,
        fill: "#0f172a", stroke: isSelected ? "#38bdf8" : "#fb7185", "stroke-width": 2.2,
      }, sym);
      // + near p1 (-x), - near p2 (+x)
      const plus = this._el("text", {
        x: -7, y: 4, fill: "#fb7185", "font-size": "13", "font-weight": "bold", "text-anchor": "middle",
      }, sym);
      plus.textContent = "+";
      const minus = this._el("text", {
        x: 7, y: 4, fill: "#94a3b8", "font-size": "14", "font-weight": "bold", "text-anchor": "middle",
      }, sym);
      minus.textContent = "−";
    } else if (comp.type === ELEMENT_TYPES.CURRENT_SOURCE) {
      const r = 16;
      this._el("line", { x1: -half, y1: 0, x2: -r, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: r, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("circle", {
        cx: 0, cy: 0, r,
        fill: "#0f172a", stroke: isSelected ? "#38bdf8" : "#a78bfa", "stroke-width": 2.2,
      }, sym);
      // Arrow pointing p1 -> p2 (+x direction)
      this._el("line", { x1: -9, y1: 0, x2: 7, y2: 0, stroke: "#a78bfa", "stroke-width": 2.2 }, sym);
      this._el("polygon", { points: "10,0 3,-4.5 3,4.5", fill: "#a78bfa" }, sym);
    } else if (DEPENDENT_TYPES.has(comp.type)) {
      const r = 18;
      const isVoltDep = comp.type === ELEMENT_TYPES.VCVS || comp.type === ELEMENT_TYPES.CCVS;
      const accent = isVoltDep ? "#fb7185" : "#a78bfa";
      this._el("line", { x1: -half, y1: 0, x2: -r, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      this._el("line", { x1: r, y1: 0, x2: half, y2: 0, stroke: strokeColor, "stroke-width": 2.2 }, sym);
      // Diamond (rhombus)
      this._el("polygon", {
        points: `0,${-r} ${r},0 0,${r} ${-r},0`,
        fill: "#0f172a",
        stroke: isSelected ? "#38bdf8" : accent,
        "stroke-width": 2.2,
      }, sym);

      if (isVoltDep) {
        const plus = this._el("text", {
          x: -7, y: 4, fill: accent, "font-size": "12", "font-weight": "bold", "text-anchor": "middle",
        }, sym);
        plus.textContent = "+";
        const minus = this._el("text", {
          x: 7, y: 4, fill: "#94a3b8", "font-size": "13", "font-weight": "bold", "text-anchor": "middle",
        }, sym);
        minus.textContent = "−";
      } else {
        this._el("line", { x1: -8, y1: 0, x2: 6, y2: 0, stroke: accent, "stroke-width": 2.2 }, sym);
        this._el("polygon", { points: "9,0 2,-4 2,4", fill: accent }, sym);
      }
    }

    // Label (kept upright, offset perpendicular to segment)
    const meta = ELEMENT_META[comp.type];
    const isHorizontal = Math.abs(dx) >= Math.abs(dy);
    const lx = isHorizontal ? mx : mx + 24;
    const ly = isHorizontal ? my - 22 : my + 4;
    const label = this._el("text", {
      x: lx,
      y: ly,
      fill: isSelected ? "#38bdf8" : "#cbd5e1",
      "font-size": "12",
      "font-weight": "600",
      "text-anchor": isHorizontal ? "middle" : "start",
      direction: "ltr",
    }, g);
    if (DEPENDENT_TYPES.has(comp.type)) {
      const ctrlLabel = comp.ctrlId ? `${meta.ctrlType}(${comp.ctrlId})` : "?";
      label.textContent = `${comp.id}: ${comp.value}·${ctrlLabel}`;
    } else {
      label.textContent = `${comp.id}: ${formatEngineeringValue(comp.value, meta.unit)}`;
    }

    if (this.showLabels && this.branchOverlays && this.branchOverlays.has(comp.id)) {
      const br = this.branchOverlays.get(comp.id);
      const resTxt = this._el("text", {
        x: lx,
        y: ly + 13,
        fill: "#34d399",
        "font-size": "10.5",
        "font-weight": "600",
        "text-anchor": isHorizontal ? "middle" : "start",
        direction: "ltr",
      }, g);
      resTxt.textContent = `${br.current.toFixed(2)}A | ${br.voltage.toFixed(2)}V`;
    }
  }
}
