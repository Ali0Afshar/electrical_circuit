import { ELEMENT_TYPES } from "./models.js";
import { solveKCL } from "./kcl_solver.js";

const INDEPENDENT_SOURCE_TYPES = new Set([
  ELEMENT_TYPES.VOLTAGE_SOURCE,
  ELEMENT_TYPES.CURRENT_SOURCE,
]);

/**
 * Creates a shallow-cloned netlist with transformed branches.
 * Keeps nodeIds and pointToNodeId intact so node numbering matches the main circuit.
 */
function cloneNetlistWithBranches(netlist, branches) {
  return {
    ...netlist,
    branches: branches.map((b) => ({ ...b })),
  };
}

/**
 * Computes Thevenin and Norton equivalents between nodeA (+) and nodeB (-).
 * Optionally removes `excludeBranchId` (e.g., a load resistor) before computing.
 * Supports dependent sources via the 1 A test current source method.
 */
export function solveTheveninNorton(netlist, nodeA, nodeB, excludeBranchId = null) {
  if (!netlist.isValid) {
    throw new Error("Cannot compute Thevenin/Norton for an invalid circuit.");
  }
  if (nodeA === nodeB) {
    throw new Error("Port nodes A and B must be different.");
  }

  let baseBranches = netlist.branches;
  let excludedBranch = null;
  if (excludeBranchId) {
    excludedBranch = baseBranches.find((b) => b.id === excludeBranchId) || null;
    baseBranches = baseBranches.filter((b) => b.id !== excludeBranchId);
  }

  // Filter nodeIds to those still present in baseBranches (plus ground 0)
  const activeNodeSet = new Set([0]);
  for (const br of baseBranches) {
    activeNodeSet.add(br.n1);
    activeNodeSet.add(br.n2);
  }
  if (!activeNodeSet.has(nodeA) || !activeNodeSet.has(nodeB)) {
    throw new Error("Selected port nodes become disconnected when the load is removed.");
  }

  const subNetlist = {
    ...netlist,
    nodeIds: netlist.nodeIds.filter((id) => activeNodeSet.has(id)),
    branches: baseBranches.map((b) => ({ ...b })),
  };

  // Step 1: Open-circuit voltage Vth = V(A) - V(B)
  let vth = 0;
  let ocSolved = false;
  try {
    const ocRes = solveKCL(subNetlist);
    vth = (ocRes.nodeVoltages.get(nodeA) || 0) - (ocRes.nodeVoltages.get(nodeB) || 0);
    ocSolved = true;
  } catch (err) {
    throw new Error(`Open-circuit (Vth) solve failed: ${err.message}`);
  }

  // Step 2: Zero all independent sources, keep dependent sources active
  const zeroedBranches = subNetlist.branches.map((br) => {
    if (INDEPENDENT_SOURCE_TYPES.has(br.type)) {
      return { ...br, value: 0 };
    }
    return { ...br };
  });

  // Inject 1 A into nodeA and extract 1 A from nodeB (in MNA, current source n1->n2 leaves n1, enters n2)
  const testCurrentBranch = {
    id: "__I_TEST__",
    type: ELEMENT_TYPES.CURRENT_SOURCE,
    value: 1,
    n1: nodeB,
    n2: nodeA,
  };
  const rthNetlist = cloneNetlistWithBranches(subNetlist, [...zeroedBranches, testCurrentBranch]);

  let rth = null;
  let rthNote = "";
  try {
    const rthRes = solveKCL(rthNetlist);
    rth = (rthRes.nodeVoltages.get(nodeA) || 0) - (rthRes.nodeVoltages.get(nodeB) || 0);
    if (Math.abs(rth) < 1e-9) rth = 0;
  } catch {
    // Singular when A-B is open-circuited from the rest of the network (Rth = Infinity)
    rth = Infinity;
    rthNote = "Port is open-circuited (no resistive/dependent path between A and B).";
  }

  // Step 3: Short-circuit current In (A -> B)
  let inorton = null;
  if (rth !== null && Number.isFinite(rth) && Math.abs(rth) > 1e-9) {
    inorton = vth / rth;
  } else {
    // Direct 0V short-circuit test
    const shortBranch = {
      id: "__V_SHORT__",
      type: ELEMENT_TYPES.VOLTAGE_SOURCE,
      value: 0,
      n1: nodeA,
      n2: nodeB,
    };
    const scNetlist = cloneNetlistWithBranches(subNetlist, [...subNetlist.branches, shortBranch]);
    try {
      const scRes = solveKCL(scNetlist);
      const scRow = scRes.branchResults.find((b) => b.id === "__V_SHORT__");
      inorton = scRow ? scRow.current : null;
    } catch {
      inorton = Infinity;
    }
  }

  // Maximum Power Transfer (only meaningful when Rth > 0 and finite)
  let pMax = null;
  if (Number.isFinite(rth) && rth > 1e-9) {
    pMax = (vth * vth) / (4 * rth);
  }

  const independentSources = subNetlist.branches.filter((b) => INDEPENDENT_SOURCE_TYPES.has(b.type));
  const dependentSources = subNetlist.branches.filter(
    (b) => !INDEPENDENT_SOURCE_TYPES.has(b.type) && b.type !== ELEMENT_TYPES.RESISTOR
  );

  const steps = [
    {
      title: `1. Define Port Terminals (N${nodeA} , N${nodeB})`,
      description: excludedBranch
        ? `Remove load ${excludedBranch.id} (${excludedBranch.value} Ω) and label its terminals as A = N${nodeA} (+) and B = N${nodeB} (−).`
        : `Select port terminals A = N${nodeA} (+) and B = N${nodeB} (−) to find the equivalent network.`,
      formula: `Port: (+ ) N${nodeA}  —  (− ) N${nodeB}`,
    },
    {
      title: "2. Find Open-Circuit Voltage (V_th)",
      description: "Solve the circuit with the port open using KCL (MNA) and compute V_th = V(A) − V(B).",
      formula: ocSolved ? `V_th = V_N${nodeA} − V_N${nodeB} = ${vth.toFixed(4)} V` : "—",
    },
    {
      title: "3. Find Equivalent Resistance (R_th)",
      description:
        dependentSources.length > 0
          ? `Turn off ${independentSources.length} independent source(s) (V→short, I→open) while keeping ${dependentSources.length} dependent source(s) active. Apply a 1 A test source at the port: R_th = V_test / 1 A.`
          : `Turn off ${independentSources.length} independent source(s) (Voltage→short, Current→open) and apply a 1 A test source: R_th = V_test / 1 A.`,
      formula: Number.isFinite(rth)
        ? `R_th = ${rth.toFixed(4)} Ω`
        : `R_th = ∞ Ω (${rthNote})`,
    },
    {
      title: "4. Norton Equivalent & Max Power Transfer",
      description: "Convert between Thevenin (V_th in series with R_th) and Norton (I_N in parallel with R_N = R_th).",
      formula:
        Number.isFinite(inorton)
          ? `I_N = ${inorton.toFixed(4)} A   |   R_N = ${Number.isFinite(rth) ? rth.toFixed(4) + " Ω" : "∞"}${pMax !== null ? `   |   P_max = ${pMax.toFixed(4)} W (at R_L = ${rth.toFixed(3)} Ω)` : ""}`
          : "I_N = ∞ (ideal voltage source directly across port)",
    },
  ];

  return {
    nodeA,
    nodeB,
    excludedBranch,
    vth,
    rth,
    inorton,
    pMax,
    steps,
  };
}

/**
 * Computes Superposition Theorem breakdown:
 * Turns on one independent source at a time (others zeroed: V->0V short, I->0A open),
 * keeps dependent sources active, and sums node voltages & branch currents.
 */
export function solveSuperposition(netlist) {
  if (!netlist.isValid) {
    throw new Error("Cannot run Superposition on an invalid circuit.");
  }

  const indepSources = netlist.branches.filter(
    (b) => INDEPENDENT_SOURCE_TYPES.has(b.type) && Math.abs(b.value) > 0
  );

  if (indepSources.length === 0) {
    return {
      cases: [],
      totals: solveKCL(netlist),
      note: "No active independent sources found; all node voltages and branch currents are 0.",
    };
  }

  const cases = indepSources.map((activeSrc) => {
    const subBranches = netlist.branches.map((br) => {
      if (INDEPENDENT_SOURCE_TYPES.has(br.type) && br.id !== activeSrc.id) {
        return { ...br, value: 0 };
      }
      return { ...br };
    });

    const subNetlist = cloneNetlistWithBranches(netlist, subBranches);
    const res = solveKCL(subNetlist);

    return {
      sourceId: activeSrc.id,
      sourceType: activeSrc.type,
      sourceValue: activeSrc.value,
      unit: activeSrc.type === ELEMENT_TYPES.VOLTAGE_SOURCE ? "V" : "A",
      nodeVoltages: res.nodeVoltages,
      branchResults: res.branchResults,
    };
  });

  // Sum contributions and verify against full solve
  const fullRes = solveKCL(netlist);
  const summedBranchMap = new Map();
  for (const br of fullRes.branchResults) {
    summedBranchMap.set(br.id, { voltage: 0, current: 0 });
  }
  for (const c of cases) {
    for (const br of c.branchResults) {
      const acc = summedBranchMap.get(br.id);
      acc.voltage += br.voltage;
      acc.current += br.current;
    }
  }

  return {
    cases,
    totals: fullRes,
    summedBranchMap,
    note:
      indepSources.length === 1
        ? "Only 1 independent source is active, so the single-source response equals the total response."
        : `Decomposed into ${indepSources.length} sub-circuits (one independent source active per step; dependent sources remain active in all steps).`,
  };
}
