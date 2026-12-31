# PROGRESS.md — JARVIS Spatial Studio

Statuses: `done` | `partial` | `not started`

## Phase 0 & 1 Summary (CAD Foundations & Bug Fixes)
- **Foundations (`F1–F5`, `S0`):** Command-based history (`src/scene/history.ts`), selective Zustand sync (`geometryRevision`), nested `THREE.Group` scene graph (`src/scene/sceneGraph.ts`), split viewport (`viewportEngine.ts` / `viewportPicking.ts` / `viewportOverlays.ts` / `tools.ts`), adopted OpenCascade B-Rep kernel (`replicad@1.2.2` + `replicad-opencascadejs@1.2.1` lazy Web Worker), schema v1→v2 migrations.
- **Bugs (`B1–B30`):** All 30 fixed with failing-test-first coverage (`src/tests/phase1-bugs.test.ts`).
- **Bug `B31`:** Unmirrored Left/Right handedness requires physical webcam verification.
- **UI Redesign (Phase 2) & CAD Features (Phase 3):** Calm light-first CAD workspace (`#F3F4F5` / `#D9DDE1` / `#1668C5` / `#E08A00`), dark toggle, IBM Plex Sans + tabular Mono, ViewCube, Model Tree, Properties, parametric Timeline, Sketch mode, STL/STEP I/O, Section View, Gesture Lab.
- **Pinch Note (`63c8747`):** Strict `2.0 cm` `worldLandmarks` gate was **rolled back after real webcam testing** showed live touches exceeded `2.0 cm`. Working `4fca90a` ratio pinch (`0.42` enter / `0.58` exit, Priority 1, `jarvis_spatial_calibration_v3`) is active. Live `3D cm` readout remains visible in the debug overlay.

## Complete 42-Gesture Audit Table

| # | Gesture ID | Type | Actual Application Action | Status | Known Conflicts / Notes | Manual Webcam Test |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `point` | pose | Move cursor & hover highlight | done | Clean | Required |
| 2 | `pinch` | continuous | Select, grab, place, draw (ratio `0.42/0.58`) | done | Priority 1 overlaps curled fist/pinky_up/call_sign in synth matrix | Verified working on user webcam (rollback `63c8747`) |
| 3 | `double_pinch` | motion | Activate `edit_mesh` mode | done | Clean (450 ms window) | Required |
| 4 | `pinch_middle` | pose | Open quick command / voice menu | done | Uses same ratio pinch | Required |
| 5 | `pinch_ring` | pose | Undo (`store.undo()`) | done | Uses same ratio pinch | Required |
| 6 | `pinch_little` | pose | Redo (`store.redo()`) | done | Uses same ratio pinch | Required |
| 7 | `fist` | pose | Grab / move body (also 3D `isFist` flag) | partial (real cam) | Under Priority-1 ratio pinch, index curl may trigger `pinch` | Required |
| 8 | `fist_twist` | motion | Rotate selection (`fist` + roll delta) | partial (real cam) | Same fist/pinch note | Required |
| 9 | `open_palm` | pose | Cancel active tool / release / finish stroke | done | Suppressed when both palms open | Required |
| 10 | `thumbs_up` | pose | Confirm pending destructive action / toast | done | Clean | Required |
| 11 | `thumbs_down` | pose | Reject preview / clear pending box or stroke | done | Clean | Required |
| 12 | `two_finger` | continuous | Pan pose (distinct from tripod `lock_selection`) | partial (wired in classifier) | Dedicated drag-pan delta pending hardware tuning | Required |
| 13 | `three_finger` | continuous | Orbit pose (distinct from tripod `lock_selection`) | partial (wired in classifier) | Dedicated drag-orbit delta pending hardware tuning | Required |
| 14 | `four_finger` | pose | Zoom to fit (`requestFocusSelected()`) | done | Clean | Required |
| 15 | `l_shape` | pose | Activate `measure_distance` tool | done | Clean | Required |
| 16 | `ok_sign` | pose | Toggle endpoint/vertex snapping | partial (real cam) | Priority-1 ratio pinch may match `pinch` first | Required |
| 17 | `pinky_up` | pose | Activate Sketch ribbon tab | partial (real cam) | Curled index may match ratio pinch | Required |
| 18 | `rock_sign` | pose | Toggle wireframe on selected object | done | Clean | Required |
| 19 | `call_sign` | pose | Open Voice / command search | partial (real cam) | Curled index may match ratio pinch | Required |
| 20 | `swipe_left` / `swipe_right` | motion | Previous / next tool in cycle | done | Suppressed when 2 hands open | Required |
| 21 | `swipe_up` / `swipe_down` | motion | Show / hide side panels | done | Suppressed when 2 hands open | Required |
| 22 | `circle_draw` | motion | Switch to Sketch + Circle tool | done | Clean (~300° winding check) | Required |
| 23 | `push_in` | motion | Press-pull inward (`extrudeSelected(-0.08)`) | done | Uses palm size growth rate | Required |
| 24 | `pull_out` | motion | Extrude outward (`extrudeSelected(+0.08)`) | done | Uses palm size shrink rate | Required |
| 25 | `two_hand_scale` | continuous | Scale selected object OR zoom camera (no selection) | done | Distinct from two-index zoom | Required |
| 26 | `two_hand_rotate` | continuous | Rotate selected object OR orbit camera | done | Distinct from two-index zoom | Required |
| 27 | `two_hand_pan` | continuous | Move selected object OR pan camera | done | Distinct from two-index zoom | Required |
| 28 | `both_palms_open` | pose | Reset view to isometric + refresh zoom % | done | Suppressed when palms sweep outward (`show_all_objects`) | Required |
| 29 | `both_fists_apart` | motion | Alias routed cleanly to `explodeAssembly()` | done | No duplicate explosion | Required |
| 30 | `both_l_frame` | pose | Box-select mode hint | done | Suppressed when one hand pulls back (`section_view_toggle`) | Required |
| 31 | `palms_together` | pose | Toggle visibility of selected object | done | Requires palm distance `< 0.16` | Required |
| 32 | `cross_index_delete` | pose | Delete selected (requires `thumbs_up` confirmation!) | done | Destructive confirmation enforced | Required |
| **33** | **`camera_zoom_in`** | **continuous** | **Zoom camera IN (two index tips closer)** | **done (synth)** | **Zero jump on arm; dead zone; never scales objects** | **Required** |
| **34** | **`camera_zoom_out`** | **continuous** | **Zoom camera OUT (two index tips apart)** | **done (synth)** | **Mutually exclusive with zoom in** | **Required** |
| **35** | **`explode_assembly`** | **motion** | **Explode selected group radially (1 undo tx)** | **done (synth)** | **Uses true 3D `isFist` flag; preserves exact transforms** | **Required** |
| **36** | **`reassemble_assembly`** | **motion** | **Reassemble exploded group to exact transforms (1 undo tx)** | **done (synth)** | **Context-gated to `assembly_explode`** | **Required** |
| **37** | **`duplicate_flick`** | **motion** | **Duplicate selection / full group on pinch-up-flick release** | **done (synth)** | **Normal drag never triggers** | **Required** |
| **38** | **`isolate_selection`** | **pose** | **Isolate selection; save visibility snapshot (1 undo tx)** | **done (synth)** | **Priority over 1-hand `open_palm`** | **Required** |
| **39** | **`show_all_objects`** | **motion** | **Restore saved visibility snapshot (or show all)** | **done (synth)** | **Requires outward reveal motion; distinct from `both_palms_open`** | **Required** |
| **40** | **`section_view_toggle`** | **motion** | **Toggle existing CAD cutting plane (preserves axis/offset)** | **done (synth)** | **Requires single-hand depth delta; distinct from `both_l_frame`** | **Required** |
| **41** | **`lock_selection`** | **pose** | **Toggle object lock state (store-enforced, 1 undo tx)** | **done (synth)** | **Tripod thumb-extended distinct from `three_finger` orbit** | **Required** |
| **42** | **`toggle_precision_grid`** | **motion** | **Toggle floor grid visibility only (preserves snaps)** | **done (synth)** | **Stationary wrist flip `facing` sign change** | **Required** |

## Live Camera Mode — Real-World Spatial Design

| Phase | Item | Status | Notes |
| --- | --- | --- | --- |
| Phase 0–1 | Full-screen `Live Camera` mode reusing `CameraManager` | done | `src/ui/LiveCameraWorkspace.tsx`, `Camera-first` / `Spatial studio`, seamless CAD round-trip |
| Phase 1 | Coordinate mapping single source of truth | done | `src/cameraMode/coordinateMap.ts` (`cover`/`contain`, mirror, aspect, hit-test corners/edges/center) |
| Phase 2 | Zero-dependency quad/rect/square detector + tracker | done (synth) / pending (real cam) | `src/vision/quadDetector.ts` + `src/vision/quadTracker.ts` (dual-polarity adaptive threshold, convex hull, CW corner ordering, IoU duplicate merge, temporal smoothing & stable IDs, debug overlay) |
| Phase 3 | Hand hover/pinch selection + corner/edge/center edits | done (synth/mouse) / pending (real cam) | Reuses existing MediaPipe tracker + ratio pinch (`0.42/0.58`); unstable detections blocked from selection |
| Phase 4 | Rectangle → real 3D profile & extrusion (`MAKE 3D`) | done | `src/cameraMode/profileTo3D.ts`; live translucent 3D extrusion preview, depth/bevel controls, `thumbs_up` confirm / `open_palm` cancel, creates real undoable `extrusion` object in `useSceneStore` |
| Phase 5 | Direct shape creation, snap indicators, measure & assemble | done | `rect`/`square`/`circle`/`ellipse`/`polygon`, corner/centre snaps, pixel vs calibrated measurements, Explode/Reassemble |
| Phase 6 | Planar homography & known-size calibration | done | `src/calibration/homography.ts` (8-DOF DLT), separate `jarvis_camera_plane_cal_v1` storage, honest `px` vs `cm (cal)` labels |
| Phase 7 | Settings, debug panel & graceful fallback | done | Raw/filtered/stable counts, CV/hand ms, FPS, resolution/device/mirror toggles, camera denied/unavailable recovery |

## Latest Verification
- `tsc --noEmit`: exit `0`
- `vitest run`: **11/11 test files, 80/80 tests passed** (`2.47s`; includes 9 Live Camera Mode CV/homography/mapping/3D tests, 13 new gesture & store undo/redo tests, 9 pinch/42-gesture tests, B-Rep kernel, STL round-trip)
- `vite build`: exit `0` (`9.72s`)
- Headless Chrome QA (`qa-live-camera.mjs`): `liveCamVisible: true`, `fallbackShown: true`, `drawerVisible: true`, `cadObjectsBefore: 3`, `cadObjectsAfter: 3`, `consoleErrors: []`
- Real physical webcam verification of paper/book/monitor rectangle detection, lighting sensitivity, corner dragging by hand, and Intel Iris Xe FPS benchmark remains pending manual testing in Chrome/Edge.
