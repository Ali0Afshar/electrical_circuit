import { ELEMENT_TYPES } from "./models.js";
import { solveLinearSystem } from "./linalg.js";

/**
 * Phase 3: KCL Solver using Modified Nodal Analysis (MNA)
 * Solves G*V + B*I_v = I_s for all non-ground node voltages and voltage source currents.
 */
export function solveKCL(netlist) {
  if (!netlist.isValid) {
    throw new Error("Cannot solve an invalid circuit.");
  }

  const nonGroundNodes = netlist.nodeIds.filter((id) => id !== 0);
  const vSources = netlist.branches.filter((b) => b.type === ELEMENT_TYPES.VOLTAGE_SOURCE);

  const N = nonGroundNodes.length;
  const M = vSources.length;
  const size = N + M;

  const nodeIdx = new Map();
  nonGroundNodes.forEach((id, i) => nodeIdx.set(id, i));

  const A = Array.from({ length: size }, () => new Array(size).fill(0));
  const b = new Array(size).fill(0);

  // Build readable equation terms per node
  const nodeTerms = Array.from({ length: N }, () => []);

  for (const br of netlist.branches) {
    const i1 = br.n1 !== 0 ? nodeIdx.get(br.n1) : -1;
    const i2 = br.n2 !== 0 ? nodeIdx.get(br.n2) : -1;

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
      // Current leaves n1, enters n2
      if (i1 !== -1) {
        b[i1] -= br.value;
        nodeTerms[i1].push(`+${br.value}`);
      }
      if (i2 !== -1) {
        b[i2] += br.value;
        nodeTerms[i2].push(`-${br.value}`);
      }
    }
  }

  const vSourceEquations = [];
  vSources.forEach((vs, k) => {
    const row = N + k;
    const i1 = vs.n1 !== 0 ? nodeIdx.get(vs.n1) : -1;
    const i2 = vs.n2 !== 0 ? nodeIdx.get(vs.n2) : -1;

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
    b[row] = vs.value;

    const lhs1 = vs.n1 === 0 ? "0" : `V${vs.n1}`;
    const lhs2 = vs.n2 === 0 ? "0" : `V${vs.n2}`;
    vSourceEquations.push(`${vs.id}: ${lhs1} - ${lhs2} = ${vs.value} V`);
  });

  const x = solveLinearSystem(A, b);

  const nodeVoltages = new Map([[0, 0]]);
  nonGroundNodes.forEach((id, i) => {
    nodeVoltages.set(id, x[i]);
  });

  const vSourceCurrents = new Map();
  vSources.forEach((vs, k) => {
    // MNA variable I_v enters n1 (+) and leaves n2 (-), so delivered current (+ -> external) is -x[N+k]
    vSourceCurrents.set(vs.id, x[N + k]);
  });

  const branchResults = netlist.branches.map((br) => {
    const v1 = nodeVoltages.get(br.n1);
    const v2 = nodeVoltages.get(br.n2);
    const voltage = v1 - v2; // V(n1) - V(n2)
    let current = 0;

    if (br.type === ELEMENT_TYPES.RESISTOR) {
      current = voltage / br.value; // n1 -> n2
    } else if (br.type === ELEMENT_TYPES.CURRENT_SOURCE) {
      current = br.value; // n1 -> n2
    } else if (br.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
      current = vSourceCurrents.get(br.id); // entering n1 (+)
    }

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

  return {
    method: "KCL (MNA)",
    nodeVoltages,
    branchResults,
    equations,
    matrix: { A, b, x, labels },
  };
}
