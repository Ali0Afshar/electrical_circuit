import { ELEMENT_TYPES, DYNAMIC_TYPES } from "./models.js";
import { solveLinearSystem } from "./linalg.js";

/**
 * Higher-Order Transient Solver (1st-Order RC/RL, 2nd-Order RLC, and N-th Order)
 * Uses Backward Euler Companion Models in Modified Nodal Analysis (KCL)
 * and computes DC Steady-State (t -> infinity) + educational steps.
 */

export function solveTransient(model, netlist, duration = 6, numSteps = 120) {
  if (!netlist.isValid) {
    throw new Error("Cannot solve an invalid circuit.");
  }

  const dt = duration / numSteps;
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
  const idxOf = (nodeId) => (nodeId !== 0 ? nodeIdx.get(nodeId) : -1);

  const vRowMap = new Map();
  vSources.forEach((vs, k) => vRowMap.set(vs.id, N + k));

  // Build base static MNA matrix (R, V, I, Dependent sources, plus G_C and G_L)
  const baseA = Array.from({ length: size }, () => new Array(size).fill(0));
  const baseB = new Array(size).fill(0);

  const stampConductance = (n1, n2, g) => {
    const i1 = idxOf(n1);
    const i2 = idxOf(n2);
    if (i1 !== -1) baseA[i1][i1] += g;
    if (i2 !== -1) baseA[i2][i2] += g;
    if (i1 !== -1 && i2 !== -1) {
      baseA[i1][i2] -= g;
      baseA[i2][i1] -= g;
    }
  };

  for (const br of netlist.branches) {
    const i1 = idxOf(br.n1);
    const i2 = idxOf(br.n2);

    if (br.type === ELEMENT_TYPES.RESISTOR) {
      stampConductance(br.n1, br.n2, 1 / br.value);
    } else if (br.type === ELEMENT_TYPES.CAPACITOR) {
      stampConductance(br.n1, br.n2, br.value / dt);
    } else if (br.type === ELEMENT_TYPES.INDUCTOR) {
      stampConductance(br.n1, br.n2, dt / br.value);
    } else if (br.type === ELEMENT_TYPES.CURRENT_SOURCE) {
      if (i1 !== -1) baseB[i1] -= br.value;
      if (i2 !== -1) baseB[i2] += br.value;
    } else if (br.type === ELEMENT_TYPES.VCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      const ci1 = idxOf(ctrl.n1);
      const ci2 = idxOf(ctrl.n2);
      const k = br.value;
      if (i1 !== -1) {
        if (ci1 !== -1) baseA[i1][ci1] += k;
        if (ci2 !== -1) baseA[i1][ci2] -= k;
      }
      if (i2 !== -1) {
        if (ci1 !== -1) baseA[i2][ci1] -= k;
        if (ci2 !== -1) baseA[i2][ci2] += k;
      }
    } else if (br.type === ELEMENT_TYPES.CCCS) {
      const ctrl = branchMap.get(br.ctrlId);
      const k = br.value;
      if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
        const gEff = k / ctrl.value;
        const ci1 = idxOf(ctrl.n1);
        const ci2 = idxOf(ctrl.n2);
        if (i1 !== -1) {
          if (ci1 !== -1) baseA[i1][ci1] += gEff;
          if (ci2 !== -1) baseA[i1][ci2] -= gEff;
        }
        if (i2 !== -1) {
          if (ci1 !== -1) baseA[i2][ci1] -= gEff;
          if (ci2 !== -1) baseA[i2][ci2] += gEff;
        }
      } else if (ctrl.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        if (i1 !== -1) baseB[i1] -= k * ctrl.value;
        if (i2 !== -1) baseB[i2] += k * ctrl.value;
      } else if (vRowMap.has(ctrl.id)) {
        const cRow = vRowMap.get(ctrl.id);
        if (i1 !== -1) baseA[i1][cRow] += k;
        if (i2 !== -1) baseA[i2][cRow] -= k;
      }
    }
  }

  vSources.forEach((vs, kIdx) => {
    const row = N + kIdx;
    const i1 = idxOf(vs.n1);
    const i2 = idxOf(vs.n2);
    if (i1 !== -1) {
      baseA[i1][row] += 1;
      baseA[row][i1] += 1;
    }
    if (i2 !== -1) {
      baseA[i2][row] -= 1;
      baseA[row][i2] -= 1;
    }
    if (vs.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
      baseB[row] = vs.value;
    } else if (vs.type === ELEMENT_TYPES.VCVS) {
      const ctrl = branchMap.get(vs.ctrlId);
      const ci1 = idxOf(ctrl.n1);
      const ci2 = idxOf(ctrl.n2);
      if (ci1 !== -1) baseA[row][ci1] -= vs.value;
      if (ci2 !== -1) baseA[row][ci2] += vs.value;
    } else if (vs.type === ELEMENT_TYPES.CCVS) {
      const ctrl = branchMap.get(vs.ctrlId);
      if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
        const ci1 = idxOf(ctrl.n1);
        const ci2 = idxOf(ctrl.n2);
        if (ci1 !== -1) baseA[row][ci1] -= vs.value / ctrl.value;
        if (ci2 !== -1) baseA[row][ci2] += vs.value / ctrl.value;
      } else if (ctrl.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        baseB[row] += vs.value * ctrl.value;
      } else if (vRowMap.has(ctrl.id)) {
        baseA[row][vRowMap.get(ctrl.id)] -= vs.value;
      }
    }
  });

  // State memory for dynamic elements
  const capVoltages = new Map();
  const indCurrents = new Map();
  for (const br of netlist.branches) {
    if (br.type === ELEMENT_TYPES.CAPACITOR) capVoltages.set(br.id, br.initValue || 0);
    if (br.type === ELEMENT_TYPES.INDUCTOR) indCurrents.set(br.id, br.initValue || 0);
  }

  const timeline = [];

  for (let step = 0; step <= numSteps; step++) {
    const t = step * dt;
    const rhs = [...baseB];

    for (const br of netlist.branches) {
      const i1 = idxOf(br.n1);
      const i2 = idxOf(br.n2);
      if (br.type === ELEMENT_TYPES.CAPACITOR) {
        const gC = br.value / dt;
        const vPrev = capVoltages.get(br.id);
        // History current source flows n2 -> n1 (enters n1, leaves n2)
        if (i1 !== -1) rhs[i1] += gC * vPrev;
        if (i2 !== -1) rhs[i2] -= gC * vPrev;
      } else if (br.type === ELEMENT_TYPES.INDUCTOR) {
        const iPrev = indCurrents.get(br.id);
        // History current source flows n1 -> n2 (leaves n1, enters n2)
        if (i1 !== -1) rhs[i1] -= iPrev;
        if (i2 !== -1) rhs[i2] += iPrev;
      }
    }

    const x = solveLinearSystem(baseA, rhs);

    const nodeVoltages = new Map([[0, 0]]);
    nonGroundNodes.forEach((id, i) => nodeVoltages.set(id, x[i]));

    const vSourceCurrents = new Map();
    vSources.forEach((vs, kIdx) => vSourceCurrents.set(vs.id, x[N + kIdx]));

    const branchResults = netlist.branches.map((br) => {
      const v1 = nodeVoltages.get(br.n1);
      const v2 = nodeVoltages.get(br.n2);
      const voltage = v1 - v2;
      let current = 0;

      if (br.type === ELEMENT_TYPES.RESISTOR) {
        current = voltage / br.value;
      } else if (br.type === ELEMENT_TYPES.CAPACITOR) {
        const gC = br.value / dt;
        const vPrev = capVoltages.get(br.id);
        current = gC * (voltage - vPrev);
        if (step > 0) capVoltages.set(br.id, voltage);
      } else if (br.type === ELEMENT_TYPES.INDUCTOR) {
        const gL = dt / br.value;
        const iPrev = indCurrents.get(br.id);
        current = gL * voltage + iPrev;
        if (step > 0) indCurrents.set(br.id, current);
      } else if (br.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        current = br.value;
      } else if (vLikeTypes.has(br.type)) {
        current = vSourceCurrents.get(br.id);
      } else if (br.type === ELEMENT_TYPES.VCCS) {
        const ctrl = branchMap.get(br.ctrlId);
        current = br.value * (nodeVoltages.get(ctrl.n1) - nodeVoltages.get(ctrl.n2));
      } else if (br.type === ELEMENT_TYPES.CCCS) {
        const ctrl = branchMap.get(br.ctrlId);
        if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
          current = br.value * ((nodeVoltages.get(ctrl.n1) - nodeVoltages.get(ctrl.n2)) / ctrl.value);
        } else if (ctrl.type === ELEMENT_TYPES.CURRENT_SOURCE) {
          current = br.value * ctrl.value;
        } else if (vSourceCurrents.has(ctrl.id)) {
          current = br.value * vSourceCurrents.get(ctrl.id);
        }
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

    // At step 0, keep exact initial conditions for C and L in the recorded snapshot
    if (step === 0) {
      for (const bRes of branchResults) {
        if (bRes.type === ELEMENT_TYPES.CAPACITOR) bRes.voltage = capVoltages.get(bRes.id);
        if (bRes.type === ELEMENT_TYPES.INDUCTOR) bRes.current = indCurrents.get(bRes.id);
      }
    }

    timeline.push({ t, nodeVoltages, branchResults });
  }

  // Classify order & dynamic elements
  const caps = netlist.branches.filter((b) => b.type === ELEMENT_TYPES.CAPACITOR);
  const inds = netlist.branches.filter((b) => b.type === ELEMENT_TYPES.INDUCTOR);
  const order = caps.length + inds.length;
  let orderLabel = `${order}-th Order Dynamic Circuit`;
  if (order === 1 && caps.length === 1) orderLabel = "1st-Order RC Circuit";
  else if (order === 1 && inds.length === 1) orderLabel = "1st-Order RL Circuit";
  else if (order === 2 && caps.length === 1 && inds.length === 1) orderLabel = "2nd-Order RLC Circuit";

  const finalSnap = timeline[timeline.length - 1];
  const initSnap = timeline[0];

  const dynList = [...caps, ...inds];
  const initSummary = dynList
    .map((d) =>
      d.type === ELEMENT_TYPES.CAPACITOR
        ? `v_${d.id}(0) = ${d.initValue} V`
        : `i_${d.id}(0) = ${d.initValue} A`
    )
    .join("  |  ");

  const diffEqs = dynList
    .map((d) =>
      d.type === ELEMENT_TYPES.CAPACITOR
        ? `i_${d.id}(t) = ${d.value} · dv_${d.id}/dt`
        : `v_${d.id}(t) = ${d.value} · di_${d.id}/dt`
    )
    .join("   |   ");

  const steadySummary = dynList
    .map((d) => {
      const fb = finalSnap.branchResults.find((b) => b.id === d.id);
      return d.type === ELEMENT_TYPES.CAPACITOR
        ? `v_${d.id}(${duration}s) ≈ ${fb.voltage.toFixed(3)} V`
        : `i_${d.id}(${duration}s) ≈ ${fb.current.toFixed(3)} A`;
    })
    .join("  |  ");

  const steps = [
    {
      title: `Step 1: Identify Circuit Order (${orderLabel})`,
      description: `Found ${caps.length} capacitor(s) and ${inds.length} inductor(s). Each independent energy storage element adds 1 to the differential equation order.`,
      formula: `Order = ${order}  |  Dynamic elements: ${dynList.map((d) => d.id).join(", ")}`,
      highlightNodes: [],
      highlightBranches: dynList.map((d) => d.id),
    },
    {
      title: "Step 2: Apply Initial Conditions at t = 0⁺",
      description: "Capacitor voltage cannot jump instantaneously (acts as a voltage source v_C(0)), and inductor current cannot jump (acts as a current source i_L(0)).",
      formula: initSummary,
      highlightNodes: [],
      highlightBranches: dynList.map((d) => d.id),
    },
    {
      title: "Step 3: KCL & KVL Differential Relations",
      description: "Combine KCL/KVL with element differential equations, then discretize using Backward Euler companion models at Δt = " + dt.toFixed(4) + " s.",
      formula: diffEqs,
      highlightNodes: nonGroundNodes,
      highlightBranches: netlist.branches.map((b) => b.id),
    },
    {
      title: `Step 4: Transient Response (t = 0 → ${duration} s)`,
      description: "Step through time to compute v(t) and i(t) waveforms. Use the time slider or Play button below to animate values on the circuit!",
      formula: steadySummary,
      highlightNodes: [],
      highlightBranches: [],
    },
  ];

  return {
    order,
    orderLabel,
    duration,
    dt,
    timeline,
    steps,
    dynamicIds: dynList.map((d) => d.id),
    initSnap,
    finalSnap,
  };
}
