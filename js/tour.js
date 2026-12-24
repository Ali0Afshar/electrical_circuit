/**
 * Lightweight Spotlight Guided Tour for First-Time Visitors
 * Auto-runs once via localStorage and can be replayed anytime via the Tour button.
 */

const TOUR_STORAGE_KEY = "dc_circuit_tour_seen_v1";

const TOUR_STEPS = [
  {
    selector: "#preset-select",
    title: "1. Start with a Preset (or Build Fresh)",
    body: "Pick a ready-made 2-Mesh, 3-Mesh Supermesh, or Dependent Source circuit here to explore right away.",
  },
  {
    selector: ".toolbar-panel",
    title: "2. Place Components",
    body: "Drag & drop any element onto the grid, or click/drag between grid dots. Press R, V, I, W, or G for quick shortcuts.",
  },
  {
    selector: ".canvas-panel",
    title: "3. Edit & Move on the Grid",
    body: "Use Select mode (S) or double-click any element to change its value, drag to move it, or drag the blue dots to resize/rotate.",
  },
  {
    selector: "#validation-box",
    title: "4. Live Circuit Health Check",
    body: "Before solving, this panel checks for missing Ground (N0), open circuits, or shorted voltage sources.",
  },
  {
    selector: "#btn-solve",
    title: "5. Solve & Learn Step-by-Step",
    body: "Click Solve Circuit to run both KCL (Nodal) and KVL (Mesh) methods with animated step-by-step explanations!",
  },
];

export class GuidedTour {
  constructor() {
    this.stepIdx = 0;
    this.active = false;
    this.overlay = null;
    this.spotlight = null;
    this.tooltip = null;
    this._onResize = () => this._position();
    this._onKey = (e) => {
      if (!this.active) return;
      if (e.key === "Escape") this.close(true);
      else if (e.key === "ArrowRight") this.next();
      else if (e.key === "ArrowLeft") this.prev();
    };
  }

  shouldAutoStart() {
    try {
      return !localStorage.getItem(TOUR_STORAGE_KEY);
    } catch {
      return false;
    }
  }

  markSeen() {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {
      // Ignore storage errors
    }
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.stepIdx = 0;
    this._createDOM();
    window.addEventListener("resize", this._onResize);
    window.addEventListener("keydown", this._onKey);
    this._renderStep();
  }

  close(markAsSeen = true) {
    if (!this.active) return;
    this.active = false;
    if (markAsSeen) this.markSeen();
    window.removeEventListener("resize", this._onResize);
    window.removeEventListener("keydown", this._onKey);
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
  }

  next() {
    if (this.stepIdx < TOUR_STEPS.length - 1) {
      this.stepIdx++;
      this._renderStep();
    } else {
      this.close(true);
    }
  }

  prev() {
    if (this.stepIdx > 0) {
      this.stepIdx--;
      this._renderStep();
    }
  }

  _createDOM() {
    this.overlay = document.createElement("div");
    this.overlay.className = "tour-overlay";

    this.spotlight = document.createElement("div");
    this.spotlight.className = "tour-spotlight";

    this.tooltip = document.createElement("div");
    this.tooltip.className = "tour-tooltip";

    this.overlay.appendChild(this.spotlight);
    this.overlay.appendChild(this.tooltip);
    document.body.appendChild(this.overlay);
  }

  _renderStep() {
    const step = TOUR_STEPS[this.stepIdx];
    const isLast = this.stepIdx === TOUR_STEPS.length - 1;

    this.tooltip.innerHTML = `
      <div class="tour-header">
        <span class="tour-counter">Step ${this.stepIdx + 1} of ${TOUR_STEPS.length}</span>
        <button class="tour-skip" id="tour-skip-btn" title="Close tour">✕ Skip</button>
      </div>
      <h4>${step.title}</h4>
      <p>${step.body}</p>
      <div class="tour-actions">
        <button class="btn" id="tour-prev-btn" ${this.stepIdx === 0 ? "disabled" : ""}>← Back</button>
        <button class="btn primary" id="tour-next-btn">${isLast ? "Finish ✓" : "Next →"}</button>
      </div>
    `;

    this.tooltip.querySelector("#tour-skip-btn").addEventListener("click", () => this.close(true));
    this.tooltip.querySelector("#tour-prev-btn").addEventListener("click", () => this.prev());
    this.tooltip.querySelector("#tour-next-btn").addEventListener("click", () => this.next());

    this._position();
  }

  _position() {
    if (!this.active) return;
    const step = TOUR_STEPS[this.stepIdx];
    const target = document.querySelector(step.selector);
    if (!target) return;

    const rect = target.getBoundingClientRect();
    const pad = 6;

    this.spotlight.style.left = `${rect.left - pad}px`;
    this.spotlight.style.top = `${rect.top - pad}px`;
    this.spotlight.style.width = `${rect.width + pad * 2}px`;
    this.spotlight.style.height = `${rect.height + pad * 2}px`;

    // Position tooltip cleanly near the target without overflowing viewport
    const tw = 310;
    const th = this.tooltip.offsetHeight || 180;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left;
    let top = rect.bottom + 14;

    if (top + th > vh - 12) {
      // Try above or beside
      if (rect.top - th - 14 > 12) {
        top = rect.top - th - 14;
      } else {
        top = Math.max(12, Math.min(vh - th - 12, rect.top));
        left = rect.right + 14 < vw - tw - 12 ? rect.right + 14 : Math.max(12, rect.left - tw - 14);
      }
    }

    left = Math.max(12, Math.min(vw - tw - 12, left));
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${top}px`;
  }
}
