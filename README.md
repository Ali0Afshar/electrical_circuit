# DC Circuit Solver (KVL & KCL)

An interactive web-based electrical circuit editor and solver for **DC resistive (order-0)** circuits, built with vanilla HTML, CSS, and JavaScript (SVG).

## Features
- **Interactive Grid Editor**: Place `Resistor`, `Voltage Source`, `Current Source`, `Wire`, and `Ground (GND)` on a `12×8` snap-to-grid SVG canvas. Edit values, flip source polarity, delete, and undo.
- **Netlist Extraction & Validation**: Uses Union-Find (including T-junction wire splitting) to identify electrical nodes (`N0`, `N1`, ...), and validates against missing ground, open circuits, zero resistance, and shorted voltage sources.
- **KCL Solver (Modified Nodal Analysis)**: Solves node voltages and voltage-source currents, generating readable KCL equations and the `Ax = b` system matrix.
- **KVL Solver (Planar Mesh Analysis)**: Automatically extracts clockwise inner meshes via 2D planar face traversal, handles **Supermeshes** for shared current sources, and generates readable KVL equations and system matrix.
- **Cross-Verification**: Side-by-side branch comparison table confirming KCL and KVL yield identical branch currents, voltages, and power.
- **Built-in Presets**: 2-Mesh Basic circuit and 3-Mesh Supermesh circuit.

## Running Locally
Because the project uses ES Modules (`type="module"`), serve it over HTTP:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.
