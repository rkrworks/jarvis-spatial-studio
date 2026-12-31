# BUILD_STATUS.md — JARVIS Spatial Studio

## Module Architecture
- `src/camera/` — `getUserMedia` lifecycle, mirroring, device selection, resolution switching, permission/unavailable/disconnect handling.
- `src/tracking/` — Local MediaPipe `HandLandmarker` (WASM + `hand_landmarker.task` in `public/mediapipe/`), One-Euro filter, responsive ratio pinch (`0.42/0.58`, `v3`) with live 3D `worldLandmarks` cm diagnostics (`src/tracking/pinchDetector.ts`).
- `src/gestures/` — Unified 42-gesture system:
  - `poseFeatures.ts` — Shared 3D feature extractor (curl angles, palm normal, facing, spread, true `isFist`, tip gaps).
  - `gestureCatalog.ts` — Complete 42-gesture registry (32 existing + 10 new, tutorial groups 1–9).
  - `gestureEngine.ts` — Clear-winner scoring, hysteresis, baselines, dwell/cooldown, context gating (`idle`, `selecting`, `dragging`, `sketching`, `measuring`, `section_view`, `assembly_explode`), destructive confirmation.
  - `gestureActionExecutor.ts` — Centralized gesture-to-action dispatcher wiring all 42 gestures to `sceneStore`, `cadStore`, and `viewportEngine`.
  - `syntheticClips.ts` — Multi-angle synthetic hand generator & confusion matrix runner.
- `src/kernel/` — OpenCascade B-Rep Web Worker (`replicad@1.2.2` + `replicad-opencascadejs@1.2.1`, STEP import/export, true fillets & chamfers).
- `src/geometry/` — Primitives, CSG booleans (`three-bvh-csg`), binary/ASCII STL I/O, mirror/subdivide/extrude, measurements, GLB/OBJ/JSON exporters.
- `src/rendering/` — Split CAD viewport (`viewportEngine.ts`, `viewportPicking.ts`, `viewportOverlays.ts`, `tools.ts`, `cadMaterials.ts`, `handOverlay.ts`).
- `src/scene/` — Command-based history (`history.ts`), nested scene graph (`sceneGraph.ts`), migrations (`migrations.ts`), IndexedDB persistence (`indexedDbStorage.ts`), Zustand stores (`sceneStore.ts`, `cadStore.ts`) with reversible `explodeAssembly`, `reassembleAssembly`, `isolateSelection`, `showAllObjects`, `toggleLockSelected`, `toggleGridVisibility`.
- `src/ui/` — Calm light/dark CAD interface (`CadTopBar`, `ModelTreePanel`, `PropertiesPanel`, `TimelineBar`, `ViewCube`, `FloatingToolStrip`, `SketchOverlayCanvas`, `MovableCameraPip`, `GestureLabModal` with SVG `GestureDiagram`, `VoiceModal`, `SettingsModal`).

## Verification & Physical Acceptance Notes
- All synthetic gesture recognisers, store undo/redo transactions, B-Rep kernel operations, STL round-trips, and UI builds are automated via Vitest and Vite.
- Because headless environments have no physical webcam, **all 10 new gestures and the updated gesture-to-action wiring require manual webcam verification** in Chrome/Edge. See `docs/gestures/GESTURE_REFERENCE.md` for step-by-step physical test instructions.
- On the user's real webcam, the working ratio pinch (`0.42 / 0.58`) was restored (`63c8747`) after the strict `2.0 cm` `worldLandmarks` gate blocked real touches.
