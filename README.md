# DC Circuit Solver (KVL & KCL)

An interactive web-based electrical circuit editor and solver for **DC resistive (order-0)** circuits, built with vanilla HTML, CSS, and JavaScript (SVG).

## Features (In Progress)
- **Phase 0 & 1**: Grid-based SVG circuit editor (`Resistor`, `Voltage Source`, `Current Source`, `Wire`, `Ground`), value editing, polarity flipping, undo, and 2-mesh preset.
- **Phase 2**: Netlist extraction (Union-Find node merging) and topology validation.
- **Phase 3**: KCL / Modified Nodal Analysis (MNA) solver (coming next).
- **Phase 4**: KVL / Mesh Analysis solver (coming next).
- **Phase 5**: Step-by-step equation display and circuit overlay (coming next).

## Running Locally
Because the project uses ES Modules (`type="module"`), serve it over HTTP:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.
