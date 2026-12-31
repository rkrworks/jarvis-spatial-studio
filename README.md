# JARVIS Spatial Studio

Real-time holographic spatial computing workspace powered by ordinary laptop webcams, local MediaPipe two-hand tracking, gesture state machines, Three.js Fresnel rendering, CSG booleans, spatial 3D drawing, and precision measurements.

## Features
- **Local webcam hand tracking** — MediaPipe Tasks Vision `HandLandmarker` (all WASM and `hand_landmarker.task` assets bundled in `public/mediapipe/`). Webcam frames never leave your browser.
- **Gesture recognition engine** — Dedicated FSM with pinch hysteresis, dwell confirmation, cooldowns, swipe velocity, deliberate three-finger hold for undo, open palm release, closed fist grab, index point, two-finger pose, and two-hand spread/close scaling & rotation.
- **3D modeling & manipulation** — 10 primitive types (including gesture/drag box creation), `TransformControls` gizmos, `three-bvh-csg` boolean union/difference/intersection, mirror, 1-to-4 subdivide, extrude, combine/separate, group/ungroup, align/distribute, and vertex/edge/face editing.
- **Spatial 3D drawing** — Freehand strokes, polylines, Catmull-Rom curves, closed profiles, configurable `XY`/`XZ`/`YZ` drawing plane with depth offset, pause/resume, undo vertex, finish, and extrude to solid.
- **Measurements & engineering mode** — Point-to-point distance, angles, W/H/D, radius/diameter, perimeter, surface area, signed tetrahedron volume, grid/vertex/edge/face snapping, and `mm`/`cm`/`m`/`in` units (explicitly flagging uncalibrated scene units with `*`).
- **Voice & optional Gemini console** — Browser Web Speech API with offline text command fallback and optional text-only Gemini parsing validated strictly against a closed command schema.
- **Persistence & export** — Multi-workspace `localStorage` auto-save, JSON import/export, and GLB/OBJ mesh export.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in Chrome or Edge and click **Enable Cam** to grant webcam permission. Mouse and keyboard shortcuts work as a full fallback (`Q/G/R/S`, `B`, `D`, `E`, `M`, `A`, `F`, `V`, `I`, `Ctrl+Z/Y/D/S`).

## Verification

```bash
npm test       # Vitest unit tests (geometry, CSG, gestures, voice, store)
npm run build  # Strict TypeScript check + Vite production bundle
```

## Architecture
- `src/camera/` — `getUserMedia` lifecycle, device/resolution selection, mirroring.
- `src/tracking/` — MediaPipe `HandLandmarker` loader, One-Euro jitter filter, occlusion coasting.
- `src/gestures/` — Pure gesture pose classifier, dwell/hysteresis/cooldown FSM, calibration.
- `src/interaction/` — Snapping and typed command executor.
- `src/geometry/` — Primitives, math, measurements, CSG booleans, GLB/OBJ/JSON exporters.
- `src/rendering/` — Decoupled Three.js viewport, Fresnel shaders, glowing hand skeleton overlay.
- `src/scene/` — Zustand store, multi-workspace persistence, undo/redo stack.
- `src/voice/` — Speech API wrapper, deterministic parser, optional Gemini client.
- `src/extensions/` — Typed adapter contracts for future roadmap modules (physics, exploded views, architecture, circuits, imagine-to-geometry).
- `src/ui/` — Precision HUD panels.
