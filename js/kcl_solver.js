import { ELEMENT_TYPES } from "./models.js";
import { solveLinearSystem } from "./linalg.js";

/**
 * Phase 3 + Bonus: KCL Solver using Modified Nodal Analysis (MNA)
 * Supports independent sources and all 4 dependent sources (VCVS, VCCS, CCVS, CCCS).
 */
export function solveKCL(netlist) {
  if (!netlist.isValid) {
    throw new Error("Cannot solve an invalid circuit.");
  }

  const branchMap = new Map(netlist.branches.map((b) => [b.id, b]));
  const nonGroundNodes = netlist.nodeIds.filter((id) => id !== 0);
  const vLikeTypes = new Set([
    ELEMENT_TYPES.VOLTAGE_SOURCE,
    ELEMENT_TYPES.VCVS,
    ELEMENT_TYPES.CCVS,
  ]);
  const vSources = netlist.branches.filter((b) => vLikeTypes.has(b.type));

  const N = nonGroundNodes.length;
  const M = vSources.length;
  const size = N + M;

  const nodeIdx = new Map();
  nonGroundNodes.forEach((id, i) => nodeIdx.set(id, i));

  const vRowMap = new Map();
  vSources.forEach((vs, k) => vRowMap.set(vs.id, N + k));

  const A = Array.from({ length: size }, () => new Array(size).fill(0));
  const b = new Array(size).fill(0);
  const nodeTerms = Array.from({ length: N }, () => []);

  const idxOf = (nodeId) => (nodeId !== 0 ? nodeIdx.get(nodeId) : -1);

  for (const br of netlist.branches) {
    const i1 = idxOf(br.n1);
    const i2 = idxOf(br.n2);

    if (br.type === ELEMENT_TYPES.RESISTOR) {
      const g = 1 / br.value;
      if (i1 !== -1) A[i1][i1] += g;
      if (i2 !== -1) A[i2][i2] += g;
      if (i1 !== -1 && i2 !== -1) {
        A[i1][i2] -= g;
        A[i2][i1] -= g;
      }

      if (i1 !== -1) {
        const vOther = br.n2 === 0 ? "0" : `V${br.n2}`;
        nodeTerms[i1].push(`(V${br.n1} - ${vOther})/${br.value}`);
      }
      if (i2 !== -1) {
        const vOther = br.n1 === 0 ? "0" : `V${br.n1}`;
        nodeTerms[i2].push(`(V${br.n2} - ${vOther})/${br.value}`);
      }
    } else if (br.type === ELEMENT_TYPES.CURRENT_SOURCE) {
      if (i1 !== -1) {
        b[i1] -= br.value;
        nodeTerms[i1].push(`+${br.value}`);
      }
      if (i2 !== -1) {
        b[i2] += br.value;
        nodeTerms[i2].push(`-${br.value}`);
      }
    } else if (br.type === ELEMENT_TYPES.VCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      const ci1 = idxOf(ctrl.n1);
      const ci2 = idxOf(ctrl.n2);
      const k = br.value;

      if (i1 !== -1) {
        if (ci1 !== -1) A[i1][ci1] += k;
        if (ci2 !== -1) A[i1][ci2] -= k;
        nodeTerms[i1].push(`+${k}·V(${ctrl.id})`);
      }
      if (i2 !== -1) {
        if (ci1 !== -1) A[i2][ci1] -= k;
        if (ci2 !== -1) A[i2][ci2] += k;
        nodeTerms[i2].push(`-${k}·V(${ctrl.id})`);
      }
    } else if (br.type === ELEMENT_TYPES.CCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      const k = br.value;

      if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
        const gEff = k / ctrl.value;
        const ci1 = idxOf(ctrl.n1);
        const ci2 = idxOf(ctrl.n2);
        if (i1 !== -1) {
          if (ci1 !== -1) A[i1][ci1] += gEff;
          if (ci2 !== -1) A[i1][ci2] -= gEff;
        }
        if (i2 !== -1) {
          if (ci1 !== -1) A[i2][ci1] -= gEff;
          if (ci2 !== -1) A[i2][ci2] += gEff;
        }
      } else if (ctrl.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        if (i1 !== -1) b[i1] -= k * ctrl.value;
        if (i2 !== -1) b[i2] += k * ctrl.value;
      } else if (vRowMap.has(ctrl.id)) {
        const cRow = vRowMap.get(ctrl.id);
        if (i1 !== -1) A[i1][cRow] += k;
        if (i2 !== -1) A[i2][cRow] -= k;
      } else {
        throw new Error(`CCCS ${br.id} cannot be controlled by ${ctrl.id} in KCL.`);
      }

      if (i1 !== -1) nodeTerms[i1].push(`+${k}·I(${ctrl.id})`);
      if (i2 !== -1) nodeTerms[i2].push(`-${k}·I(${ctrl.id})`);
    }
  }

  const vSourceEquations = [];
  vSources.forEach((vs, kIdx) => {
    const row = N + kIdx;
    const i1 = idxOf(vs.n1);
    const i2 = idxOf(vs.n2);

    if (i1 !== -1) {
      A[i1][row] += 1;
      A[row][i1] += 1;
      nodeTerms[i1].push(`+I_${vs.id}`);
    }
    if (i2 !== -1) {
      A[i2][row] -= 1;
      A[row][i2] -= 1;
      nodeTerms[i2].push(`-I_${vs.id}`);
    }

    const lhs1 = vs.n1 === 0 ? "0" : `V${vs.n1}`;
    const lhs2 = vs.n2 === 0 ? "0" : `V${vs.n2}`;

    if (vs.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
      b[row] = vs.value;
      vSourceEquations.push(`${vs.id}: ${lhs1} - ${lhs2} = ${vs.value} V`);
    } else if (vs.type === ELEMENT_TYPES.VCVS) {
      const ctrl = branchMap.get(vs.ctrlId);
      const ci1 = idxOf(ctrl.n1);
      const ci2 = idxOf(ctrl.n2);
      if (ci1 !== -1) A[row][ci1] -= vs.value;
      if (ci2 !== -1) A[row][ci2] += vs.value;
      b[row] = 0;
      vSourceEquations.push(`${vs.id}: ${lhs1} - ${lhs2} = ${vs.value}·V(${ctrl.id})`);
    } else if (vs.type === ELEMENT_TYPES.CCVS) {
      const ctrl = branchMap.get(vs.ctrlId);
      if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
        const ci1 = idxOf(ctrl.n1);
        const ci2 = idxOf(ctrl.n2);
        if (ci1 !== -1) A[row][ci1] -= vs.value / ctrl.value;
        if (ci2 !== -1) A[row][ci2] += vs.value / ctrl.value;
      } else if (ctrl.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        b[row] += vs.value * ctrl.value;
      } else if (vRowMap.has(ctrl.id)) {
        A[row][vRowMap.get(ctrl.id)] -= vs.value;
      } else {
        throw new Error(`CCVS ${vs.id} cannot be controlled by ${ctrl.id} in KCL.`);
      }
      vSourceEquations.push(`${vs.id}: ${lhs1} - ${lhs2} = ${vs.value}·I(${ctrl.id})`);
    }
  });

  const x = solveLinearSystem(A, b);

  const nodeVoltages = new Map([[0, 0]]);
  nonGroundNodes.forEach((id, i) => {
    nodeVoltages.set(id, x[i]);
  });

  const vSourceCurrents = new Map();
  vSources.forEach((vs, kIdx) => {
    vSourceCurrents.set(vs.id, x[N + kIdx]);
  });

  const getBranchCurrent = (br) => {
    if (br.type === ELEMENT_TYPES.RESISTOR) {
      return (nodeVoltages.get(br.n1) - nodeVoltages.get(br.n2)) / br.value;
    }
    if (br.type === ELEMENT_TYPES.CURRENT_SOURCE) {
      return br.value;
    }
    if (vLikeTypes.has(br.type)) {
      return vSourceCurrents.get(br.id);
    }
    if (br.type === ELEMENT_TYPES.VCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      return br.value * (nodeVoltages.get(ctrl.n1) - nodeVoltages.get(ctrl.n2));
    }
    if (br.type === ELEMENT_TYPES.CCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      return br.value * getBranchCurrent(ctrl);
    }
    return 0;
  };

  const branchResults = netlist.branches.map((br) => {
    const v1 = nodeVoltages.get(br.n1);
    const v2 = nodeVoltages.get(br.n2);
    const voltage = v1 - v2;
    const current = getBranchCurrent(br);

    return {
      id: br.id,
      type: br.type,
      value: br.value,
      n1: br.n1,
      n2: br.n2,
      voltage,
      current,
      power: voltage * current,
    };
  });

  const equations = [];
  nonGroundNodes.forEach((id, i) => {
    equations.push(`KCL @ N${id}: ${nodeTerms[i].join(" + ").replace(/\+ -/g, "- ")} = 0`);
  });
  equations.push(...vSourceEquations);

  const labels = [
    ...nonGroundNodes.map((id) => `V${id}`),
    ...vSources.map((vs) => `I_${vs.id}`),
  ];

  // Build educational step-by-step walkthrough
  const steps = [];
  steps.push({
    title: "Step 1: Choose Reference Node (Ground)",
    description: "Assign Ground (N0) as 0 V. Voltage is always a potential difference, so every other node voltage is measured relative to N0.",
    tip: "Picking a reference node reduces N nodes to N−1 unknown voltages.",
    formula: `V_N0 = 0 V  |  Unknown nodes: ${nonGroundNodes.map((id) => `V_N${id}`).join(", ")}`,
    highlightNodes: [0],
    highlightBranches: [],
  });

  nonGroundNodes.forEach((id, i) => {
    const connectedIds = netlist.branches
      .filter((br) => br.n1 === id || br.n2 === id)
      .map((br) => br.id);
    const eqText = nodeTerms[i].join(" + ").replace(/\+ -/g, "- ");
    steps.push({
      title: `KCL at Node N${id}`,
      description: `Write KCL by assuming all resistor currents leave Node N${id}: I = (V_N${id} − V_neighbor) / R.`,
      tip: "Rule: Σ(currents leaving node) = 0. Current sources entering N" + id + " appear with a minus sign on the LHS.",
      formula: `${eqText} = 0`,
      highlightNodes: [id],
      highlightBranches: connectedIds,
    });
  });

  vSources.forEach((vs, kIdx) => {
    steps.push({
      title: `Voltage Constraint for ${vs.id}`,
      description: `An ideal voltage source fixes V(N${vs.n1}) − V(N${vs.n2}) directly, so we cannot use Ohm's law across it.`,
      tip: "In Modified Nodal Analysis (MNA), we add the source's current I_" + vs.id + " as an extra unknown and add this voltage equation.",
      formula: vSourceEquations[kIdx],
      highlightNodes: [vs.n1, vs.n2],
      highlightBranches: [vs.id],
    });
  });

  const solvedSummary = nonGroundNodes
    .map((id) => `V_N${id} = ${nodeVoltages.get(id).toFixed(3)} V`)
    .join("   |   ");
  steps.push({
    title: "Final Step: Solve System G·V = I",
    description: "Solve the linear system to find all node voltages. Each resistor current then follows from Ohm's Law: I = (V_a − V_b) / R.",
    tip: "Check the Comparison tab to verify that KCL and KVL give the exact same branch currents!",
    formula: solvedSummary,
    highlightNodes: nonGroundNodes,
    highlightBranches: [],
    showFlow: true,
  });

  return {
    method: "KCL (MNA)",
    nodeVoltages,
    branchResults,
    equations,
    steps,
    matrix: { A, b, x, labels },
  };
}
