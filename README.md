# JARVIS Spatial Studio

CAD-grade 3D spatial modelling studio powered by React 19, TypeScript, Three.js 0.180, OpenCascade B-Rep (`replicad`), `three-bvh-csg`, Zustand, and 100% local MediaPipe two-hand tracking.

## Key Capabilities
- **Local webcam hand tracking** — MediaPipe Tasks Vision `HandLandmarker` runs locally in WebAssembly/WebGL (`public/mediapipe/`). Webcam frames never leave your browser.
- **42-gesture unified engine** — 32 core CAD gestures + 10 new spatial & camera gestures with hysteresis, dwell, cooldowns, context gating, destructive confirmation (`thumbs_up`), remapping, and Gesture Lab (`Gestures` button).
- **Real OpenCascade B-Rep kernel** — Lazy Web Worker (`cadWorker.ts`) for parametric solids, fillets, chamfers, and STEP AP214 import/export alongside binary/ASCII STL, OBJ, GLB, and JSON.
- **Calm CAD Workspace** — Light default (`#F3F4F5` / `#D9DDE1` / `#1668C5` / `#E08A00`) + Dark theme, self-hosted IBM Plex Sans & tabular Mono, ViewCube, resizable Model Tree & Properties, parametric Timeline, 2D Sketch overlay, and Section cutting plane.
- **Voice & command search** — Web Speech API with offline parser and optional validated text-only Gemini fallback (`gemini-3.8-flash`).

## 10 New Hand Gestures
See [docs/gestures/GESTURE_REFERENCE.md](docs/gestures/GESTURE_REFERENCE.md) for diagrams and physical webcam test steps:
1. `camera_zoom_in` — Both index fingers move closer (zoom camera IN)
2. `camera_zoom_out` — Both index fingers move apart (zoom camera OUT)
3. `explode_assembly` — Both fists pull apart (explode selected group, 1 undo tx)
4. `reassemble_assembly` — Both fists move together while exploded (restore exact transforms)
5. `duplicate_flick` — Pinch briefly, then flick sharply upward as you release
6. `isolate_selection` — One index point + other open palm held
7. `show_all_objects` — Both open palms sweep outward apart (restores exact visibility snapshot)
8. `section_view_toggle` — Both L-frames; pull one hand back in depth
9. `lock_selection` — Tripod (thumb + index + middle out; ring/little curled) held
10. `toggle_precision_grid` — Flat horizontal hand flips palm-down ↔ palm-up

## Local Development & Verification

```bash
npm install
npm run dev     # http://localhost:5173/
npm test        # Vitest unit & integration tests
npm run build   # Strict tsc --noEmit + Vite production build
```

Keyboard fallback: `Q/G/R/S` (Select/Move/Rotate/Scale), `1/2/3/4` (Top/Front/Right/Iso), `B` (Box), `D` (Draw), `M/A` (Measure), `X` (Section), `F` (Focus), `V` (Search/Voice), `Ctrl+Z/Y/D/S`, `Esc`.
