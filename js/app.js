import { CircuitModel, ELEMENT_TYPES, ELEMENT_META, DEPENDENT_TYPES } from "./models.js";
import { CircuitEditor } from "./editor.js";
import { extractNetlist } from "./netlist.js";
import { solveKCL } from "./kcl_solver.js";
import { solveKVL } from "./kvl_solver.js";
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

let lastNetlist = null;
let lastKclRes = null;
let lastKvlRes = null;
let activeTab = "kcl";
let kclStepIdx = 0;
let kvlStepIdx = 0;
let playTimer = null;
let showFlowEnabled = true;

const btnToggleFlow = document.getElementById("btn-toggle-flow");

const editor = new CircuitEditor(svgEl, model, updateUI);
const tour = new GuidedTour();

// Load initial 2-mesh preset
model.loadTwoMeshPreset();
editor.render();
updateUI();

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

  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
});

document.getElementById("btn-undo").addEventListener("click", () => {
  editor.undo();
});

document.getElementById("btn-clear").addEventListener("click", () => {
  if (model.components.length === 0) return;
  editor.saveHistory();
  model.clear();
  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
});

// Keyboard shortcuts for fast editing
window.addEventListener("keydown", (e) => {
  if (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT") {
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    editor.undo();
    return;
  }
  const keyMap = {
    s: "select",
    r: "resistor",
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

  const selected = editor.selectedId ? model.getById(editor.selectedId) : null;
  if (!selected) {
    propBox.innerHTML = `<span style="color: var(--muted);">Click an element in <strong>Select</strong> mode (or double-click it) to edit values.</span>`;
  } else {
    const meta = ELEMENT_META[selected.type];
    const hasValue = selected.type !== ELEMENT_TYPES.WIRE && selected.type !== ELEMENT_TYPES.GROUND;
    const isDep = DEPENDENT_TYPES.has(selected.type);
    const canFlip =
      selected.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
      selected.type === ELEMENT_TYPES.CURRENT_SOURCE ||
      isDep;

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
          <input id="prop-val" type="number" step="any" value="${selected.value}" />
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
        <button class="btn danger" id="btn-del-sel" style="flex:1; justify-content:center;">🗑 Delete</button>
      </div>
    `;

    if (hasValue) {
      const valInput = document.getElementById("prop-val");
      valInput.addEventListener("change", () => {
        editor.saveHistory();
        model.updateValue(selected.id, valInput.value);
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

  let valHtml = netlist.isValid
    ? `<span class="status-badge valid">Ready to Solve ✓ (${netlist.nodeIds.length} nodes, ${netlist.branches.length} branches)</span>`
    : `<span class="status-badge invalid">Fix Issues Before Solving</span>`;

  for (const err of netlist.errors) {
    valHtml += `<div class="val-msg">• ${err}</div>`;
  }
  for (const warn of netlist.warnings) {
    valHtml += `<div class="val-warn">⚠ ${warn}</div>`;
  }
  validationBox.innerHTML = valHtml;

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
}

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

  if (activeTab === "kcl" && lastKclRes && lastKclRes.steps) {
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

btnSolve.addEventListener("click", () => {
  if (!lastNetlist || !lastNetlist.isValid) return;

  stopAutoPlay();
  resultsSection.style.display = "block";
  lastKclRes = null;
  lastKvlRes = null;
  kclStepIdx = 0;
  kvlStepIdx = 0;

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
