import {
  CircuitModel,
  ELEMENT_TYPES,
  ELEMENT_META,
  DEPENDENT_TYPES,
  DYNAMIC_TYPES,
  QUICK_VALUE_PRESETS,
  formatEngineeringValue,
} from "./models.js";
import { CircuitEditor } from "./editor.js";
import { extractNetlist } from "./netlist.js";
import { solveKCL } from "./kcl_solver.js";
import { solveKVL } from "./kvl_solver.js";
import { solveTransient } from "./transient_solver.js";
import { solveTheveninNorton, solveSuperposition } from "./theorems_solver.js";
import { GuidedTour } from "./tour.js";

const model = new CircuitModel(12, 8);
const svgEl = document.getElementById("circuit-svg");

const toolBtns = document.querySelectorAll(".tool-btn[data-tool]");
const presetSelect = document.getElementById("preset-select");
const statusText = document.getElementById("status-text");
const countText = document.getElementById("count-text");
const propBox = document.getElementById("prop-box");
const compListEl = document.getElementById("comp-list");
const validationBox = document.getElementById("validation-box");
const netlistBox = document.getElementById("netlist-box");
const btnSolve = document.getElementById("btn-solve");
const resultsSection = document.getElementById("results-section");
const kclOutput = document.getElementById("kcl-output");
const kvlOutput = document.getElementById("kvl-output");
const comparisonOutput = document.getElementById("comparison-output");
const kclWalkthroughEl = document.getElementById("kcl-walkthrough");
const kvlWalkthroughEl = document.getElementById("kvl-walkthrough");
const theveninOutput = document.getElementById("thevenin-output");
const superpositionOutput = document.getElementById("superposition-output");
const thLoadSelect = document.getElementById("th-load-select");
const thNodeA = document.getElementById("th-node-a");
const thNodeB = document.getElementById("th-node-b");
const btnComputeThevenin = document.getElementById("btn-compute-thevenin");
const dcResultsShell = document.getElementById("dc-results-shell");
const transientResultsShell = document.getElementById("transient-results-shell");
const transientSlider = document.getElementById("transient-slider");
const transientTimeLabel = document.getElementById("transient-time-label");
const transientTableTime = document.getElementById("transient-table-time");
const transientTableEl = document.getElementById("transient-table");
const waveformSvg = document.getElementById("waveform-svg");
const waveformLegend = document.getElementById("waveform-legend");
const transientWalkthroughEl = document.getElementById("transient-walkthrough");
const transientDurationInput = document.getElementById("transient-duration");
const btnPlayTransient = document.getElementById("btn-play-transient");
const floatingToolbar = document.getElementById("floating-toolbar");
const contextMenuEl = document.getElementById("comp-context-menu");
const toastBox = document.getElementById("toast-box");
let toastTimer = null;

function showToast(msg) {
  if (!toastBox) return;
  toastBox.textContent = msg;
  toastBox.style.display = "block";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastBox.style.display = "none";
  }, 1900);
}

let lastNetlist = null;
let lastKclRes = null;
let lastKvlRes = null;
let lastTransientRes = null;
let activeTab = "kcl";
let kclStepIdx = 0;
let kvlStepIdx = 0;
let transStepIdx = 0;
let playTimer = null;
let transientTimer = null;
const AUTOSAVE_KEY = "dc_circuit_autosave_v1";

let showFlowEnabled = true;
let showLabelsEnabled = true;

const btnToggleFlow = document.getElementById("btn-toggle-flow");
const btnToggleLabels = document.getElementById("btn-toggle-labels");
const btnShare = document.getElementById("btn-share");
const btnExport = document.getElementById("btn-export");

const editor = new CircuitEditor(svgEl, model, updateUI);
const tour = new GuidedTour();

function encodeCircuitToBase64(data) {
  const json = JSON.stringify(data);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeCircuitFromBase64(str) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json);
}

function loadInitialCircuit() {
  try {
    if (window.location.hash.startsWith("#c=")) {
      const parsed = decodeCircuitFromBase64(window.location.hash.slice(3));
      if (parsed && Array.isArray(parsed.components)) {
        model.components = parsed.components;
        model.counters = parsed.counters || model.counters;
        return;
      }
    }
    const saved = localStorage.getItem(AUTOSAVE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.components) && parsed.components.length > 0) {
        model.components = parsed.components;
        model.counters = parsed.counters || model.counters;
        return;
      }
    }
  } catch {
    // Fallback to preset if URL/storage is invalid
  }
  model.loadTwoMeshPreset();
}

loadInitialCircuit();
editor.render();
updateUI();

btnToggleLabels.addEventListener("click", () => {
  showLabelsEnabled = !showLabelsEnabled;
  btnToggleLabels.classList.toggle("active", showLabelsEnabled);
  btnToggleLabels.textContent = showLabelsEnabled ? "🏷 Labels: ON" : "🏷 Labels: OFF";
  editor.setShowLabels(showLabelsEnabled);
  editor.render();
});

btnShare.addEventListener("click", async () => {
  try {
    const encoded = encodeCircuitToBase64({
      components: model.components,
      counters: model.counters,
    });
    const shareUrl = `${window.location.origin}${window.location.pathname}#c=${encoded}`;
    window.history.replaceState(null, "", `#c=${encoded}`);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(shareUrl);
    }
    const orig = btnShare.textContent;
    btnShare.textContent = "✓ Link Copied!";
    setTimeout(() => { btnShare.textContent = orig; }, 1800);
  } catch {
    btnShare.textContent = "⚠ Copy Failed";
    setTimeout(() => { btnShare.textContent = "🔗 Share"; }, 1800);
  }
});

btnExport.addEventListener("click", () => {
  const clone = svgEl.cloneNode(true);
  const vb = svgEl.getAttribute("viewBox").split(" ").map(Number);
  const w = vb[2] || 740;
  const h = vb[3] || 500;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", w);
  clone.setAttribute("height", h);

  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("width", "100%");
  bg.setAttribute("height", "100%");
  bg.setAttribute("fill", "#0b1120");
  clone.insertBefore(bg, clone.firstChild);

  const svgStr = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);

    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(pngBlob);
      a.download = "circuit.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
  };
  img.src = url;
});

document.getElementById("btn-tour").addEventListener("click", () => {
  tour.start();
});

if (tour.shouldAutoStart()) {
  setTimeout(() => tour.start(), 450);
}

function activateTool(tool) {
  toolBtns.forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  editor.setTool(tool);
}

toolBtns.forEach((btn) => {
  btn.addEventListener("click", () => activateTool(btn.dataset.tool));
  if (btn.getAttribute("draggable") === "true") {
    btn.addEventListener("dragstart", (e) => {
      const tool = btn.dataset.tool;
      e.dataTransfer.setData("text/plain", tool);
      e.dataTransfer.effectAllowed = "copy";
      editor.setExternalDragTool(tool);
    });
    btn.addEventListener("dragend", () => {
      editor.setExternalDragTool(null);
      editor.render();
    });
  }
});

presetSelect.addEventListener("change", () => {
  editor.saveHistory();
  const val = presetSelect.value;
  if (val === "2m") model.loadTwoMeshPreset();
  else if (val === "3m") model.loadThreeMeshSupermeshPreset();
  else if (val === "dep") model.loadDependentSourcePreset();
  else if (val === "rc") model.loadFirstOrderRCPreset();
  else if (val === "rlc") model.loadSecondOrderRLCPreset();

  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
});

document.getElementById("btn-undo").addEventListener("click", () => {
  if (editor.undo()) showToast("↩ Undid last action");
});

document.getElementById("btn-redo").addEventListener("click", () => {
  if (editor.redo()) showToast("↪ Redid action");
});

document.getElementById("btn-zoom-in").addEventListener("click", () => editor.setZoom(editor.zoom * 1.18));
document.getElementById("btn-zoom-out").addEventListener("click", () => editor.setZoom(editor.zoom / 1.18));
document.getElementById("btn-zoom-reset").addEventListener("click", () => editor.resetView());

const workspaceEl = document.querySelector(".workspace");
const btnFocusMode = document.getElementById("btn-focus-mode");
btnFocusMode.addEventListener("click", () => {
  const isFocus = workspaceEl.classList.toggle("focus-mode");
  btnFocusMode.classList.toggle("active", isFocus);
  btnFocusMode.textContent = isFocus ? "⤡ Exit Focus" : "⤢ Focus";
});

document.getElementById("btn-clear").addEventListener("click", () => {
  if (model.components.length === 0) return;
  editor.saveHistory();
  model.clear();
  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
  showToast("Canvas cleared");
});

// Keyboard shortcuts for fast editing
window.addEventListener("keydown", (e) => {
  if (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT") {
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
    e.preventDefault();
    if (editor.undo()) showToast("↩ Undid last action");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
    e.preventDefault();
    if (editor.redo()) showToast("↪ Redid action");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    if (editor.selectedId) {
      e.preventDefault();
      editor.saveHistory();
      const dup = model.duplicateComponent(editor.selectedId);
      if (dup) {
        editor.selectedId = dup.id;
        showToast(`Duplicated as ${dup.id}`);
      }
      editor.render();
      updateUI();
    }
    return;
  }
  if (e.key === "Escape") {
    hideContextMenu();
  }
  const keyMap = {
    s: "select",
    r: "resistor",
    c: "capacitor",
    l: "inductor",
    v: "voltage_source",
    i: "current_source",
    w: "wire",
    g: "ground",
    d: "delete",
    "1": "vcvs",
    "2": "vccs",
    "3": "ccvs",
    "4": "cccs",
  };
  const tool = keyMap[e.key.toLowerCase()];
  if (tool) {
    activateTool(tool);
  }
});

// Tab switching in results
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopAutoPlay();
    activeTab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    document.getElementById(`tab-${activeTab}`).classList.add("active");
    applyActiveStepHighlight();
  });
});

document.getElementById("btn-stop-anim").addEventListener("click", () => {
  stopAutoPlay();
  editor.setStepHighlight(null);
  editor.setFlowSegments(null);
  editor.render();
});

btnToggleFlow.addEventListener("click", () => {
  showFlowEnabled = !showFlowEnabled;
  btnToggleFlow.classList.toggle("active", showFlowEnabled);
  btnToggleFlow.textContent = showFlowEnabled ? "⚡ Current Flow: ON" : "⚡ Current Flow: OFF";
  applyActiveStepHighlight();
});

function stopAutoPlay() {
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = null;
  }
  if (transientTimer) {
    clearInterval(transientTimer);
    transientTimer = null;
    btnPlayTransient.textContent = "▶ Animate t = 0 → T";
  }
  document.querySelectorAll(".btn-play-walk").forEach((b) => {
    b.textContent = "▶ Auto-Play";
  });
}

function updateUI() {
  // Sync toolbar active button (e.g. after double-click select)
  toolBtns.forEach((b) => b.classList.toggle("active", b.dataset.tool === editor.activeTool));

  const toolLabels = {
    select: "Select mode: click any element (or double-click anytime) to edit.",
    resistor: "Resistor mode: drag or click two grid points.",
    voltage_source: "Voltage Source mode: drag or click (+) then (−).",
    current_source: "Current Source mode: drag or click tail then arrow head.",
    vcvs: "VCVS mode: drag or click (+) then (−), then choose controlling element.",
    vccs: "VCCS mode: drag or click tail then arrow head, then choose controlling element.",
    ccvs: "CCVS mode: drag or click (+) then (−), then choose controlling element.",
    cccs: "CCCS mode: drag or click tail then arrow head, then choose controlling element.",
    wire: "Wire mode: drag or click two grid points to connect.",
    ground: "Ground mode: click any grid point to place GND.",
    delete: "Delete mode: click any component to remove it.",
  };
  statusText.textContent = toolLabels[editor.activeTool] || "";
  countText.textContent = `Components: ${model.components.length}`;

  document.getElementById("btn-undo").disabled = editor.history.length === 0;
  document.getElementById("btn-redo").disabled = editor.redoHistory.length === 0;
  document.getElementById("zoom-label").textContent = `${Math.round(editor.zoom * 100)}%`;

  const selCount = editor.selectedIds.size;
  const selected = selCount === 1 ? model.getById(editor.selectedId) : null;
  if (selCount > 1) {
    propBox.innerHTML = `
      <div><strong>${selCount} elements selected</strong></div>
      <span style="color: var(--muted); font-size:0.82rem;">Drag any selected item or use Arrow keys (↑↓←→) to move the group.</span>
      <button class="btn danger" id="btn-del-group" style="justify-content:center;">🗑 Delete All (${selCount})</button>
    `;
    document.getElementById("btn-del-group").addEventListener("click", () => {
      editor.saveHistory();
      for (const sid of Array.from(editor.selectedIds)) {
        model.removeById(sid);
      }
      editor.selectedIds.clear();
      model.mergeCollinearWires();
      editor.render();
      updateUI();
    });
  } else if (!selected) {
    propBox.innerHTML = `<span style="color: var(--muted);">Click an element in <strong>Select</strong> mode, drag a box to multi-select, or double-click to edit.</span>`;
  } else {
    const meta = ELEMENT_META[selected.type];
    const hasValue = selected.type !== ELEMENT_TYPES.WIRE && selected.type !== ELEMENT_TYPES.GROUND;
    const isDep = DEPENDENT_TYPES.has(selected.type);
    const isDyn = DYNAMIC_TYPES.has(selected.type);
    const canFlip =
      selected.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
      selected.type === ELEMENT_TYPES.CURRENT_SOURCE ||
      isDep;
    const quickChips = QUICK_VALUE_PRESETS[selected.type] || null;

    const ctrlCandidates = model.components.filter(
      (c) =>
        c.id !== selected.id &&
        (c.type === ELEMENT_TYPES.RESISTOR ||
          c.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
          c.type === ELEMENT_TYPES.CURRENT_SOURCE)
    );
    const ctrlOptions = [
      `<option value="">-- Select --</option>`,
      ...ctrlCandidates.map(
        (c) => `<option value="${c.id}" ${c.id === selected.ctrlId ? "selected" : ""}>${meta.ctrlType}(${c.id})</option>`
      ),
    ].join("");

    propBox.innerHTML = `
      <div class="prop-row"><strong>ID:</strong> <span>${selected.id} (${meta.label})</span></div>
      ${hasValue ? `
        <div class="prop-row">
          <label for="prop-val"><strong>${isDep ? "Gain" : "Value"} (${meta.unit}):</strong></label>
          <input id="prop-val" type="text" inputmode="decimal" value="${isDep ? selected.value : formatEngineeringValue(selected.value, "")}" title="Supports k, m, u, M (e.g. 10k, 100u)" />
        </div>
      ` : ""}
      ${hasValue && quickChips ? `
        <div class="quick-chips">
          ${quickChips.map((q) => `<button type="button" class="quick-chip" data-qval="${q}">${q}${meta.unit}</button>`).join("")}
        </div>
      ` : ""}
      ${isDyn ? `
        <div class="prop-row">
          <label for="prop-init"><strong>Initial ${selected.type === ELEMENT_TYPES.CAPACITOR ? "v(0)" : "i(0)"} (${meta.initUnit}):</strong></label>
          <input id="prop-init" type="number" step="any" value="${selected.initValue || 0}" />
        </div>
      ` : ""}
      ${isDep ? `
        <div class="prop-row">
          <label for="prop-ctrl"><strong>Controlled By:</strong></label>
          <select id="prop-ctrl">${ctrlOptions}</select>
        </div>
      ` : ""}
      <div style="display:flex; gap:8px; margin-top:4px; flex-wrap:wrap;">
        ${selected.p2 ? `<button class="btn" id="btn-rotate" style="flex:1; justify-content:center;">↻ Rotate 90°</button>` : ""}
        ${canFlip ? `<button class="btn" id="btn-flip" style="flex:1; justify-content:center;">⇄ Flip Polarity</button>` : ""}
        <button class="btn" id="btn-dup-sel" style="flex:1; justify-content:center;" title="Ctrl+D">⧉ Duplicate</button>
        <button class="btn danger" id="btn-del-sel" style="flex:1; justify-content:center;">🗑 Delete</button>
      </div>
    `;

    if (hasValue) {
      const valInput = document.getElementById("prop-val");
      valInput.addEventListener("change", () => {
        editor.saveHistory();
        if (model.updateValue(selected.id, valInput.value)) {
          editor.render();
          updateUI();
        }
      });
      propBox.querySelectorAll(".quick-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          editor.saveHistory();
          model.updateValue(selected.id, chip.dataset.qval);
          editor.render();
          updateUI();
        });
      });
    }

    if (isDyn) {
      const initInput = document.getElementById("prop-init");
      initInput.addEventListener("change", () => {
        editor.saveHistory();
        model.updateInitValue(selected.id, initInput.value);
        editor.render();
        updateUI();
      });
    }

    if (isDep) {
      const ctrlSelect = document.getElementById("prop-ctrl");
      ctrlSelect.addEventListener("change", () => {
        editor.saveHistory();
        model.updateCtrlId(selected.id, ctrlSelect.value);
        editor.render();
        updateUI();
      });
    }

    if (selected.p2) {
      document.getElementById("btn-rotate").addEventListener("click", () => {
        editor.saveHistory();
        model.rotateComponent(selected.id);
        editor.render();
        updateUI();
      });
    }

    if (canFlip) {
      document.getElementById("btn-flip").addEventListener("click", () => {
        editor.saveHistory();
        model.flipPolarity(selected.id);
        editor.render();
        updateUI();
      });
    }

    document.getElementById("btn-dup-sel").addEventListener("click", () => {
      editor.saveHistory();
      const dup = model.duplicateComponent(selected.id);
      if (dup) editor.selectedId = dup.id;
      editor.render();
      updateUI();
    });

    document.getElementById("btn-del-sel").addEventListener("click", () => {
      editor.saveHistory();
      model.removeById(selected.id);
      editor.selectedId = null;
      editor.render();
      updateUI();
    });
  }

  compListEl.innerHTML = "";
  if (model.components.length === 0) {
    compListEl.innerHTML = `<li style="color: var(--muted); cursor: default;">Circuit is empty</li>`;
  } else {
    model.components.forEach((comp) => {
      const meta = ELEMENT_META[comp.type];
      const li = document.createElement("li");
      if (comp.id === editor.selectedId) li.classList.add("active");

      const valStr = DEPENDENT_TYPES.has(comp.type)
        ? `${comp.value}·${meta.ctrlType}(${comp.ctrlId || "?"})`
        : meta.unit
          ? `${comp.value}${meta.unit}`
          : meta.label;
      const coordStr = comp.p2
        ? `(${comp.p1.x},${comp.p1.y})→(${comp.p2.x},${comp.p2.y})`
        : `(${comp.p1.x},${comp.p1.y})`;

      li.innerHTML = `
        <span><strong>${comp.id}</strong>: ${valStr}</span>
        <span class="coords">${coordStr}</span>
      `;
      li.addEventListener("click", () => {
        activateTool("select");
        editor.selectComponent(comp.id);
      });
      compListEl.appendChild(li);
    });
  }

  // Netlist extraction & validation
  const netlist = extractNetlist(model);
  lastNetlist = netlist;
  btnSolve.disabled = !netlist.isValid;
  stopAutoPlay();
  editor.setNodeLabels(netlist.nodeRepresentatives);
  editor.setMeshOverlays(null);
  editor.setBranchOverlays(null);
  editor.setStepHighlight(null);
  editor.setFlowSegments(null);
  resultsSection.style.display = "none";
  editor.render();

  // Auto-save to localStorage
  try {
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({ components: model.components, counters: model.counters })
    );
  } catch {
    // Ignore quota errors
  }

  let valHtml = netlist.isValid
    ? `<span class="status-badge valid">Ready to Solve ✓ (${netlist.nodeIds.length} nodes, ${netlist.branches.length} branches)</span>`
    : `<span class="status-badge invalid">Fix Issues Before Solving</span>`;

  validationBox.innerHTML = valHtml;

  const appendIssue = (item, cls, prefix) => {
    const div = document.createElement("div");
    const hasTarget = (item.nodes && item.nodes.length > 0) || (item.branches && item.branches.length > 0);
    div.className = `${cls}${hasTarget ? " clickable" : ""}`;
    div.textContent = `${prefix} ${item.text}`;
    if (hasTarget) {
      div.title = "Click to highlight on circuit";
      div.addEventListener("click", () => {
        editor.setStepHighlight({
          nodes: item.nodes,
          branches: item.branches,
          pointToNodeId: netlist.pointToNodeId,
          color: "#fb7185",
        });
        editor.render();
      });
    }
    validationBox.appendChild(div);
  };

  for (const err of netlist.errors) appendIssue(err, "val-msg", "•");
  for (const warn of netlist.warnings) appendIssue(warn, "val-warn", "⚠");

  if (netlist.branches.length === 0) {
    netlistBox.innerHTML = `<span style="color: var(--muted);">No branches extracted</span>`;
  } else {
    netlistBox.innerHTML = netlist.branches
      .map((b) => {
        const meta = ELEMENT_META[b.type];
        const pol = b.type === ELEMENT_TYPES.VOLTAGE_SOURCE ? "(+→−)" : b.type === ELEMENT_TYPES.CURRENT_SOURCE ? "(→)" : "";
        return `<div><strong>${b.id}</strong>: N${b.n1} — N${b.n2} ${pol} = ${b.value}${meta.unit}</div>`;
      })
      .join("");
  }

  renderFloatingToolbar(selected);
}

function renderFloatingToolbar(selected) {
  if (!selected || editor.activeTool !== "select") {
    floatingToolbar.style.display = "none";
    return;
  }

  const anchor = editor.getComponentScreenAnchor(selected);
  if (!anchor) {
    floatingToolbar.style.display = "none";
    return;
  }

  const meta = ELEMENT_META[selected.type];
  const hasValue = selected.type !== ELEMENT_TYPES.WIRE && selected.type !== ELEMENT_TYPES.GROUND;
  const isDep = DEPENDENT_TYPES.has(selected.type);
  const canFlip =
    selected.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
    selected.type === ELEMENT_TYPES.CURRENT_SOURCE ||
    isDep;

  floatingToolbar.innerHTML = `
    <span class="ft-id">${selected.id}</span>
    ${hasValue ? `<input id="ft-val" type="text" inputmode="decimal" value="${isDep ? selected.value : formatEngineeringValue(selected.value, "")}" title="${meta.unit} (e.g. 10k, 100u)" />` : ""}
    ${selected.p2 ? `<button class="ft-btn" id="ft-rot" title="Rotate 90°">↻</button>` : ""}
    ${canFlip ? `<button class="ft-btn" id="ft-flip" title="Flip Polarity">⇄</button>` : ""}
    <button class="ft-btn" id="ft-dup" title="Duplicate (Ctrl+D)">⧉</button>
    <button class="ft-btn danger" id="ft-del" title="Delete">🗑</button>
  `;

  floatingToolbar.style.display = "flex";
  const topPos = Math.max(56, anchor.y - 26);
  const leftPos = Math.max(110, Math.min(window.innerWidth - 110, anchor.x));
  floatingToolbar.style.left = `${leftPos}px`;
  floatingToolbar.style.top = `${topPos}px`;

  if (hasValue) {
    const ftVal = document.getElementById("ft-val");
    ftVal.addEventListener("change", () => {
      editor.saveHistory();
      model.updateValue(selected.id, ftVal.value);
      editor.render();
      updateUI();
    });
  }
  if (selected.p2) {
    document.getElementById("ft-rot").addEventListener("click", () => {
      editor.saveHistory();
      model.rotateComponent(selected.id);
      editor.render();
      updateUI();
    });
  }
  if (canFlip) {
    document.getElementById("ft-flip").addEventListener("click", () => {
      editor.saveHistory();
      model.flipPolarity(selected.id);
      editor.render();
      updateUI();
    });
  }
  document.getElementById("ft-dup").addEventListener("click", () => {
    editor.saveHistory();
    const dup = model.duplicateComponent(selected.id);
    if (dup) editor.selectedId = dup.id;
    editor.render();
    updateUI();
  });
  document.getElementById("ft-del").addEventListener("click", () => {
    editor.saveHistory();
    model.removeById(selected.id);
    editor.selectedId = null;
    editor.render();
    updateUI();
  });
}

function hideContextMenu() {
  contextMenuEl.style.display = "none";
}

function showContextMenu(compId, clientX, clientY) {
  const comp = model.getById(compId);
  if (!comp) return;

  const hasValue = comp.type !== ELEMENT_TYPES.WIRE && comp.type !== ELEMENT_TYPES.GROUND;
  const isDep = DEPENDENT_TYPES.has(comp.type);
  const canFlip =
    comp.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
    comp.type === ELEMENT_TYPES.CURRENT_SOURCE ||
    isDep;

  contextMenuEl.innerHTML = `
    ${hasValue ? `<button id="cm-edit"><span>✏️ Edit Value</span></button>` : ""}
    ${comp.p2 ? `<button id="cm-rot"><span>↻ Rotate 90°</span></button>` : ""}
    ${canFlip ? `<button id="cm-flip"><span>⇄ Flip Polarity</span></button>` : ""}
    <button id="cm-dup"><span>⧉ Duplicate</span><span style="color:var(--muted);font-size:0.74rem;">Ctrl+D</span></button>
    <button id="cm-del" class="danger"><span>🗑 Delete</span><span style="font-size:0.74rem;">Del</span></button>
  `;

  contextMenuEl.style.display = "flex";
  const mw = 185;
  const mh = contextMenuEl.offsetHeight || 160;
  contextMenuEl.style.left = `${Math.min(window.innerWidth - mw - 10, clientX)}px`;
  contextMenuEl.style.top = `${Math.min(window.innerHeight - mh - 10, clientY)}px`;

  if (hasValue) {
    document.getElementById("cm-edit").addEventListener("click", () => {
      hideContextMenu();
      const inp = document.getElementById("ft-val") || document.getElementById("prop-val");
      if (inp) {
        inp.focus();
        inp.select();
      }
    });
  }
  if (comp.p2) {
    document.getElementById("cm-rot").addEventListener("click", () => {
      hideContextMenu();
      editor.saveHistory();
      model.rotateComponent(comp.id);
      editor.render();
      updateUI();
    });
  }
  if (canFlip) {
    document.getElementById("cm-flip").addEventListener("click", () => {
      hideContextMenu();
      editor.saveHistory();
      model.flipPolarity(comp.id);
      editor.render();
      updateUI();
    });
  }
  document.getElementById("cm-dup").addEventListener("click", () => {
    hideContextMenu();
    editor.saveHistory();
    const dup = model.duplicateComponent(comp.id);
    if (dup) editor.selectedId = dup.id;
    editor.render();
    updateUI();
  });
  document.getElementById("cm-del").addEventListener("click", () => {
    hideContextMenu();
    editor.saveHistory();
    model.removeById(comp.id);
    editor.selectedId = null;
    editor.render();
    updateUI();
  });
}

editor.setContextMenuHandler((compId, x, y) => {
  showContextMenu(compId, x, y);
});

window.addEventListener("click", (e) => {
  if (!e.target.closest("#comp-context-menu")) {
    hideContextMenu();
  }
});

window.addEventListener("scroll", () => {
  const sel = editor.selectedId ? model.getById(editor.selectedId) : null;
  renderFloatingToolbar(sel);
  hideContextMenu();
});

window.addEventListener("resize", () => {
  const sel = editor.selectedId ? model.getById(editor.selectedId) : null;
  renderFloatingToolbar(sel);
  hideContextMenu();
});

function formatMatrixBlock(matrix) {
  const { A, b, labels } = matrix;
  const rows = A.map((row, i) => {
    const rStr = row.map((v) => v.toFixed(3).padStart(7, " ")).join(" ");
    return `[ ${rStr} ] [ ${labels[i].padEnd(5, " ")} ] = [ ${b[i].toFixed(3).padStart(7, " ")} ]`;
  });
  return `
    <details class="matrix-details">
      <summary>Show System Matrix (Ax = b)</summary>
      <pre>${rows.join("\n")}</pre>
    </details>
  `;
}

function renderWalkthrough(container, steps, getIdx, setIdx) {
  if (!steps || steps.length === 0) {
    container.innerHTML = `<div class="val-msg">No steps available.</div>`;
    return;
  }

  const idx = getIdx();
  const step = steps[idx];

  const pills = steps
    .map((_, i) => `<button class="step-pill ${i === idx ? "active" : ""}" data-step-idx="${i}">Step ${i + 1}</button>`)
    .join("");

  container.innerHTML = `
    <div class="walkthrough-player">
      <div class="player-controls">
        <div class="player-btns">
          <button class="btn btn-prev" ${idx === 0 ? "disabled" : ""}>⏮ Prev</button>
          <button class="btn primary btn-play-walk">${playTimer ? "⏸ Pause" : "▶ Auto-Play"}</button>
          <button class="btn btn-next" ${idx === steps.length - 1 ? "disabled" : ""}>Next ⏭</button>
        </div>
        <div class="step-pills">${pills}</div>
      </div>
      <div class="step-card">
        <h3>${step.title}</h3>
        <p>${step.description}</p>
        ${step.tip ? `<div class="step-tip"><strong>💡 Key Rule:</strong> ${step.tip}</div>` : ""}
        <div class="formula-box">${step.formula}</div>
      </div>
    </div>
  `;

  container.querySelector(".btn-prev").addEventListener("click", () => {
    stopAutoPlay();
    if (getIdx() > 0) {
      setIdx(getIdx() - 1);
      renderWalkthrough(container, steps, getIdx, setIdx);
      applyActiveStepHighlight();
    }
  });

  container.querySelector(".btn-next").addEventListener("click", () => {
    stopAutoPlay();
    if (getIdx() < steps.length - 1) {
      setIdx(getIdx() + 1);
      renderWalkthrough(container, steps, getIdx, setIdx);
      applyActiveStepHighlight();
    }
  });

  container.querySelector(".btn-play-walk").addEventListener("click", () => {
    if (playTimer) {
      stopAutoPlay();
      return;
    }
    if (getIdx() >= steps.length - 1) {
      setIdx(0);
      renderWalkthrough(container, steps, getIdx, setIdx);
      applyActiveStepHighlight();
    }
    playTimer = setInterval(() => {
      if (getIdx() < steps.length - 1) {
        setIdx(getIdx() + 1);
        renderWalkthrough(container, steps, getIdx, setIdx);
        applyActiveStepHighlight();
      } else {
        stopAutoPlay();
      }
    }, 2400);
    container.querySelector(".btn-play-walk").textContent = "⏸ Pause";
  });

  container.querySelectorAll(".step-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      stopAutoPlay();
      setIdx(Number(pill.dataset.stepIdx));
      renderWalkthrough(container, steps, getIdx, setIdx);
      applyActiveStepHighlight();
    });
  });
}

function applyActiveStepHighlight() {
  const flow = lastKvlRes && lastKvlRes.flowSegments ? lastKvlRes.flowSegments : null;

  if (lastNetlist && lastNetlist.isDynamic && lastTransientRes) {
    const s = lastTransientRes.steps[transStepIdx];
    editor.setMeshOverlays(null);
    editor.setFlowSegments(null);
    editor.setStepHighlight({
      nodes: s.highlightNodes,
      branches: s.highlightBranches,
      pointToNodeId: lastNetlist ? lastNetlist.pointToNodeId : null,
    });
  } else if (activeTab === "kcl" && lastKclRes && lastKclRes.steps) {
    const s = lastKclRes.steps[kclStepIdx];
    editor.setMeshOverlays(null);
    editor.setStepHighlight({
      nodes: s.highlightNodes,
      branches: s.highlightBranches,
      pointToNodeId: lastNetlist ? lastNetlist.pointToNodeId : null,
    });
    editor.setFlowSegments(showFlowEnabled && s.showFlow ? flow : null);
  } else if (activeTab === "kvl" && lastKvlRes && lastKvlRes.steps) {
    const s = lastKvlRes.steps[kvlStepIdx];
    editor.setMeshOverlays(s.showMeshOverlays ? lastKvlRes.meshes : null);
    editor.setStepHighlight({
      nodes: s.highlightNodes,
      branches: s.highlightBranches,
      loopSegments: s.highlightLoopSegments || null,
    });
    editor.setFlowSegments(showFlowEnabled && s.showFlow ? flow : null);
  } else {
    editor.setMeshOverlays(lastKvlRes ? lastKvlRes.meshes : null);
    editor.setStepHighlight(null);
    editor.setFlowSegments(showFlowEnabled ? flow : null);
  }
  editor.render();
}

function renderWaveformChart(transRes, activeIdx) {
  const { timeline, duration } = transRes;
  const W = 600, H = 260;
  const padL = 48, padR = 16, padT = 18, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const colors = ["#22d3ee", "#34d399", "#fbbf24", "#a78bfa", "#fb7185"];
  const series = [];

  transRes.dynamicIds.forEach((id, idx) => {
    const sample = timeline[0].branchResults.find((b) => b.id === id);
    const isCap = sample.type === ELEMENT_TYPES.CAPACITOR;
    series.push({
      label: isCap ? `v_${id}(t) [V]` : `i_${id}(t) [A]`,
      color: colors[idx % colors.length],
      values: timeline.map((snap) => {
        const br = snap.branchResults.find((b) => b.id === id);
        return isCap ? br.voltage : br.current;
      }),
    });
  });

  let minY = 0;
  let maxY = 1;
  for (const s of series) {
    for (const v of s.values) {
      if (v < minY) minY = v;
      if (v > maxY) maxY = v;
    }
  }
  if (Math.abs(maxY - minY) < 1e-6) {
    maxY += 1;
    minY -= 1;
  }
  const margin = (maxY - minY) * 0.1;
  minY -= margin;
  maxY += margin;

  const toX = (t) => padL + (t / duration) * plotW;
  const toY = (v) => padT + plotH - ((v - minY) / (maxY - minY)) * plotH;

  let svgContent = "";
  // Gridlines
  for (let i = 0; i <= 4; i++) {
    const v = minY + ((maxY - minY) * i) / 4;
    const y = toY(v);
    svgContent += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1e293b" stroke-width="1" />`;
    svgContent += `<text x="${padL - 6}" y="${y + 4}" fill="#94a3b8" font-size="10" text-anchor="end">${v.toFixed(1)}</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const t = (duration * i) / 4;
    const x = toX(t);
    svgContent += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="#1e293b" stroke-width="1" />`;
    svgContent += `<text x="${x}" y="${H - 10}" fill="#94a3b8" font-size="10" text-anchor="middle">${t.toFixed(1)}s</text>`;
  }

  // Zero line if inside range
  if (minY < 0 && maxY > 0) {
    const y0 = toY(0);
    svgContent += `<line x1="${padL}" y1="${y0}" x2="${W - padR}" y2="${y0}" stroke="#475569" stroke-width="1.2" stroke-dasharray="4 3" />`;
  }

  // Curves
  for (const s of series) {
    const pts = s.values.map((v, i) => `${toX(timeline[i].t).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
    svgContent += `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" points="${pts}" />`;
  }

  // Active time cursor
  const curT = timeline[activeIdx].t;
  const curX = toX(curT);
  svgContent += `<line x1="${curX}" y1="${padT}" x2="${curX}" y2="${H - padB}" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="4 2" />`;
  series.forEach((s) => {
    const cy = toY(s.values[activeIdx]);
    svgContent += `<circle cx="${curX}" cy="${cy}" r="4.5" fill="${s.color}" stroke="#0f172a" stroke-width="1.5" />`;
  });

  waveformSvg.innerHTML = svgContent;
  waveformLegend.innerHTML = series
    .map((s) => `<div class="val-chip" style="border-color:${s.color}; color:${s.color};">${s.label}: <strong>${s.values[activeIdx].toFixed(3)}</strong></div>`)
    .join("");
}

function updateTransientAtStep(idx) {
  if (!lastTransientRes) return;
  const snap = lastTransientRes.timeline[idx];
  transientTimeLabel.textContent = `${snap.t.toFixed(2)} s`;
  transientTableTime.textContent = `${snap.t.toFixed(2)} s`;

  editor.setBranchOverlays(snap.branchResults);
  editor.render();
  renderWaveformChart(lastTransientRes, idx);

  const rows = snap.branchResults
    .map(
      (b) => `
      <tr>
        <td><strong>${b.id}</strong></td>
        <td>N${b.n1} → N${b.n2}</td>
        <td>${b.voltage.toFixed(4)} V</td>
        <td>${b.current.toFixed(4)} A</td>
        <td>${b.power.toFixed(4)} W</td>
      </tr>
    `
    )
    .join("");

  transientTableEl.innerHTML = `
    <div class="table-scroll">
      <table class="res-table">
        <thead>
          <tr><th>Element</th><th>Nodes</th><th>Voltage (V)</th><th>Current (A)</th><th>Power (W)</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

transientSlider.addEventListener("input", () => {
  stopAutoPlay();
  updateTransientAtStep(Number(transientSlider.value));
});

btnPlayTransient.addEventListener("click", () => {
  if (!lastTransientRes) return;
  if (transientTimer) {
    stopAutoPlay();
    return;
  }
  let idx = Number(transientSlider.value);
  if (idx >= lastTransientRes.timeline.length - 1) idx = 0;

  btnPlayTransient.textContent = "⏸ Pause";
  transientTimer = setInterval(() => {
    idx += 2;
    if (idx >= lastTransientRes.timeline.length) {
      idx = lastTransientRes.timeline.length - 1;
      transientSlider.value = idx;
      updateTransientAtStep(idx);
      stopAutoPlay();
      return;
    }
    transientSlider.value = idx;
    updateTransientAtStep(idx);
  }, 45);
});

function populateTheveninSelectors(netlist) {
  if (!thLoadSelect || !thNodeA || !thNodeB) return;

  const resistors = netlist.branches.filter((b) => b.type === ELEMENT_TYPES.RESISTOR);
  thLoadSelect.innerHTML =
    `<option value="">Custom Nodes (A+, B−)</option>` +
    resistors
      .map(
        (r) =>
          `<option value="${r.id}">Load: ${r.id} (${formatEngineeringValue(r.value, "Ω")}, N${r.n1}↔N${r.n2})</option>`
      )
      .join("");

  const nodeOpts = netlist.nodeIds
    .map((id) => `<option value="${id}">N${id}${id === 0 ? " (GND)" : ""}</option>`)
    .join("");
  thNodeA.innerHTML = nodeOpts;
  thNodeB.innerHTML = nodeOpts;

  // Default to first non-ground node (+) and Ground N0 (−)
  const nonZero = netlist.nodeIds.find((id) => id !== 0);
  thNodeA.value = String(nonZero !== undefined ? nonZero : netlist.nodeIds[0] || 0);
  thNodeB.value = "0";
}

function renderTheveninDiagramSvg(res) {
  const vthStr = `${res.vth.toFixed(3)} V`;
  const rthStr = Number.isFinite(res.rth) ? `${res.rth.toFixed(3)} Ω` : "∞ Ω";
  const inStr = Number.isFinite(res.inorton) ? `${res.inorton.toFixed(3)} A` : "∞ A";

  return `
    <div class="th-equiv-grid">
      <div class="th-card">
        <h4>Thevenin Equivalent (N${res.nodeA}+ / N${res.nodeB}−)</h4>
        <svg viewBox="0 0 300 120" style="width:100%; max-width:320px; height:auto; display:block;">
          <line x1="35" y1="92" x2="255" y2="92" stroke="#64748b" stroke-width="2"/>
          <line x1="35" y1="28" x2="35" y2="43" stroke="#64748b" stroke-width="2"/>
          <line x1="35" y1="77" x2="35" y2="92" stroke="#64748b" stroke-width="2"/>
          <circle cx="35" cy="60" r="17" fill="none" stroke="#38bdf8" stroke-width="2"/>
          <text x="35" y="56" text-anchor="middle" fill="#38bdf8" font-size="11" font-weight="700">+</text>
          <text x="35" y="71" text-anchor="middle" fill="#38bdf8" font-size="11" font-weight="700">−</text>
          <text x="60" y="64" fill="#f1f5f9" font-size="11" font-family="monospace">Vth = ${vthStr}</text>
          <line x1="35" y1="28" x2="115" y2="28" stroke="#64748b" stroke-width="2"/>
          <rect x="115" y="18" width="60" height="20" rx="3" fill="#1e293b" stroke="#fbbf24" stroke-width="2"/>
          <text x="145" y="32" text-anchor="middle" fill="#fbbf24" font-size="10.5" font-family="monospace">${rthStr}</text>
          <line x1="175" y1="28" x2="255" y2="28" stroke="#64748b" stroke-width="2"/>
          <circle cx="255" cy="28" r="4" fill="#34d399"/>
          <circle cx="255" cy="92" r="4" fill="#34d399"/>
          <text x="266" y="32" fill="#34d399" font-size="11" font-weight="700">A (N${res.nodeA})</text>
          <text x="266" y="96" fill="#34d399" font-size="11" font-weight="700">B (N${res.nodeB})</text>
        </svg>
      </div>
      <div class="th-card">
        <h4>Norton Equivalent (N${res.nodeA}+ / N${res.nodeB}−)</h4>
        <svg viewBox="0 0 300 120" style="width:100%; max-width:320px; height:auto; display:block;">
          <line x1="45" y1="28" x2="255" y2="28" stroke="#64748b" stroke-width="2"/>
          <line x1="45" y1="92" x2="255" y2="92" stroke="#64748b" stroke-width="2"/>
          <line x1="45" y1="28" x2="45" y2="43" stroke="#64748b" stroke-width="2"/>
          <line x1="45" y1="77" x2="45" y2="92" stroke="#64748b" stroke-width="2"/>
          <circle cx="45" cy="60" r="17" fill="none" stroke="#a78bfa" stroke-width="2"/>
          <text x="45" y="64" text-anchor="middle" fill="#a78bfa" font-size="13" font-weight="700">↑</text>
          <text x="68" y="64" fill="#f1f5f9" font-size="10.5" font-family="monospace">In = ${inStr}</text>
          <line x1="165" y1="28" x2="165" y2="42" stroke="#64748b" stroke-width="2"/>
          <rect x="152" y="42" width="26" height="36" rx="3" fill="#1e293b" stroke="#fbbf24" stroke-width="2"/>
          <text x="184" y="64" fill="#fbbf24" font-size="10.5" font-family="monospace">Rn = ${rthStr}</text>
          <line x1="165" y1="78" x2="165" y2="92" stroke="#64748b" stroke-width="2"/>
          <circle cx="255" cy="28" r="4" fill="#34d399"/>
          <circle cx="255" cy="92" r="4" fill="#34d399"/>
          <text x="266" y="32" fill="#34d399" font-size="11" font-weight="700">A (N${res.nodeA})</text>
          <text x="266" y="96" fill="#34d399" font-size="11" font-weight="700">B (N${res.nodeB})</text>
        </svg>
      </div>
    </div>
  `;
}

function renderTheveninResults() {
  if (!theveninOutput || !lastNetlist || !lastNetlist.isValid || lastNetlist.isDynamic) return;
  const nodeA = Number(thNodeA.value);
  const nodeB = Number(thNodeB.value);
  const excludeId = thLoadSelect.value || null;

  try {
    const res = solveTheveninNorton(lastNetlist, nodeA, nodeB, excludeId);
    const chips = [
      `<div class="val-chip"><strong>V<sub>th</sub></strong> = ${res.vth.toFixed(4)} V</div>`,
      `<div class="val-chip"><strong>R<sub>th</sub> = R<sub>N</sub></strong> = ${Number.isFinite(res.rth) ? res.rth.toFixed(4) + " Ω" : "∞ Ω"}</div>`,
      `<div class="val-chip"><strong>I<sub>N</sub></strong> = ${Number.isFinite(res.inorton) ? res.inorton.toFixed(4) + " A" : "∞ A"}</div>`,
      res.pMax !== null
        ? `<div class="val-chip"><strong>P<sub>max</sub></strong> = ${res.pMax.toFixed(4)} W</div>`
        : "",
    ].join("");

    const stepCards = res.steps
      .map(
        (s) => `
      <div class="step-card">
        <h3>${s.title}</h3>
        <p>${s.description}</p>
        <div class="formula-box">${s.formula}</div>
      </div>
    `
      )
      .join("");

    theveninOutput.innerHTML = `
      <div class="val-grid" style="margin-bottom:12px;">${chips}</div>
      ${renderTheveninDiagramSvg(res)}
      <div class="th-steps-grid">${stepCards}</div>
    `;
  } catch (err) {
    theveninOutput.innerHTML = `<div class="val-msg">Thevenin/Norton Error: ${err.message}</div>`;
  }
}

function renderSuperpositionResults(netlist) {
  if (!superpositionOutput) return;
  try {
    const res = solveSuperposition(netlist);
    if (res.cases.length === 0) {
      superpositionOutput.innerHTML = `<div class="sup-note">${res.note}</div>`;
      return;
    }

    const caseHeaders = res.cases
      .map((c) => `<th>${c.sourceId} (${c.sourceValue}${c.unit})</th>`)
      .join("");

    const rows = res.totals.branchResults
      .map((totBr) => {
        const contribCells = res.cases
          .map((c) => {
            const br = c.branchResults.find((b) => b.id === totBr.id);
            return `<td>${br ? br.current.toFixed(4) : "0.0000"} A</td>`;
          })
          .join("");
        const sumAcc = res.summedBranchMap.get(totBr.id);
        const match = sumAcc && Math.abs(sumAcc.current - totBr.current) < 1e-5;
        return `
          <tr>
            <td><strong>${totBr.id}</strong></td>
            <td>N${totBr.n1} → N${totBr.n2}</td>
            ${contribCells}
            <td><strong>${sumAcc ? sumAcc.current.toFixed(4) : "0.0000"} A</strong></td>
            <td>${totBr.current.toFixed(4)} A</td>
            <td class="${match ? "match-ok" : "val-msg"}">${match ? "Match ✓" : "Diff"}</td>
          </tr>
        `;
      })
      .join("");

    const nodeSummary = res.cases
      .map((c) => {
        const nv = Array.from(c.nodeVoltages.entries())
          .filter(([id]) => id !== 0)
          .map(([id, v]) => `V<sub>N${id}</sub>=${v.toFixed(3)}V`)
          .join(", ");
        return `<div class="val-chip"><strong>${c.sourceId} only:</strong> ${nv || "0 V"}</div>`;
      })
      .join("");

    superpositionOutput.innerHTML = `
      <div class="sup-note">
        <strong>💡 Key Rule:</strong> ${res.note} Superposition applies strictly to <strong>linear quantities (voltages &amp; currents)</strong>, NOT to power (P = I²R is non-linear).
      </div>
      <div class="val-grid" style="margin-bottom:12px;">${nodeSummary}</div>
      <div class="table-scroll">
        <table class="res-table">
          <thead>
            <tr>
              <th>Element</th>
              <th>Nodes</th>
              ${caseHeaders}
              <th>Σ Contributions</th>
              <th>Actual (KCL)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  } catch (err) {
    superpositionOutput.innerHTML = `<div class="val-msg">Superposition Error: ${err.message}</div>`;
  }
}

if (thLoadSelect) {
  thLoadSelect.addEventListener("change", () => {
    if (thLoadSelect.value && lastNetlist) {
      const br = lastNetlist.branches.find((b) => b.id === thLoadSelect.value);
      if (br) {
        thNodeA.value = String(br.n1);
        thNodeB.value = String(br.n2);
      }
    }
    renderTheveninResults();
  });
}

if (thNodeA) {
  thNodeA.addEventListener("change", () => {
    if (thLoadSelect) thLoadSelect.value = "";
    renderTheveninResults();
  });
}

if (thNodeB) {
  thNodeB.addEventListener("change", () => {
    if (thLoadSelect) thLoadSelect.value = "";
    renderTheveninResults();
  });
}

if (btnComputeThevenin) {
  btnComputeThevenin.addEventListener("click", renderTheveninResults);
}

btnSolve.addEventListener("click", () => {
  if (!lastNetlist || !lastNetlist.isValid) return;

  stopAutoPlay();
  resultsSection.style.display = "block";
  lastKclRes = null;
  lastKvlRes = null;
  lastTransientRes = null;
  kclStepIdx = 0;
  kvlStepIdx = 0;
  transStepIdx = 0;

  if (lastNetlist.isDynamic) {
    dcResultsShell.style.display = "none";
    transientResultsShell.style.display = "block";
    try {
      const dur = Math.max(0.5, Number(transientDurationInput.value) || 6);
      lastTransientRes = solveTransient(model, lastNetlist, dur, 120);
      document.getElementById("transient-order-badge").textContent = lastTransientRes.orderLabel;
      transientSlider.max = lastTransientRes.timeline.length - 1;
      transientSlider.value = lastTransientRes.timeline.length - 1;
      renderWalkthrough(transientWalkthroughEl, lastTransientRes.steps, () => transStepIdx, (v) => { transStepIdx = v; });
      updateTransientAtStep(lastTransientRes.timeline.length - 1);
      applyActiveStepHighlight();
    } catch (err) {
      transientTableEl.innerHTML = `<div class="val-msg">Transient Error: ${err.message}</div>`;
    }
    resultsSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }

  dcResultsShell.style.display = "block";
  transientResultsShell.style.display = "none";

  try {
    lastKclRes = solveKCL(lastNetlist);
    editor.setBranchOverlays(lastKclRes.branchResults);

    const nodeChips = Array.from(lastKclRes.nodeVoltages.entries())
      .map(([id, v]) => `<div class="val-chip"><strong>V<sub>N${id}</sub></strong> = ${v.toFixed(4)} V</div>`)
      .join("");
    const eqs = lastKclRes.equations.map((e) => `<div>${e}</div>`).join("");
    kclOutput.innerHTML = `
      <div class="val-grid">${nodeChips}</div>
      <div class="eq-list">${eqs}</div>
      ${formatMatrixBlock(lastKclRes.matrix)}
    `;
    renderWalkthrough(kclWalkthroughEl, lastKclRes.steps, () => kclStepIdx, (v) => { kclStepIdx = v; });
    populateTheveninSelectors(lastNetlist);
    renderTheveninResults();
    renderSuperpositionResults(lastNetlist);
  } catch (err) {
    editor.setBranchOverlays(null);
    kclOutput.innerHTML = `<div class="val-msg">KCL Error: ${err.message}</div>`;
    kclWalkthroughEl.innerHTML = `<div class="val-msg">KCL Error: ${err.message}</div>`;
  }

  try {
    lastKvlRes = solveKVL(model, lastNetlist);
    const meshChips = lastKvlRes.meshes
      .map((m) => `<div class="val-chip"><strong>I<sub>${m.id}</sub></strong> = ${m.current.toFixed(4)} A (CW)</div>`)
      .join("");
    const eqs = lastKvlRes.equations.map((e) => `<div>${e}</div>`).join("");
    kvlOutput.innerHTML = `
      <div class="val-grid">${meshChips}</div>
      <div class="eq-list">${eqs}</div>
      ${formatMatrixBlock(lastKvlRes.matrix)}
    `;
    renderWalkthrough(kvlWalkthroughEl, lastKvlRes.steps, () => kvlStepIdx, (v) => { kvlStepIdx = v; });
  } catch (err) {
    kvlOutput.innerHTML = `<div class="val-msg">KVL Error: ${err.message}</div>`;
    kvlWalkthroughEl.innerHTML = `<div class="val-msg">KVL Error: ${err.message}</div>`;
  }

  if (lastKclRes && lastKvlRes) {
    const kvlMap = new Map(lastKvlRes.branchResults.map((b) => [b.id, b]));
    const rows = lastKclRes.branchResults
      .map((b) => {
        const kb = kvlMap.get(b.id);
        const match = kb && Math.abs(b.current - kb.current) < 1e-5;
        return `
          <tr>
            <td><strong>${b.id}</strong></td>
            <td>N${b.n1} → N${b.n2}</td>
            <td>${b.voltage.toFixed(4)} V</td>
            <td>${b.current.toFixed(4)} A</td>
            <td>${kb ? kb.current.toFixed(4) + " A" : "—"}</td>
            <td>${b.power.toFixed(4)} W</td>
            <td class="${match ? "match-ok" : "val-msg"}">${match ? "Match ✓" : "Diff"}</td>
          </tr>
        `;
      })
      .join("");

    comparisonOutput.innerHTML = `
      <div class="table-scroll">
        <table class="res-table">
          <thead>
            <tr>
              <th>Element</th>
              <th>Nodes (p1 → p2)</th>
              <th>Voltage (V)</th>
              <th>I (KCL)</th>
              <th>I (KVL)</th>
              <th>Power (P = V·I)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  } else {
    comparisonOutput.innerHTML = `<span style="color: var(--muted);">Both KCL and KVL must succeed to show comparison.</span>`;
  }

  applyActiveStepHighlight();
  resultsSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
});
