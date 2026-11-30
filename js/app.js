import { CircuitModel, ELEMENT_TYPES, ELEMENT_META, DEPENDENT_TYPES } from "./models.js";
import { CircuitEditor } from "./editor.js";
import { extractNetlist } from "./netlist.js";
import { solveKCL } from "./kcl_solver.js";
import { solveKVL } from "./kvl_solver.js";

const model = new CircuitModel(12, 8);
const svgEl = document.getElementById("circuit-svg");

const toolBtns = document.querySelectorAll(".tool-btn[data-tool]");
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

let lastNetlist = null;

const editor = new CircuitEditor(svgEl, model, updateUI);

// Load initial 2-mesh preset so user sees a working example immediately
model.loadTwoMeshPreset();
editor.render();
updateUI();

toolBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const tool = btn.dataset.tool;
    toolBtns.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    editor.setTool(tool);
  });
});

document.getElementById("btn-preset-2m").addEventListener("click", () => {
  editor.saveHistory();
  model.loadTwoMeshPreset();
  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
});

document.getElementById("btn-preset-3m").addEventListener("click", () => {
  editor.saveHistory();
  model.loadThreeMeshSupermeshPreset();
  editor.selectedId = null;
  editor.pendingStart = null;
  editor.render();
  updateUI();
});

document.getElementById("btn-preset-dep").addEventListener("click", () => {
  editor.saveHistory();
  model.loadDependentSourcePreset();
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

function updateUI() {
  const toolLabels = {
    select: "Select mode: click any component to edit its value or polarity.",
    resistor: "Resistor mode: click two grid points (horizontal or vertical).",
    voltage_source: "Voltage Source mode: first click is (+), second click is (−).",
    current_source: "Current Source mode: current flows from first click to second click.",
    vcvs: "VCVS mode: first click is (+), second click is (−). Select controlling element in Inspector.",
    vccs: "VCCS mode: current flows from first click to second click. Select controlling element in Inspector.",
    ccvs: "CCVS mode: first click is (+), second click is (−). Select controlling element in Inspector.",
    cccs: "CCCS mode: current flows from first click to second click. Select controlling element in Inspector.",
    wire: "Wire mode: connect two grid points.",
    ground: "Ground mode: click any grid point to place GND.",
    delete: "Delete mode: click any component to remove it.",
  };
  statusText.textContent = toolLabels[editor.activeTool] || "";
  countText.textContent = `Components: ${model.components.length}`;

  document.getElementById("btn-undo").disabled = editor.history.length === 0;

  const selected = editor.selectedId ? model.getById(editor.selectedId) : null;
  if (!selected) {
    propBox.innerHTML = `<span style="color: var(--muted);">No component selected. Switch to "Select / Edit" and click an element.</span>`;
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
        ${canFlip ? `<button class="btn" id="btn-flip" style="flex:1; justify-content:center;">Flip Polarity</button>` : ""}
        <button class="btn danger" id="btn-del-sel" style="flex:1; justify-content:center;">Delete</button>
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
        toolBtns.forEach((b) => b.classList.remove("active"));
        document.querySelector('.tool-btn[data-tool="select"]').classList.add("active");
        editor.activeTool = "select";
        editor.selectComponent(comp.id);
      });
      compListEl.appendChild(li);
    });
  }

  // Phase 2: Netlist extraction & validation
  const netlist = extractNetlist(model);
  lastNetlist = netlist;
  btnSolve.disabled = !netlist.isValid;
  editor.setNodeLabels(netlist.nodeRepresentatives);
  editor.setMeshOverlays(null);
  editor.setBranchOverlays(null);
  resultsSection.style.display = "none";
  editor.render();

  let valHtml = netlist.isValid
    ? `<span class="status-badge valid">Valid Circuit ✓ (${netlist.nodeIds.length} nodes, ${netlist.branches.length} branches)</span>`
    : `<span class="status-badge invalid">Invalid Circuit ✕</span>`;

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

btnSolve.addEventListener("click", () => {
  if (!lastNetlist || !lastNetlist.isValid) return;

  resultsSection.style.display = "block";
  let kclRes = null;
  let kvlRes = null;

  try {
    kclRes = solveKCL(lastNetlist);
    editor.setBranchOverlays(kclRes.branchResults);
    const nodeChips = Array.from(kclRes.nodeVoltages.entries())
      .map(([id, v]) => `<div class="val-chip"><strong>V<sub>N${id}</sub></strong> = ${v.toFixed(4)} V</div>`)
      .join("");
    const eqs = kclRes.equations.map((e) => `<div>${e}</div>`).join("");
    kclOutput.innerHTML = `
      <div><strong>Node Voltages:</strong></div>
      <div class="val-grid">${nodeChips}</div>
      <div><strong>KCL / MNA Equations:</strong></div>
      <div class="eq-list">${eqs}</div>
      ${formatMatrixBlock(kclRes.matrix)}
    `;
  } catch (err) {
    editor.setBranchOverlays(null);
    kclOutput.innerHTML = `<div class="val-msg">KCL Error: ${err.message}</div>`;
  }

  try {
    kvlRes = solveKVL(model, lastNetlist);
    editor.setMeshOverlays(kvlRes.meshes);
    editor.render();

    const meshChips = kvlRes.meshes
      .map((m) => `<div class="val-chip"><strong>I<sub>${m.id}</sub></strong> = ${m.current.toFixed(4)} A (CW)</div>`)
      .join("");
    const eqs = kvlRes.equations.map((e) => `<div>${e}</div>`).join("");
    kvlOutput.innerHTML = `
      <div><strong>Mesh Currents:</strong></div>
      <div class="val-grid">${meshChips}</div>
      <div><strong>KVL Equations:</strong></div>
      <div class="eq-list">${eqs}</div>
      ${formatMatrixBlock(kvlRes.matrix)}
    `;
  } catch (err) {
    editor.setMeshOverlays(null);
    editor.render();
    kvlOutput.innerHTML = `<div class="val-msg">KVL Error: ${err.message}</div>`;
  }

  if (kclRes && kvlRes) {
    const kvlMap = new Map(kvlRes.branchResults.map((b) => [b.id, b]));
    const rows = kclRes.branchResults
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
    `;
  } else {
    comparisonOutput.innerHTML = `<span style="color: var(--muted);">Both KCL and KVL must succeed to show comparison.</span>`;
  }

  resultsSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
});
