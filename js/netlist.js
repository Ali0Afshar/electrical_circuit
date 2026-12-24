import { ELEMENT_TYPES, DEPENDENT_TYPES, DYNAMIC_TYPES } from "./models.js";

/**
 * Phase 2: Netlist Extraction & Topology Validation
 * Converts grid-based components into electrical nodes (via Union-Find),
 * extracts branches, and checks for common circuit errors.
 */

function ptKey(pt) {
  return `${pt.x},${pt.y}`;
}

class UnionFind {
  constructor() {
    this.parent = new Map();
  }

  add(k) {
    if (!this.parent.has(k)) {
      this.parent.set(k, k);
    }
  }

  find(k) {
    this.add(k);
    let root = k;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root);
    }
    let curr = k;
    while (curr !== root) {
      const next = this.parent.get(curr);
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      this.parent.set(rb, ra);
    }
  }
}

/**
 * Returns all integer grid points along an orthogonal wire segment.
 */
function getWireGridPoints(p1, p2) {
  const pts = [];
  const dx = Math.sign(p2.x - p1.x);
  const dy = Math.sign(p2.y - p1.y);
  let x = p1.x;
  let y = p1.y;
  pts.push({ x, y });
  while (x !== p2.x || y !== p2.y) {
    x += dx;
    y += dy;
    pts.push({ x, y });
  }
  return pts;
}

export function extractNetlist(model) {
  const uf = new UnionFind();
  const activePoints = new Set();

  // 1. Register all terminal points and union wire segments
  for (const comp of model.components) {
    if (comp.type === ELEMENT_TYPES.WIRE) {
      const wirePts = getWireGridPoints(comp.p1, comp.p2);
      const firstKey = ptKey(wirePts[0]);
      activePoints.add(firstKey);
      uf.add(firstKey);
      for (let i = 1; i < wirePts.length; i++) {
        const k = ptKey(wirePts[i]);
        activePoints.add(k);
        uf.union(firstKey, k);
      }
    } else {
      const k1 = ptKey(comp.p1);
      activePoints.add(k1);
      uf.add(k1);
      if (comp.p2) {
        const k2 = ptKey(comp.p2);
        activePoints.add(k2);
        uf.add(k2);
      }
    }
  }

  // 2. Union all Ground symbols into a single reference node
  const grounds = model.components.filter((c) => c.type === ELEMENT_TYPES.GROUND);
  let groundRoot = null;
  if (grounds.length > 0) {
    const firstGndKey = ptKey(grounds[0].p1);
    for (let i = 1; i < grounds.length; i++) {
      uf.union(firstGndKey, ptKey(grounds[i].p1));
    }
    groundRoot = uf.find(firstGndKey);
  }

  // 3. Map Union-Find roots to integer Node IDs (0 = GND, 1..N = other nodes)
  const rootToNodeId = new Map();
  if (groundRoot !== null) {
    rootToNodeId.set(groundRoot, 0);
  }

  let nextNodeId = 1;
  // Sort keys deterministically so node numbers are stable
  const sortedKeys = Array.from(activePoints).sort();
  const pointToNodeId = new Map();

  for (const key of sortedKeys) {
    const root = uf.find(key);
    if (!rootToNodeId.has(root)) {
      rootToNodeId.set(root, nextNodeId++);
    }
    pointToNodeId.set(key, rootToNodeId.get(root));
  }

  // 4. Build branch list (non-wire, non-ground components)
  const branches = [];
  for (const comp of model.components) {
    if (comp.type === ELEMENT_TYPES.WIRE || comp.type === ELEMENT_TYPES.GROUND) {
      continue;
    }
    const n1 = pointToNodeId.get(ptKey(comp.p1));
    const n2 = pointToNodeId.get(ptKey(comp.p2));
    branches.push({
      id: comp.id,
      type: comp.type,
      value: comp.value,
      initValue: comp.initValue || 0,
      ctrlId: comp.ctrlId || null,
      n1,
      n2,
      p1: comp.p1,
      p2: comp.p2,
    });
  }

  // Pick one representative grid point per Node ID for canvas labeling
  const nodeRepresentatives = new Map();
  for (const b of branches) {
    if (!nodeRepresentatives.has(b.n1)) nodeRepresentatives.set(b.n1, b.p1);
    if (!nodeRepresentatives.has(b.n2)) nodeRepresentatives.set(b.n2, b.p2);
  }
  if (grounds.length > 0 && !nodeRepresentatives.has(0)) {
    nodeRepresentatives.set(0, grounds[0].p1);
  }

  // 5. Validate topology
  const errors = [];
  const warnings = [];

  if (branches.length === 0) {
    errors.push({ text: "Add at least one resistor or source to form a circuit.", nodes: [], branches: [] });
  }

  if (grounds.length === 0 && branches.length > 0) {
    errors.push({ text: "Missing Ground (GND) reference node.", nodes: [], branches: [] });
  }

  // Check resistor values, dependent source targets, and short-circuited elements
  const branchIdSet = new Set(branches.map((b) => b.id));
  const nodeDegree = new Map();
  for (const b of branches) {
    nodeDegree.set(b.n1, (nodeDegree.get(b.n1) || 0) + 1);
    nodeDegree.set(b.n2, (nodeDegree.get(b.n2) || 0) + 1);

    if (b.type === ELEMENT_TYPES.RESISTOR && b.value <= 0) {
      errors.push({ text: `${b.id} must have a resistance greater than 0 Ω.`, nodes: [], branches: [b.id] });
    }
    if (b.type === ELEMENT_TYPES.CAPACITOR && b.value <= 0) {
      errors.push({ text: `${b.id} must have a capacitance greater than 0 F.`, nodes: [], branches: [b.id] });
    }
    if (b.type === ELEMENT_TYPES.INDUCTOR && b.value <= 0) {
      errors.push({ text: `${b.id} must have an inductance greater than 0 H.`, nodes: [], branches: [b.id] });
    }

    if (DEPENDENT_TYPES.has(b.type)) {
      if (!b.ctrlId || !branchIdSet.has(b.ctrlId)) {
        errors.push({ text: `Dependent source ${b.id} requires a valid controlling element.`, nodes: [], branches: [b.id] });
      } else if (b.ctrlId === b.id) {
        errors.push({ text: `Dependent source ${b.id} cannot control itself.`, nodes: [], branches: [b.id] });
      }
    }

    if (b.n1 === b.n2) {
      const isVoltageSrc =
        b.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
        b.type === ELEMENT_TYPES.VCVS ||
        b.type === ELEMENT_TYPES.CCVS;
      if (isVoltageSrc && b.value !== 0) {
        errors.push({
          text: `Short-circuited voltage source ${b.id} (both terminals on Node ${b.n1}).`,
          nodes: [b.n1],
          branches: [b.id],
        });
      } else {
        warnings.push({
          text: `${b.id} has both terminals connected to Node ${b.n1}.`,
          nodes: [b.n1],
          branches: [b.id],
        });
      }
    }
  }

  // Check floating / dangling terminals (degree === 1)
  for (const [nodeId, deg] of nodeDegree.entries()) {
    if (deg === 1) {
      errors.push({
        text: `Open circuit at Node ${nodeId}: only 1 component terminal is connected.`,
        nodes: [nodeId],
        branches: [],
      });
    }
  }

  // Check connectivity across branches
  if (branches.length > 0) {
    const adj = new Map();
    for (const b of branches) {
      if (!adj.has(b.n1)) adj.set(b.n1, []);
      if (!adj.has(b.n2)) adj.set(b.n2, []);
      adj.get(b.n1).push(b.n2);
      adj.get(b.n2).push(b.n1);
    }
    const startNode = branches[0].n1;
    const visited = new Set([startNode]);
    const queue = [startNode];
    while (queue.length > 0) {
      const curr = queue.shift();
      for (const nxt of adj.get(curr) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (visited.size < adj.size) {
      warnings.push({ text: "Circuit has disconnected sub-circuits.", nodes: [], branches: [] });
    }
  }

  const nodeIds = Array.from(new Set(rootToNodeId.values())).sort((a, b) => a - b);
  const dynamicCount = branches.filter((b) => DYNAMIC_TYPES.has(b.type)).length;

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    nodeIds,
    branches,
    dynamicCount,
    isDynamic: dynamicCount > 0,
    pointToNodeId,
    nodeRepresentatives,
  };
}
