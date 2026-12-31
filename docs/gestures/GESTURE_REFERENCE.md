# JARVIS Spatial Studio — 42-Gesture Reference Sheet

```mermaid
flowchart LR
  Cam["Local Webcam (MediaPipe 21-landmark)"] --> Feat["poseFeatures.ts (3D curl, palm normal, facing)"]
  Feat --> Eng["gestureEngine.ts (hysteresis, baselines, context gate)"]
  Eng -->|"Discrete events"| Exec["gestureActionExecutor.ts"]
  Eng -->|"Continuous zoom / 2-hand"| VP["viewportEngine.ts"]
  Exec --> Store["sceneStore.ts / cadStore.ts (undoable transactions)"]
  VP --> HUD["HUD pills + progress ring + Gesture Lab"]
```

## 10 New Spatial & Camera Gestures (Groups 8 & 9)

| # | ID | Pose & Motion | Action | Undoable |
| --- | --- | --- | --- | --- |
| 33 | `camera_zoom_in` | Both index fingers extended; move closer | Zoom camera IN (never scales objects) | N/A (view) |
| 34 | `camera_zoom_out` | Both index fingers extended; move apart | Zoom camera OUT (never scales objects) | N/A (view) |
| 35 | `explode_assembly` | Both fists; pull steadily apart | Explode selected group/assembly radially | Yes (1 tx) |
| 36 | `reassemble_assembly` | Both fists (while exploded); move together | Restore exact original transforms | Yes (1 tx) |
| 37 | `duplicate_flick` | Thumb–index pinch, brief hold, quick upward flick + release | Duplicate selection or full group hierarchy | Yes (1 tx) |
| 38 | `isolate_selection` | One hand points + other open palm held `360 ms` | Hide non-selected items; save visibility snapshot | Yes (1 tx) |
| 39 | `show_all_objects` | Both open palms moving outward apart | Restore saved visibility snapshot (or show all) | Yes (1 tx) |
| 40 | `section_view_toggle` | Both L-frames; pull one hand back in depth | Toggle existing CAD cutting plane (preserves axis/offset) | N/A (view) |
| 41 | `lock_selection` | Tripod (thumb + index + middle out; ring/little curled) held `340 ms` | Toggle object lock state (store-enforced) | Yes (1 tx) |
| 42 | `toggle_precision_grid` | Flat horizontal hand; flip palm-down ↔ palm-up | Toggle grid visibility only (preserves snaps) | N/A (view) |

## Physical Webcam Test Checklist
1. **Camera Zoom In / Out:** Hold both index fingers up; pause ~150 ms so baseline arms cleanly with zero jump. Bring tips closer to zoom IN, widen to zoom OUT. Confirm selected body scale does NOT change.
2. **Explode / Reassemble:** Group 2+ objects (`Group` in Model Tree), select the group, make two fists and pull apart → verify radial separation + `Exploded 1.6×` pill. Move both fists back together → verify exact restoration.
3. **Duplicate Flick:** Select an object, pinch briefly, drag slowly (must NOT duplicate), then pinch and flick sharply upward as you release → verify one offset copy created.
4. **Isolate / Show All:** Hide one unrelated object manually, select another, hold one index point + other open palm → verify non-selected hide and `Isolate mode` badge appears. Hold both open palms and sweep outward apart → verify previously hidden object stays hidden!
5. **Section View Toggle:** Hold two L-frames, keep one hand steady, pull the other straight back → verify cutting plane toggles on/off preserving axis & offset.
6. **Lock / Unlock:** Select an object, hold tripod (thumb+index+middle out, ring/little curled) → verify lock icon appears and Delete/Move fail; repeat tripod to unlock.
7. **Precision Grid Toggle:** Hold one flat hand steady in screen position and flip palm-down ↔ palm-up → verify floor grid toggles once without changing snap flags.
