/**
 * Phase 0: Data Model for DC & Dynamic Circuit Simulator
 * Each component connects two grid points p1 and p2 (except ground which uses p1).
 */

const SI_MULTIPLIERS = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  "μ": 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
};

export function parseEngineeringValue(input) {
  if (typeof input === "number") return Number.isFinite(input) ? input : NaN;
  const str = String(input).trim().replace(/\s+/g, "");
  if (!str) return NaN;
  const match = str.match(/^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)([pnuμmkKMG])?$/);
  if (!match) {
    const num = Number(str);
    return Number.isFinite(num) ? num : NaN;
  }
  const base = Number(match[1]);
  const mult = match[2] ? SI_MULTIPLIERS[match[2]] : 1;
  return base * mult;
}

export function formatEngineeringValue(val, unit = "") {
  if (typeof val !== "number" || !Number.isFinite(val)) return `${val}${unit}`;
  const abs = Math.abs(val);
  if (abs === 0) return `0${unit}`;
  const prefixes = [
    { limit: 1e9, sym: "G" },
    { limit: 1e6, sym: "M" },
    { limit: 1e3, sym: "k" },
    { limit: 1, sym: "" },
    { limit: 1e-3, sym: "m" },
    { limit: 1e-6, sym: "μ" },
    { limit: 1e-9, sym: "n" },
    { limit: 1e-12, sym: "p" },
  ];
  for (const p of prefixes) {
    if (abs >= p.limit * 0.9999) {
      const scaled = val / p.limit;
      const rounded = Math.round(scaled * 1000) / 1000;
      return `${rounded}${p.sym}${unit}`;
    }
  }
  return `${val}${unit}`;
}

export const QUICK_VALUE_PRESETS = {
  resistor: ["2", "4", "10", "100", "1k"],
  capacitor: ["10u", "100u", "1m", "0.1", "0.25"],
  inductor: ["10m", "100m", "0.5", "1", "2"],
  voltage_source: ["5", "9", "12", "24"],
  current_source: ["1", "2", "3", "5"],
};

export const ELEMENT_TYPES = {
  RESISTOR: "resistor",
  CAPACITOR: "capacitor",
  INDUCTOR: "inductor",
  VOLTAGE_SOURCE: "voltage_source",
  CURRENT_SOURCE: "current_source",
  VCVS: "vcvs",
  VCCS: "vccs",
  CCVS: "ccvs",
  CCCS: "cccs",
  WIRE: "wire",
  GROUND: "ground",
};

export const DYNAMIC_TYPES = new Set([
  ELEMENT_TYPES.CAPACITOR,
  ELEMENT_TYPES.INDUCTOR,
]);

export const DEPENDENT_TYPES = new Set([
  ELEMENT_TYPES.VCVS,
  ELEMENT_TYPES.VCCS,
  ELEMENT_TYPES.CCVS,
  ELEMENT_TYPES.CCCS,
]);

export const ELEMENT_META = {
  [ELEMENT_TYPES.RESISTOR]: {
    label: "Resistor",
    prefix: "R",
    unit: "Ω",
    defaultValue: 10,
    twoTerminal: true,
  },
  [ELEMENT_TYPES.CAPACITOR]: {
    label: "Capacitor",
    prefix: "C",
    unit: "F",
    defaultValue: 0.1,
    twoTerminal: true,
    initUnit: "V",
  },
  [ELEMENT_TYPES.INDUCTOR]: {
    label: "Inductor",
    prefix: "L",
    unit: "H",
    defaultValue: 1,
    twoTerminal: true,
    initUnit: "A",
  },
  [ELEMENT_TYPES.VOLTAGE_SOURCE]: {
    label: "Voltage Source",
    prefix: "V",
    unit: "V",
    defaultValue: 12,
    twoTerminal: true,
  },
  [ELEMENT_TYPES.CURRENT_SOURCE]: {
    label: "Current Source",
    prefix: "I",
    unit: "A",
    defaultValue: 2,
    twoTerminal: true,
  },
  [ELEMENT_TYPES.VCVS]: {
    label: "VCVS (Dep. V)",
    prefix: "E",
    unit: "V/V",
    defaultValue: 2,
    twoTerminal: true,
    ctrlType: "V",
  },
  [ELEMENT_TYPES.VCCS]: {
    label: "VCCS (Dep. I)",
    prefix: "G",
    unit: "A/V",
    defaultValue: 0.5,
    twoTerminal: true,
    ctrlType: "V",
  },
  [ELEMENT_TYPES.CCVS]: {
    label: "CCVS (Dep. V)",
    prefix: "H",
    unit: "V/A",
    defaultValue: 4,
    twoTerminal: true,
    ctrlType: "I",
  },
  [ELEMENT_TYPES.CCCS]: {
    label: "CCCS (Dep. I)",
    prefix: "F",
    unit: "A/A",
    defaultValue: 2,
    twoTerminal: true,
    ctrlType: "I",
  },
  [ELEMENT_TYPES.WIRE]: {
    label: "Wire",
    prefix: "W",
    unit: "",
    defaultValue: 0,
    twoTerminal: true,
  },
  [ELEMENT_TYPES.GROUND]: {
    label: "Ground (GND)",
    prefix: "GND",
    unit: "",
    defaultValue: 0,
    twoTerminal: false,
  },
};

export class CircuitModel {
  constructor(cols = 12, rows = 8) {
    this.cols = cols;
    this.rows = rows;
    this.components = [];
    this.counters = {
      R: 0,
      C: 0,
      L: 0,
      V: 0,
      I: 0,
      E: 0,
      G: 0,
      H: 0,
      F: 0,
      W: 0,
      GND: 0,
    };
  }

  generateId(type) {
    const prefix = ELEMENT_META[type].prefix;
    this.counters[prefix] = (this.counters[prefix] || 0) + 1;
    return `${prefix}${this.counters[prefix]}`;
  }

  addComponent({ type, p1, p2 = null, value = null, ctrlId = null, initValue = 0 }) {
    const meta = ELEMENT_META[type];
    if (!meta) throw new Error(`Unknown element type: ${type}`);

    // Prevent zero-length 2-terminal elements
    if (meta.twoTerminal && p1.x === p2.x && p1.y === p2.y) {
      return null;
    }

    // Prevent duplicate ground on the exact same grid point
    if (type === ELEMENT_TYPES.GROUND) {
      const exists = this.components.some(
        (c) => c.type === ELEMENT_TYPES.GROUND && c.p1.x === p1.x && c.p1.y === p1.y
      );
      if (exists) return null;
    }

    let resolvedCtrlId = ctrlId;
    if (DEPENDENT_TYPES.has(type) && !resolvedCtrlId) {
      const candidate = this.components.find(
        (c) =>
          c.type === ELEMENT_TYPES.RESISTOR ||
          c.type === ELEMENT_TYPES.VOLTAGE_SOURCE ||
          c.type === ELEMENT_TYPES.CURRENT_SOURCE
      );
      resolvedCtrlId = candidate ? candidate.id : null;
    }

    const component = {
      id: this.generateId(type),
      type,
      value: value !== null ? Number(value) : meta.defaultValue,
      initValue: DYNAMIC_TYPES.has(type) ? Number(initValue || 0) : 0,
      ctrlId: DEPENDENT_TYPES.has(type) ? resolvedCtrlId : null,
      p1: { x: p1.x, y: p1.y },
      p2: meta.twoTerminal ? { x: p2.x, y: p2.y } : null,
    };

    if (type !== ELEMENT_TYPES.WIRE && meta.twoTerminal) {
      this._splitWiresUnderComponent(p1, p2);
    }

    this.components.push(component);
    return component;
  }

  /**
   * Splits any existing collinear wire overlapping [p1, p2] so placing an element
   * on top of a wire does not short-circuit the new element.
   */
  _splitWiresUnderComponent(p1, p2) {
    const isHoriz = p1.y === p2.y;
    const isVert = p1.x === p2.x;
    if (!isHoriz && !isVert) return;

    const cMin = isHoriz ? Math.min(p1.x, p2.x) : Math.min(p1.y, p2.y);
    const cMax = isHoriz ? Math.max(p1.x, p2.x) : Math.max(p1.y, p2.y);
    const fixedCoord = isHoriz ? p1.y : p1.x;

    const newWires = [];
    this.components = this.components.filter((c) => {
      if (c.type !== ELEMENT_TYPES.WIRE) return true;
      if (isHoriz && c.p1.y === fixedCoord && c.p2.y === fixedCoord) {
        const wMin = Math.min(c.p1.x, c.p2.x);
        const wMax = Math.max(c.p1.x, c.p2.x);
        if (wMin < cMax && wMax > cMin) {
          if (wMin < cMin) {
            newWires.push({ p1: { x: wMin, y: fixedCoord }, p2: { x: cMin, y: fixedCoord } });
          }
          if (wMax > cMax) {
            newWires.push({ p1: { x: cMax, y: fixedCoord }, p2: { x: wMax, y: fixedCoord } });
          }
          return false;
        }
      } else if (isVert && c.p1.x === fixedCoord && c.p2.x === fixedCoord) {
        const wMin = Math.min(c.p1.y, c.p2.y);
        const wMax = Math.max(c.p1.y, c.p2.y);
        if (wMin < cMax && wMax > cMin) {
          if (wMin < cMin) {
            newWires.push({ p1: { x: fixedCoord, y: wMin }, p2: { x: fixedCoord, y: cMin } });
          }
          if (wMax > cMax) {
            newWires.push({ p1: { x: fixedCoord, y: cMax }, p2: { x: fixedCoord, y: wMax } });
          }
          return false;
        }
      }
      return true;
    });

    for (const nw of newWires) {
      this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: nw.p1, p2: nw.p2 });
    }
  }

  /**
   * Merges collinear adjacent wires that share an endpoint with no other components attached.
   */
  mergeCollinearWires() {
    let changed = true;
    while (changed) {
      changed = false;
      const pointCounts = new Map();
      const bump = (pt) => {
        const k = `${pt.x},${pt.y}`;
        pointCounts.set(k, (pointCounts.get(k) || 0) + 1);
      };
      for (const c of this.components) {
        bump(c.p1);
        if (c.p2) bump(c.p2);
      }

      const wires = this.components.filter((c) => c.type === ELEMENT_TYPES.WIRE);
      for (let i = 0; i < wires.length && !changed; i++) {
        for (let j = i + 1; j < wires.length && !changed; j++) {
          const w1 = wires[i];
          const w2 = wires[j];
          const isH1 = w1.p1.y === w1.p2.y;
          const isH2 = w2.p1.y === w2.p2.y;
          const isV1 = w1.p1.x === w1.p2.x;
          const isV2 = w2.p1.x === w2.p2.x;
          if (!((isH1 && isH2 && w1.p1.y === w2.p1.y) || (isV1 && isV2 && w1.p1.x === w2.p1.x))) {
            continue;
          }
          const pts1 = [`${w1.p1.x},${w1.p1.y}`, `${w1.p2.x},${w1.p2.y}`];
          const pts2 = [`${w2.p1.x},${w2.p1.y}`, `${w2.p2.x},${w2.p2.y}`];
          const shared = pts1.find((k) => pts2.includes(k));
          if (!shared || pointCounts.get(shared) !== 2) continue;

          const allPts = [w1.p1, w1.p2, w2.p1, w2.p2];
          if (isH1) {
            const minX = Math.min(...allPts.map((p) => p.x));
            const maxX = Math.max(...allPts.map((p) => p.x));
            w1.p1 = { x: minX, y: w1.p1.y };
            w1.p2 = { x: maxX, y: w1.p1.y };
          } else {
            const minY = Math.min(...allPts.map((p) => p.y));
            const maxY = Math.max(...allPts.map((p) => p.y));
            w1.p1 = { x: w1.p1.x, y: minY };
            w1.p2 = { x: w1.p1.x, y: maxY };
          }
          this.removeById(w2.id);
          changed = true;
        }
      }
    }
  }

  duplicateComponent(id) {
    const comp = this.getById(id);
    if (!comp) return null;
    const offsets = [
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
    ];
    for (const { dx, dy } of offsets) {
      const np1 = { x: comp.p1.x + dx, y: comp.p1.y + dy };
      const np2 = comp.p2 ? { x: comp.p2.x + dx, y: comp.p2.y + dy } : null;
      const inBounds = (pt) => pt.x >= 0 && pt.x < this.cols && pt.y >= 0 && pt.y < this.rows;
      if (inBounds(np1) && (!np2 || inBounds(np2))) {
        return this.addComponent({
          type: comp.type,
          p1: np1,
          p2: np2,
          value: comp.value,
          ctrlId: comp.ctrlId,
          initValue: comp.initValue,
        });
      }
    }
    return null;
  }

  updateInitValue(id, initVal) {
    const comp = this.getById(id);
    if (!comp || !DYNAMIC_TYPES.has(comp.type)) return false;
    const num = Number(initVal);
    if (Number.isNaN(num)) return false;
    comp.initValue = num;
    return true;
  }

  updateCtrlId(id, ctrlId) {
    const comp = this.getById(id);
    if (!comp || !DEPENDENT_TYPES.has(comp.type)) return false;
    comp.ctrlId = ctrlId || null;
    return true;
  }

  getById(id) {
    return this.components.find((c) => c.id === id) || null;
  }

  updateValue(id, newValue) {
    const comp = this.getById(id);
    if (!comp) return false;
    const num = parseEngineeringValue(newValue);
    if (Number.isNaN(num)) return false;
    comp.value = num;
    return true;
  }

  flipPolarity(id) {
    const comp = this.getById(id);
    if (!comp || !comp.p2) return false;
    const temp = comp.p1;
    comp.p1 = comp.p2;
    comp.p2 = temp;
    return true;
  }

  updateEndpoints(id, p1, p2) {
    const comp = this.getById(id);
    if (!comp) return false;
    if (comp.p2 && p1.x === p2.x && p1.y === p2.y) return false;
    comp.p1 = { x: p1.x, y: p1.y };
    if (comp.p2) {
      comp.p2 = { x: p2.x, y: p2.y };
    }
    return true;
  }

  rotateComponent(id) {
    const comp = this.getById(id);
    if (!comp || !comp.p2) return false;
    const dx = comp.p2.x - comp.p1.x;
    const dy = comp.p2.y - comp.p1.y;
    // Rotate 90 deg clockwise around p1: (dx, dy) -> (-dy, dx)
    let nx = comp.p1.x - dy;
    let ny = comp.p1.y + dx;
    if (nx < 0 || nx >= this.cols || ny < 0 || ny >= this.rows) {
      // Try counter-clockwise if out of bounds
      nx = comp.p1.x + dy;
      ny = comp.p1.y - dx;
    }
    if (nx < 0 || nx >= this.cols || ny < 0 || ny >= this.rows) {
      return false;
    }
    comp.p2 = { x: nx, y: ny };
    return true;
  }

  removeById(id) {
    const idx = this.components.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.components.splice(idx, 1);
    return true;
  }

  clear() {
    this.components = [];
    this.counters = { R: 0, C: 0, L: 0, V: 0, I: 0, E: 0, G: 0, H: 0, F: 0, W: 0, GND: 0 };
  }

  /**
   * Load a classic 2-mesh DC resistive circuit preset for quick testing.
   */
  loadTwoMeshPreset() {
    this.clear();
    // Left loop: V1 (12V) on left vertical, R1 (4Ω) top, R3 (6Ω) middle vertical
    // Right loop: R2 (2Ω) top, R4 (3Ω) right vertical, bottom rail wires + GND
    this.addComponent({ type: ELEMENT_TYPES.VOLTAGE_SOURCE, p1: { x: 2, y: 2 }, p2: { x: 2, y: 5 }, value: 12 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 2, y: 2 }, p2: { x: 5, y: 2 }, value: 4 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 5, y: 2 }, p2: { x: 5, y: 5 }, value: 6 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 5, y: 2 }, p2: { x: 8, y: 2 }, value: 2 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 8, y: 2 }, p2: { x: 8, y: 5 }, value: 3 });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 2, y: 5 }, p2: { x: 5, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 5, y: 5 }, p2: { x: 8, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.GROUND, p1: { x: 5, y: 5 } });
  }

  /**
   * Load a 3-mesh DC circuit with a shared current source (Supermesh demo).
   */
  loadThreeMeshSupermeshPreset() {
    this.clear();
    // Mesh 1 (left): x=1..4, y=2..5 | Mesh 2 (middle): x=4..7, y=2..5 | Mesh 3 (right): x=7..10, y=2..5
    this.addComponent({ type: ELEMENT_TYPES.VOLTAGE_SOURCE, p1: { x: 1, y: 2 }, p2: { x: 1, y: 5 }, value: 24 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 1, y: 2 }, p2: { x: 4, y: 2 }, value: 4 });
    // Shared current source between Mesh 1 and Mesh 2 (Supermesh!)
    this.addComponent({ type: ELEMENT_TYPES.CURRENT_SOURCE, p1: { x: 4, y: 5 }, p2: { x: 4, y: 2 }, value: 3 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 4, y: 2 }, p2: { x: 7, y: 2 }, value: 6 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 7, y: 2 }, p2: { x: 7, y: 5 }, value: 12 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 7, y: 2 }, p2: { x: 10, y: 2 }, value: 3 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 10, y: 2 }, p2: { x: 10, y: 5 }, value: 6 });

    // Bottom return rail
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 1, y: 5 }, p2: { x: 4, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 4, y: 5 }, p2: { x: 7, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 7, y: 5 }, p2: { x: 10, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.GROUND, p1: { x: 4, y: 5 } });
  }

  /**
   * Load a 2-mesh DC circuit with a dependent source (CCVS: H1 = 2 * I(R1)).
   */
  loadDependentSourcePreset() {
    this.clear();
    this.addComponent({ type: ELEMENT_TYPES.VOLTAGE_SOURCE, p1: { x: 2, y: 2 }, p2: { x: 2, y: 5 }, value: 16 });
    const r1 = this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 2, y: 2 }, p2: { x: 5, y: 2 }, value: 4 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 5, y: 2 }, p2: { x: 5, y: 5 }, value: 4 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 5, y: 2 }, p2: { x: 8, y: 2 }, value: 2 });
    this.addComponent({ type: ELEMENT_TYPES.CCVS, p1: { x: 8, y: 2 }, p2: { x: 8, y: 5 }, value: 2, ctrlId: r1.id });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 2, y: 5 }, p2: { x: 5, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 5, y: 5 }, p2: { x: 8, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.GROUND, p1: { x: 5, y: 5 } });
  }

  /**
   * Load a 1st-Order RC circuit (tau = 1s).
   */
  loadFirstOrderRCPreset() {
    this.clear();
    this.addComponent({ type: ELEMENT_TYPES.VOLTAGE_SOURCE, p1: { x: 3, y: 2 }, p2: { x: 3, y: 5 }, value: 12 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 3, y: 2 }, p2: { x: 7, y: 2 }, value: 10 });
    this.addComponent({ type: ELEMENT_TYPES.CAPACITOR, p1: { x: 7, y: 2 }, p2: { x: 7, y: 5 }, value: 0.1, initValue: 0 });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 3, y: 5 }, p2: { x: 7, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.GROUND, p1: { x: 5, y: 5 } });
  }

  /**
   * Load a 2nd-Order Series RLC circuit (underdamped response).
   */
  loadSecondOrderRLCPreset() {
    this.clear();
    this.addComponent({ type: ELEMENT_TYPES.VOLTAGE_SOURCE, p1: { x: 2, y: 2 }, p2: { x: 2, y: 5 }, value: 12 });
    this.addComponent({ type: ELEMENT_TYPES.RESISTOR, p1: { x: 2, y: 2 }, p2: { x: 5, y: 2 }, value: 2 });
    this.addComponent({ type: ELEMENT_TYPES.INDUCTOR, p1: { x: 5, y: 2 }, p2: { x: 8, y: 2 }, value: 1, initValue: 0 });
    this.addComponent({ type: ELEMENT_TYPES.CAPACITOR, p1: { x: 8, y: 2 }, p2: { x: 8, y: 5 }, value: 0.25, initValue: 0 });
    this.addComponent({ type: ELEMENT_TYPES.WIRE, p1: { x: 2, y: 5 }, p2: { x: 8, y: 5 } });
    this.addComponent({ type: ELEMENT_TYPES.GROUND, p1: { x: 5, y: 5 } });
  }
}
