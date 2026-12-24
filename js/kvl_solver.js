import { ELEMENT_TYPES } from "./models.js";
import { solveLinearSystem } from "./linalg.js";

/**
 * Phase 4: KVL Solver (Planar Mesh Analysis with Supermesh support)
 */

function ptKey(pt) {
  return `${pt.x},${pt.y}`;
}

function parseKey(key) {
  const [x, y] = key.split(",").map(Number);
  return { x, y };
}

/**
 * Extracts all clockwise inner meshes from the 2D grid embedding.
 */
function extractPlanarMeshes(model, netlist) {
  const branchMap = new Map(netlist.branches.map((b) => [b.id, b]));
  const rawEdges = [];

  for (const comp of model.components) {
    if (comp.type === ELEMENT_TYPES.GROUND) continue;

    if (comp.type === ELEMENT_TYPES.WIRE) {
      // Split wire into unit grid segments so T-junctions are exact vertices
      const dx = Math.sign(comp.p2.x - comp.p1.x);
      const dy = Math.sign(comp.p2.y - comp.p1.y);
      let x = comp.p1.x;
      let y = comp.p1.y;
      while (x !== comp.p2.x || y !== comp.p2.y) {
        const nx = x + dx;
        const ny = y + dy;
        rawEdges.push({
          u: ptKey({ x, y }),
          v: ptKey({ x: nx, y: ny }),
          branch: null,
        });
        x = nx;
        y = ny;
      }
    } else {
      rawEdges.push({
        u: ptKey(comp.p1),
        v: ptKey(comp.p2),
        branch: branchMap.get(comp.id) || null,
      });
    }
  }

  // Deduplicate identical wire-only segments if user drew overlapping wires
  const seenWireEdges = new Set();
  let edges = [];
  for (const e of rawEdges) {
    if (!e.branch) {
      const k = e.u < e.v ? `${e.u}|${e.v}` : `${e.v}|${e.u}`;
      if (seenWireEdges.has(k)) continue;
      seenWireEdges.add(k);
    }
    edges.push(e);
  }

  // Iteratively prune degree-1 vertices (non-loop stubs)
  let changed = true;
  while (changed) {
    changed = false;
    const deg = new Map();
    for (const e of edges) {
      deg.set(e.u, (deg.get(e.u) || 0) + 1);
      deg.set(e.v, (deg.get(e.v) || 0) + 1);
    }
    const filtered = edges.filter((e) => deg.get(e.u) > 1 && deg.get(e.v) > 1);
    if (filtered.length !== edges.length) {
      edges = filtered;
      changed = true;
    }
  }

  if (edges.length === 0) return [];

  // Build half-edges
  const halfEdges = [];
  const outgoing = new Map();

  edges.forEach((e, idx) => {
    const pu = parseKey(e.u);
    const pv = parseKey(e.v);

    const hFwd = {
      id: idx * 2,
      twin: idx * 2 + 1,
      from: e.u,
      to: e.v,
      angle: Math.atan2(pv.y - pu.y, pv.x - pu.x),
      branch: e.branch,
      dir: 1, // p1 -> p2
      visited: false,
    };

    const hRev = {
      id: idx * 2 + 1,
      twin: idx * 2,
      from: e.v,
      to: e.u,
      angle: Math.atan2(pu.y - pv.y, pu.x - pv.x),
      branch: e.branch,
      dir: -1, // p2 -> p1
      visited: false,
    };

    halfEdges.push(hFwd, hRev);
    if (!outgoing.has(e.u)) outgoing.set(e.u, []);
    if (!outgoing.has(e.v)) outgoing.set(e.v, []);
    outgoing.get(e.u).push(hFwd);
    outgoing.get(e.v).push(hRev);
  });

  // Sort outgoing half-edges at each vertex by angle ascending
  for (const list of outgoing.values()) {
    list.sort((a, b) => a.angle - b.angle);
  }

  const meshes = [];
  let meshCounter = 1;

  for (const startEdge of halfEdges) {
    if (startEdge.visited) continue;

    const cycle = [];
    let curr = startEdge;
    let guard = 0;

    while (!curr.visited && guard < 500) {
      curr.visited = true;
      cycle.push(curr);
      const twin = halfEdges[curr.twin];
      const outList = outgoing.get(curr.to);
      const twinIdx = outList.indexOf(twin);
      // Previous in ascending angle order traces CW inner faces in screen coords
      const nextIdx = (twinIdx - 1 + outList.length) % outList.length;
      curr = outList[nextIdx];
      guard++;
    }

    if (cycle.length < 2) continue;

    // Shoelace signed area (positive = clockwise inner face in screen coords)
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (const he of cycle) {
      const p1 = parseKey(he.from);
      const p2 = parseKey(he.to);
      area2 += p1.x * p2.y - p2.x * p1.y;
      cx += p1.x;
      cy += p1.y;
    }

    if (area2 > 1e-6) {
      const directedBranches = cycle
        .filter((he) => he.branch !== null)
        .map((he) => ({ branch: he.branch, dir: he.dir }));

      if (directedBranches.length > 0) {
        const cycleSegments = cycle.map((he) => ({
          p1: parseKey(he.from),
          p2: parseKey(he.to),
          fromKey: he.from,
          toKey: he.to,
          branchId: he.branch ? he.branch.id : null,
        }));
        meshes.push({
          id: `M${meshCounter++}`,
          index: meshes.length,
          centroid: { x: cx / cycle.length, y: cy / cycle.length },
          directedBranches,
          cycleSegments,
        });
      }
    }
  }

  return meshes;
}

export function solveKVL(model, netlist) {
  if (!netlist.isValid) {
    throw new Error("Cannot solve an invalid circuit.");
  }

  const meshes = extractPlanarMeshes(model, netlist);
  const K = meshes.length;

  if (K === 0) {
    throw new Error("No closed meshes found in the circuit.");
  }

  // Map each branch ID -> list of { meshIdx, dir }
  const branchMap = new Map(netlist.branches.map((b) => [b.id, b]));
  const branchMeshes = new Map();
  for (const br of netlist.branches) {
    branchMeshes.set(br.id, []);
  }
  meshes.forEach((m, mIdx) => {
    for (const db of m.directedBranches) {
      branchMeshes.get(db.branch.id).push({ meshIdx: mIdx, dir: db.dir });
    }
  });

  const addControlledTerm = (row, rhsRef, depBranch, coeffSign) => {
    const ctrl = branchMap.get(depBranch.ctrlId);
    const k = depBranch.value;
    const isCurrentCtrl = depBranch.type === ELEMENT_TYPES.CCVS || depBranch.type === ELEMENT_TYPES.CCCS;

    if (isCurrentCtrl) {
      const occCtrl = branchMeshes.get(ctrl.id);
      for (const o of occCtrl) {
        row[o.meshIdx] += coeffSign * k * o.dir;
      }
    } else {
      // Voltage-controlled (VCVS / VCCS)
      if (ctrl.type === ELEMENT_TYPES.RESISTOR) {
        const occCtrl = branchMeshes.get(ctrl.id);
        for (const o of occCtrl) {
          row[o.meshIdx] += coeffSign * k * ctrl.value * o.dir;
        }
      } else if (ctrl.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
        rhsRef.val -= coeffSign * k * ctrl.value;
      } else {
        throw new Error(`KVL cannot express V(${ctrl.id}) directly in mesh currents (use KCL instead).`);
      }
    }
  };

  // Union-Find on mesh indices for Supermesh grouping
  const parent = Array.from({ length: K }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const A = [];
  const bVec = [];
  const equations = [];
  const csSteps = [];
  const loopSteps = [];
  const constrainedGroups = new Set();

  const cLikeTypes = new Set([
    ELEMENT_TYPES.CURRENT_SOURCE,
    ELEMENT_TYPES.VCCS,
    ELEMENT_TYPES.CCCS,
  ]);

  // 1. Current source constraints (independent & dependent) & Supermesh formation
  const cSources = netlist.branches.filter((b) => cLikeTypes.has(b.type));
  for (const cs of cSources) {
    const occ = branchMeshes.get(cs.id);
    const row = new Array(K).fill(0);
    const rhsRef = { val: 0 };

    if (occ.length === 1) {
      const { meshIdx, dir } = occ[0];
      row[meshIdx] = dir;
      constrainedGroups.add(find(meshIdx));

      const signStr = dir === 1 ? "" : "-";
      let eqText = "";
      if (cs.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        rhsRef.val = cs.value;
        eqText = `${cs.id}: ${signStr}I_${meshes[meshIdx].id} = ${cs.value} A`;
      } else {
        addControlledTerm(row, rhsRef, cs, -1);
        const varKind = cs.type === ELEMENT_TYPES.VCCS ? "V" : "I";
        eqText = `${cs.id}: ${signStr}I_${meshes[meshIdx].id} = ${cs.value}·${varKind}(${cs.ctrlId})`;
      }
      equations.push(eqText);
      csSteps.push({
        title: `Mesh Current Fixed by ${cs.id}`,
        description: `Current source ${cs.id} sits on the outer edge of ${meshes[meshIdx].id}, so its mesh current is known immediately.`,
        tip: "We skip writing KVL for this mesh because the voltage across an ideal current source is unknown.",
        formula: eqText,
        highlightNodes: [],
        highlightBranches: [cs.id],
      });
      A.push(row);
      bVec.push(rhsRef.val);
    } else if (occ.length === 2) {
      const [o1, o2] = occ;
      row[o1.meshIdx] = o1.dir;
      row[o2.meshIdx] = o2.dir;
      union(o1.meshIdx, o2.meshIdx);

      const t1 = `${o1.dir === 1 ? "" : "-"}I_${meshes[o1.meshIdx].id}`;
      const t2 = `${o2.dir === 1 ? "+ " : "- "}I_${meshes[o2.meshIdx].id}`;

      let eqText = "";
      if (cs.type === ELEMENT_TYPES.CURRENT_SOURCE) {
        rhsRef.val = cs.value;
        eqText = `${cs.id} (Supermesh): ${t1} ${t2} = ${cs.value} A`;
      } else {
        addControlledTerm(row, rhsRef, cs, -1);
        const varKind = cs.type === ELEMENT_TYPES.VCCS ? "V" : "I";
        eqText = `${cs.id} (Supermesh): ${t1} ${t2} = ${cs.value}·${varKind}(${cs.ctrlId})`;
      }
      equations.push(eqText);
      csSteps.push({
        title: `Supermesh Constraint for ${cs.id}`,
        description: `Current source ${cs.id} lies between ${meshes[o1.meshIdx].id} and ${meshes[o2.meshIdx].id}. We merge both loops into a Supermesh.`,
        tip: "Rule: Write KCL at the shared branch (I_1 − I_2 = I_s), then write one KVL equation around the combined outer Supermesh.",
        formula: eqText,
        highlightNodes: [],
        highlightBranches: [cs.id],
      });
      A.push(row);
      bVec.push(rhsRef.val);
    } else {
      throw new Error(`Current source ${cs.id} is not on a valid mesh boundary.`);
    }
  }

  // Re-evaluate constrained groups after unions
  const finalConstrainedRoots = new Set();
  for (const g of constrainedGroups) {
    finalConstrainedRoots.add(find(g));
  }

  // Group meshes by supermesh root
  const groups = new Map();
  for (let i = 0; i < K; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }

  // 2. Write KVL equation for each unconstrained mesh / supermesh
  for (const [root, meshIndices] of groups.entries()) {
    if (finalConstrainedRoots.has(root)) continue;

    const groupSet = new Set(meshIndices);
    const row = new Array(K).fill(0);
    const rhsRef = { val: 0 };
    const eqTerms = [];
    const loopBranchIds = [];

    for (const mIdx of meshIndices) {
      for (const { branch, dir } of meshes[mIdx].directedBranches) {
        if (cLikeTypes.has(branch.type)) continue;

        // Skip internal shared edges within the same supermesh
        const occ = branchMeshes.get(branch.id);
        const insideCount = occ.filter((o) => groupSet.has(o.meshIdx)).length;
        if (insideCount >= 2) continue;

        loopBranchIds.push(branch.id);

        if (branch.type === ELEMENT_TYPES.RESISTOR) {
          for (const other of occ) {
            row[other.meshIdx] += dir * other.dir * branch.value;
          }
          if (occ.length === 1) {
            eqTerms.push(`${branch.value}·I_${meshes[mIdx].id}`);
          } else {
            const other = occ.find((o) => o.meshIdx !== mIdx);
            const relSign = dir * other.dir === 1 ? "+" : "-";
            eqTerms.push(`${branch.value}·(I_${meshes[mIdx].id} ${relSign} I_${meshes[other.meshIdx].id})`);
          }
        } else if (branch.type === ELEMENT_TYPES.VOLTAGE_SOURCE) {
          // Traversing + -> - (dir = +1) is a drop (+V on LHS -> -V on RHS)
          rhsRef.val -= dir * branch.value;
          eqTerms.push(`${dir === 1 ? "+" : "-"}${branch.value}`);
        } else if (branch.type === ELEMENT_TYPES.VCVS || branch.type === ELEMENT_TYPES.CCVS) {
          addControlledTerm(row, rhsRef, branch, dir);
          const varKind = branch.type === ELEMENT_TYPES.VCVS ? "V" : "I";
          eqTerms.push(`${dir === 1 ? "+" : "-"}${branch.value}·${varKind}(${branch.ctrlId})`);
        }
      }
    }

    A.push(row);
    bVec.push(rhsRef.val);

    const label =
      meshIndices.length === 1
        ? `KVL @ ${meshes[meshIndices[0]].id}`
        : `KVL @ Supermesh (${meshIndices.map((i) => meshes[i].id).join("+")})`;
    const eqFull = `${label}: ${eqTerms.join(" + ").replace(/\+ -/g, "- ")} = 0`;
    equations.push(eqFull);

    // Collect full closed perimeter segments (including wires!) for this mesh/supermesh
    const directedSet = new Set();
    for (const mIdx of meshIndices) {
      for (const seg of meshes[mIdx].cycleSegments) {
        directedSet.add(`${seg.fromKey}|${seg.toKey}`);
      }
    }
    const loopSegments = [];
    for (const mIdx of meshIndices) {
      for (const seg of meshes[mIdx].cycleSegments) {
        // Keep only outer perimeter edges (skip internal shared edges of a supermesh)
        if (!directedSet.has(`${seg.toKey}|${seg.fromKey}`)) {
          loopSegments.push({ p1: seg.p1, p2: seg.p2 });
        }
      }
    }

    loopSteps.push({
      title: meshIndices.length === 1
        ? `KVL around Mesh ${meshes[meshIndices[0]].id}`
        : `KVL around Supermesh (${meshIndices.map((i) => meshes[i].id).join(" + ")})`,
      description: "Walk clockwise around the loop and sum all voltage drops to zero (Kirchhoff's Voltage Law).",
      tip: "Rule: Resistor drop = R·(I_this − I_neighbor). Voltage source = +V when going (+ to −), or −V when going (− to +).",
      formula: eqFull,
      highlightNodes: [],
      highlightBranches: loopBranchIds,
      highlightLoopSegments: loopSegments,
    });
  }

  if (A.length !== K) {
    throw new Error(`Mesh system mismatch: ${A.length} equations for ${K} meshes.`);
  }

  const meshCurrentsArr = solveLinearSystem(A, bVec);

  const meshResults = meshes.map((m, i) => ({
    id: m.id,
    centroid: m.centroid,
    current: meshCurrentsArr[i],
  }));

  const branchResults = netlist.branches.map((br) => {
    const occ = branchMeshes.get(br.id);
    // Current flowing p1 -> p2
    const current = occ.reduce((acc, o) => acc + o.dir * meshCurrentsArr[o.meshIdx], 0);
    return {
      id: br.id,
      type: br.type,
      value: br.value,
      current,
      voltage: br.type === ELEMENT_TYPES.RESISTOR ? current * br.value : br.type === ELEMENT_TYPES.VOLTAGE_SOURCE ? br.value : null,
    };
  });

  // Compute exact current & direction for every segment (wires + components) for proportional flow animation
  const segCurrentMap = new Map();
  meshes.forEach((m, mIdx) => {
    const im = meshCurrentsArr[mIdx];
    for (const seg of m.cycleSegments) {
      const canon = seg.fromKey < seg.toKey ? `${seg.fromKey}|${seg.toKey}` : `${seg.toKey}|${seg.fromKey}`;
      const sign = seg.fromKey < seg.toKey ? 1 : -1;
      if (!segCurrentMap.has(canon)) {
        segCurrentMap.set(canon, {
          p1: seg.fromKey < seg.toKey ? seg.p1 : seg.p2,
          p2: seg.fromKey < seg.toKey ? seg.p2 : seg.p1,
          current: 0,
        });
      }
      segCurrentMap.get(canon).current += sign * im;
    }
  });

  const flowSegments = [];
  for (const entry of segCurrentMap.values()) {
    if (Math.abs(entry.current) < 1e-4) continue;
    flowSegments.push(
      entry.current >= 0
        ? { p1: entry.p1, p2: entry.p2, current: entry.current }
        : { p1: entry.p2, p2: entry.p1, current: -entry.current }
    );
  }

  const steps = [
    {
      title: `Step 1: Identify ${K} Independent Mesh${K > 1 ? "es" : ""}`,
      description: `A mesh is an inner loop with no smaller loops inside. Assign a clockwise current (${meshes.map((m) => `I_${m.id}`).join(", ")}) to each mesh.`,
      tip: "By using mesh currents, KCL is automatically satisfied at every node—we only need KVL equations!",
      formula: `Meshes detected: ${meshes.map((m) => m.id).join(", ")}`,
      highlightNodes: [],
      highlightBranches: [],
      showMeshOverlays: true,
    },
    ...csSteps,
    ...loopSteps,
    {
      title: "Final Step: Solve Mesh Matrix R·I = V",
      description: "Solve the system to get all mesh currents. Any shared branch current is the algebraic sum of its adjacent mesh currents.",
      tip: "A negative mesh current simply means the actual current flows counter-clockwise.",
      formula: meshResults.map((m) => `I_${m.id} = ${m.current.toFixed(3)} A`).join("   |   "),
      highlightNodes: [],
      highlightBranches: [],
      showMeshOverlays: true,
      showFlow: true,
    },
  ];

  return {
    method: "KVL (Mesh)",
    meshes: meshResults,
    branchResults,
    flowSegments,
    equations,
    steps,
    matrix: {
      A,
      b: bVec,
      x: meshCurrentsArr,
      labels: meshes.map((m) => `I_${m.id}`),
    },
  };
}
