# DC Circuit Solver (KVL & KCL)

An interactive web-based electrical circuit editor and solver for **DC resistive (order-0)** circuits, built with vanilla HTML, CSS, and JavaScript (SVG).

## Features
- **Interactive Grid Editor**: Place `Resistor`, `Voltage Source`, `Current Source`, **Dependent Sources** (`VCVS`, `VCCS`, `CCVS`, `CCCS`), `Wire`, and `Ground (GND)` on a `12×8` snap-to-grid SVG canvas. Edit values/gains, select controlling elements, flip source polarity, delete, and undo.
- **Netlist Extraction & Validation**: Uses Union-Find (including T-junction wire splitting) to identify electrical nodes (`N0`, `N1`, ...), and validates against missing ground, open circuits, zero resistance, invalid dependent-source references, and shorted voltage sources.
- **KCL Solver (Modified Nodal Analysis)**: Solves node voltages and voltage-source currents (including all 4 dependent source types), generating readable KCL equations and the `Ax = b` system matrix.
- **KVL Solver (Planar Mesh Analysis)**: Automatically extracts clockwise inner meshes via 2D planar face traversal, handles **Supermeshes** for independent and dependent current sources, and generates readable KVL equations and system matrix.
- **Cross-Verification**: Side-by-side branch comparison table confirming KCL and KVL yield identical branch currents, voltages, and power.
- **Built-in Presets**: 2-Mesh Basic, 3-Mesh Supermesh, and 2-Mesh Dependent Source (`CCVS`) circuits.

## Running Locally
Because the project uses ES Modules (`type="module"`), serve it over HTTP:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.
