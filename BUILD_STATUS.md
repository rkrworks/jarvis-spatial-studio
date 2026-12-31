# BUILD_STATUS.md — JARVIS Spatial Studio

Last updated: initial full implementation pass.

## Module Architecture
- `src/camera/` — `getUserMedia` lifecycle, mirroring, device selection, resolution switching, permission/unavailable/disconnect handling.
- `src/tracking/` — MediaPipe Tasks Vision `HandLandmarker` (local WASM + local `hand_landmarker.task` in `public/mediapipe/`), One-Euro jitter filter, 21-landmark derivations, brief occlusion coasting.
- `src/gestures/` — Dedicated FSM with pinch hysteresis, dwell confirmation, cooldowns, swipe velocity, deliberate three-finger hold, two-hand scale/translate/rotate, calibration settings.
- `src/interaction/` — Grid/vertex/edge/face snapping and typed command executor.
- `src/geometry/` — Primitives (10 types), CSG booleans (`three-bvh-csg`), mirror, 1-to-4 subdivide, extrude, combine/separate, vertex/edge/face editing, exact surface area/signed volume/angles/distances, unit conversion (`mm/cm/m/in`), GLB/OBJ/JSON exporters.
- `src/rendering/` — Decoupled vanilla Three.js viewport (Fresnel hologram shader, fading floor grid, axes, restrained particles, Perspective/Orthographic cameras, `OrbitControls`, `TransformControls`, adaptive pixel ratio, live glowing hand skeleton overlay).
- `src/scene/` — Zustand store with multi-workspace persistence (`localStorage`), undo/redo history stack (capped at 60), align/distribute, group/ungroup.
- `src/voice/` — Web Speech API wrapper + deterministic parser + optional text-only Gemini fallback validated via `validateSafeCommand()`.
- `src/extensions/` — Typed adapter interfaces for future roadmap features (not yet active in UI).
- `src/ui/` — Anti-slop precision HUD following `design-taste-frontend` system tokens, keyboard accessibility, and responsive breakpoints.

## Phase Checklist
- [x] Phase 1: Project foundation, design tokens, and working 3D viewport (being verified in build + headless browser)
- [x] Phase 2: Webcam access, local MediaPipe WASM/model bundle, and live two-hand skeleton overlay (hardware webcam requires user permission check)
- [x] Phase 3: Gesture recognition engine, dwell/hysteresis/cooldown FSM, calibration screen, mouse & keyboard fallback
- [x] Phase 4: Primitive creation (10 types), interactive box creation, gizmos, mirror/subdivide/extrude/combine/separate, CSG booleans, group/ungroup, align/distribute, vertex/edge/face editing
- [x] Phase 5: Spatial 3D drawing (freehand, polyline, curve, closed profile), configurable plane & depth offset, pause/undo/finish/extrude/cancel
- [x] Phase 6: Measurement tools (distance, angle, W/H/D, radius/diameter, perimeter, surface area, signed volume, centroid, bbox), snapping, calibrated vs uncalibrated unit clarity, Creative/Engineering mode
- [x] Phase 7: Voice commands (Web Speech API + fallback text console) & optional text-only Gemini interpreter with closed-schema validation
- [x] Phase 8: Final TypeScript build, Vitest suite (20/20 passed incl. CSG booleans), headless Chrome QA across 1440/1024/768/390 (0 console errors, 0 failed requests, persistence verified), visual & responsive polish fixes applied

## Live Physical Acceptance Notes
Automated headless Chrome verified: initial 3D Fresnel viewport render, command console (`Create a cube`, `Set its width to 20 cm`, `Rotate it 45 degrees`, `Show the volume`), freehand 3D spatial drawing stroke, click-to-click distance measurement with floating projected label (`143.61 cm*`), primitives popover, Settings & Help modals, camera permission/unavailable graceful fallback, `localStorage` save & full reload persistence (5/5 objects retained), and zero overflow/overlap at 1440/1024/768/390.

Because headless Chrome has no physical webcam or human hands, **physical two-hand webcam gesture testing** (granting camera permission, seeing live 21-landmark skeletons over your hands, pinching to create/move/rotate/scale a box, and drawing by air finger) must be performed by you in Chrome/Edge at `http://localhost:5173/`. All MediaPipe WASM and `hand_landmarker.task` files are bundled locally in `public/mediapipe/`.
