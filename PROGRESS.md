# PROGRESS.md — JARVIS Spatial Studio CAD-Grade Upgrade

Statuses: `done` | `partial` | `not started`

## Phase 0: Foundations

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| F1 | Command-based history (do, undo, merge, transactions) | done | `src/scene/history.ts`, gizmo/gesture single-step transactions |
| F2 | Selective rendering sync (`geometryRevision`, slice subs) | done | `subscribeWithSelector` + 9 targeted slices; zero `JSON.stringify` |
| F3 | Real scene graph (nested `THREE.Group`s + shared world matrix) | done | `src/scene/sceneGraph.ts` used by render, pick, metrics, CSG, export |
| F4 | Input state machine & split viewport architecture | done | Split into `viewportEngine.ts`, `viewportPicking.ts`, `viewportOverlays.ts`, `tools.ts` |
| F5 | Geometry kernel evaluation & prototype | partial | Design note in `docs/GEOMETRY_KERNEL_DESIGN.md`; testing `replicad` + `replicad-opencascadejs` prototype next |
| S0 | Schema versioning & migrations (v1 → v2) | done | `src/scene/migrations.ts` + strict import validator |

## Phase 1: Bug fixes (`B1–B31`)

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| B1 | OBJ export ignores transforms | done | `updateMatrixWorld(true)` + shared world matrices; test passing |
| B2 | Grid snap moves points off drawing plane | done | Snaps only 2 in-plane axes; test passing |
| B3 | Closed profiles / extrusions on YZ plane mirrored in Z | done | `[-dz, dy]` mapping verified via round-trip vertex test |
| B4 | Default extrusion profile off-centre (spawns below floor) | done | Centered profile + `initialYForKind`; test passing |
| B5 | Voice "set width" on sphere/cone/pyramid/torus applies as radius | done | Diameter mapping incl. torus tube & rotated 4-sided pyramid `√2`; test passing |
| B6 | Locked objects can be deleted / mutated | done | `isEffectivelyLocked` enforced across all store & command actions; test passing |
| B7 | Moving a group does not move its children | done | Real nested `THREE.Group` hierarchy + shared `computeWorldMatrixMap` |
| B8 | Duplicating a group creates an empty group | done | Recursive subtree clone with remapped IDs/`parentId`; test passing |
| B9 | Voice number-word parser | done | Compound parser ("forty five" → 45, "one hundred" → 100); test passing |
| B10 | Voice "scale by 2" / "150 percent" relative | done | Preposition-aware relative vs absolute; test passing |
| B11 | Voice "extrusion tool" returns `extrude` | done | Test passing |
| B12 | Voice mic `SpeechController` stale closure | done | `useCallback` + ref initialized before controller; mic stops on close |
| B13 | Dragging empty space clears selection / creates objects | done | Acts on `pointerup` only if moved `< 4px` |
| B14 | Number fields commit on every keystroke | done | `DraftNumberInput.tsx` commits on Enter/blur, cancels on Escape |
| B15 | Visibility, lock, colour, opacity, wireframe, rename, unit undoable | done | Wired with history commands & merge keys; test passing |
| B16 | Groups get no gizmo & clicking child selects root group | done | `getRootAncestorId` in `SelectTool` + gizmo attaches to group node |
| B17 | Default grid snap pulls surface measurement points off surface | done | Keeps exact surface hit when `hitObject` is present; test passing |
| B18 | True feature-edge snapping (no diagonals, full endpoint scan) | done | `extractFeatureEdges` cached per geometry position version |
| B19 | Edit mode shows feature edges & up to 800 handles | done | Uses `extractFeatureEdges(nonIdx, 25)` |
| B20 | Stale pinch state after two-hand gesture | done | Resets pinch state entering & leaving two-hand mode |
| B21 | Stopping camera clears hand cursor/grab/two-hand state | done | `engineRef.current.clearHandState()` |
| B22 | Pinch-grab / two-hand no-op clears redo | done | `HistoryManager.commitTransaction` skips no-ops |
| B23 | Box extrude shifts along local Y when rotated | done | Euler-rotated offset; test passing |
| B24 | Full import schema validation + React error boundary | done | `validateWorkspacePayload` + `AppErrorBoundary.tsx` |
| B25 | IndexedDB storage + visible save error + `beforeunload` flush | done | `src/scene/indexedDbStorage.ts` |
| B26 | Ortho projection switch & Focus zoom framing | done | Preserves frustum height & computes ortho zoom on Focus |
| B27 | Boolean validates exactly 2 watertight solid bodies | done | `isWatertightSolid` rejects planes/open sketches/open meshes; test passing |
| B28 | Primitives popover enters click/pinch-to-place tool | done | Matches popover hint |
| B29 | `geminiClient.ts` uses `gemini-3.8-flash` + `x-goog-api-key` header | done | Configurable model in `VoiceModal.tsx` |
| B30 | Command replies report failure accurately | done | All store ops return `{ ok, message }`; test passing |
| B31 | Verify unmirrored Left/Right handedness on real webcam | partial (blocked: no physical webcam in headless env) | **Manual test:** Disable Mirror webcam feed, raise real Left hand, confirm HUD shows `Left`. |

### Phase 1 Report
- Wrote failing tests first (`src/tests/phase1-bugs.test.ts` — 14/15 failed before fixes).
- Applied fixes across exporters, snapping, primitives, operations, command parser/executor, Gemini client, VoiceModal, DraftNumberInput, ErrorBoundary, IndexedDB storage, migrations, scene store, viewportEngine, tools, overlays, TopBar, ToolRail, and InspectorPanel.
- Result: `tsc --noEmit` exit `0`, **6/6 test files, 42/42 tests passed**, `vite build` exit `0`.

## Phase 2: Complete CAD UI Redesign
| Item | Status |
| --- | --- |
| Light default CAD palette (`#F3F4F5` / `#D9DDE1` / `#1F262D` / `#1668C5` / `#E08A00` / `#B3261E`) + Dark theme | not started |
| Self-hosted IBM Plex Sans + tabular numbers | not started |
| Remove particles, scan lines, glows, pulsing grid | not started |
| Resizable/collapsible Model tree, ViewCube, viewport, Properties, Timeline layout | not started |
| Static mock / screenshot saved in `docs/ui/` | not started |

## Phase 3: 10 CAD Features
| # | Feature | Status |
| --- | --- | --- |
| 1 | Sketch mode on any plane/face (line, rect, circle, arc, trim) | not started |
| 2 | Precise snapping & typed lengths/angles | not started |
| 3 | Press-pull & extrude (add/cut with live preview) | not started |
| 4 | Fillet & chamfer on selected edges (needs F5) | not started |
| 5 | Better selection (hover highlight, box select, body/face/edge filters) | not started |
| 6 | CAD navigation (ViewCube, standard views, zoom to cursor, zoom to fit, orbit pivot) | not started |
| 7 | Editable parametric timeline | not started |
| 8 | File exchange (STL import/export, STEP import/export) | not started |
| 9 | Section view with draggable cutting plane | not started |
| 10 | Reliable hand control (guided calibration & pre-commit feedback) | not started |
