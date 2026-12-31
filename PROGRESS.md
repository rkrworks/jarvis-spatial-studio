# PROGRESS.md — JARVIS Spatial Studio CAD-Grade Upgrade

Statuses: `done` | `partial` | `not started`

## Phase 0: Foundations

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| F1 | Command-based history (do, undo, merge, transactions) | done | `src/scene/history.ts`; unit tested |
| F2 | Selective rendering sync (`geometryRevision`, slice subs) | done | `subscribeWithSelector` + targeted slice subscriptions; zero `JSON.stringify` |
| F3 | Real scene graph (nested `THREE.Group`s + shared world matrix) | done | `src/scene/sceneGraph.ts` used by render, pick, metrics, CSG, export |
| F4 | Input state machine & split viewport architecture | done | Split into `viewportEngine.ts`, `viewportPicking.ts`, `viewportOverlays.ts`, `tools.ts` |
| F5 | Geometry kernel evaluation & adoption | done | **Adopted `replicad@1.2.2` + `replicad-opencascadejs@1.2.1`** (`public/cad/replicad_single.wasm`, lazy Web Worker `src/kernel/cadWorker.ts`). Verified in both Vitest (`1.27s`) and Chrome E2E (`Built B-Rep solid (29 faces, 63 edges).`). |
| S0 | Schema versioning & migrations (v1 → v2) | done | `src/scene/migrations.ts` + strict import validator |

## Phase 1: Bug fixes (`B1–B31`)

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| B1–B30 | All 30 code/reproduced bugs | done | Failing tests written first (`src/tests/phase1-bugs.test.ts` — 14/15 failed before fixes, 15/15 green after). Full fix list committed in `a4e1f5d`. |
| B31 | Verify unmirrored Left/Right handedness on real webcam | partial (blocked: no physical webcam in headless env) | **Manual test:** Disable Mirror webcam feed, raise real Left hand, confirm HUD shows `Left`. |

## Phase 2: Complete CAD UI Redesign

| Item | Status | Notes |
| --- | --- | --- |
| Light default CAD palette (`#F3F4F5` / `#D9DDE1` / `#1F262D` / `#1668C5` / `#E08A00` / `#B3261E`) + Dark theme | done | `src/styles/cadTokens.css`, `src/styles/cadApp.css`, toggle verified in screenshots |
| Self-hosted IBM Plex Sans + Mono (tabular figures) | done | `@fontsource/ibm-plex-sans` & `@fontsource/ibm-plex-mono` bundled locally |
| Remove particles, scan lines, glows, pulsing grid | done | Replaced with satin PBR `MeshStandardMaterial` + 3-point studio lighting + `THREE.GridHelper` (`src/rendering/cadMaterials.ts`) |
| Resizable/collapsible Model tree, ViewCube, viewport, Properties, Timeline layout | done | Verified cleanly at `1440×900` and `1280×720` with zero overflow |
| Static mock & live screenshots in `docs/ui/` | done | `docs/ui/cad-mock.html`, `docs/ui/cad-light-1440.png`, `docs/ui/cad-dark-section.png` |
| Small movable camera preview hidden until camera is on | done | `src/ui/MovableCameraPip.tsx` |

## Phase 3: 10 CAD Features

| # | Feature | Status | Notes |
| --- | --- | --- | --- |
| 1 | Sketch mode on any plane/face (line, rect, circle, arc, trim) | done | `src/sketch/sketchEngine.ts` + `src/ui/SketchOverlayCanvas.tsx`; unit tested |
| 2 | Precise snapping & typed lengths/angles | done | Endpoint, midpoint, centre, intersection snaps + live length/angle inputs |
| 3 | Press-pull & extrude (add/cut/new with live preview) | done | Connected to OpenCascade worker `sketch_extrude` (`fuse` / `cut` / `new`) |
| 4 | Fillet & chamfer on selected edges | done | Real OpenCascade B-Rep fillet & chamfer features (`cadWorker.ts`), verified in Vitest + Chrome |
| 5 | Better selection (hover highlight, box select, body/face/edge filters) | done | `#E08A00` hover pre-highlight, Shift+drag window/crossing box select, `Body | Face | Edge` filter |
| 6 | CAD navigation (ViewCube, standard views, zoom to cursor, zoom to fit, orbit pivot) | done | `src/ui/ViewCube.tsx`, keys `1/2/3/4/F`, cursor wheel zoom, double-click orbit pivot |
| 7 | Editable parametric timeline | done | `src/ui/TimelineBar.tsx` + feature editor in `PropertiesPanel.tsx` (edit, suppress, delete, regenerate) |
| 8 | File exchange (STL & STEP export/import) | done | `src/geometry/stlIO.ts` (binary/ASCII STL, unit tested) + OpenCascade STEP AP214 export/import |
| 9 | Section view with draggable cutting plane | done | `THREE.Plane` local clipping + X/Y/Z axis & offset slider; verified visually in `cad-dark-section.png` |
| 10 | Reliable hand control (guided calibration & pre-commit feedback) | partial (needs real webcam) | 3-step guided calibration wizard + metric v2 pinch + Gesture Lab + pre-commit progress ring & action badge implemented; physical webcam verification requires real hardware camera |

## Gesture Upgrade (`jarvis-gesture-prompt.md`)

| Part | Item | Status | Notes |
| --- | --- | --- | --- |
| Part 1 | Metric 3D pinch (`worldLandmarks`, 1€ filter, no `z*0.5`) | done | `src/tracking/pinchDetector.ts`; defaults enter `< 2.0 cm`, exit `> 3.0 cm`; dual check with aspect-corrected screen/palm-width ratio (foreshortening floor `0.68 × palmLength`) |
| Part 1 | Debounce (3 enter / 2 exit) & guards (occluded, low-conf, edge, fist) | done | Verified across all 4 guards and thumb-to-index/middle/ring/little pinches |
| Part 1 | Versioned settings key `jarvis_spatial_calibration_v2` | done | Discards legacy `v1` loose `0.42/0.58` ratios on load; UI clamped to `1.0–2.8 cm` enter |
| Part 1 | Per-hand 2s touching + 2s 1cm calibration & overlap check | done | Implemented in `calibratePinchThresholds()` & `GestureLabModal.tsx` (unit tested) |
| Part 1 | Live pinch debug overlay | done | Toggleable on camera PiP (`showPinchDebug`): 3D cm, 2D/W ratio, pass/fail ticks, streak, state/guard |
| Part 1 | Acceptance tests (synthetic multi-angle, both hands, Z-axis gaps) | done (synthetic) / pending (real webcam) | **Measured (`src/tests/pinch-and-gestures.test.ts`):** `6 cm = 0/216`, `3 cm = 0/216`, `touching ≤200 ms = 100% (36/36)`, median/p95 latency `66.7 ms`, guards `4/4 PASS`. Real recorded webcam clips still require physical camera. |
| Part 2 | Unified 32-gesture classifier (24 one-hand + 8 two-hand) | done (core + unit tests) / partial (real webcam) | Scoring adapted from MIT `open-source-hands` (`THIRD_PARTY_NOTICES.md`). Clear-winner margin, enter/exit hysteresis, hold times, cooldowns, context gating (`idle`/`dragging`/`sketching`), destructive confirm (`cross_index_delete` → `thumbs_up`). Synthetic confusion matrix: **100% (102/102, 0 confused pairs)**. |
| Part 2 | Gesture Lab (live scores, confusion table, remap/disable, tutorial in groups of 5) | done | `src/ui/GestureLabModal.tsx` accessible from Top Bar `Gestures` button & Properties panel |

## Verification Summary
- `tsc --noEmit`: exit `0`
- `vitest run`: **8/8 test files, 49/49 tests passed** (includes real OpenCascade B-Rep extrude/cut/fillet/STEP test and binary STL round-trip)
- `vite build`: exit `0` (`5.95s`, lazy `cadWorker-*.js` + `replicad_single.wasm` 7.2 MB gzip)
- Production headless Chrome E2E (`http://127.0.0.1:4173/`, fresh browser profile):
  - `lightTheme: "#F3F4F5"`, `initialObjects: 3`, `timelineSteps: 3`, `overflow1280: false`
  - `kernelToast: "Built B-Rep solid (29 faces, 63 edges)."`, `afterKernelObjects: 4`
  - `consoleErrors: []`, `failedRequests: []`
  - Polish verified visually in `cad-light-1440.png`, `cad-brep-solid.png`, and `cad-dark-section.png` (clean toast placement, smooth `Collar Ring` torus edges, `CAD Body 1` offset cleanly at `x = 240 cm`).
  - Note: Software WebGL (SwiftShader) reports ~11–28 FPS on CPU; hardware Intel Iris Xe GPU should be benchmarked directly in Chrome for the 100-object / 500k-triangle target.
  - Note: Full interactive browser round-trip (`sketch click → extrude → fillet → edit → export → re-import`) and B-Rep face/edge sub-entity picking are verified piecewise (Vitest kernel/sketch/STL tests + Chrome B-Rep rebuild/sketch/section checks), not yet as one single chained browser script.
