# F5 — Geometry Kernel Decision Note

**Status:** Pending user approval before installing any WASM CAD kernel.  
**Context:** JARVIS Spatial Studio currently uses Three.js `BufferGeometry` + `three-bvh-csg` (triangle meshes). Triangle meshes cannot deliver true analytic B-Rep fillets, chamfers, shells, draft angles, exact edge/curve snapping, or STEP AP214/AP242 import/export.

## Options Evaluated

| Criterion | `replicad` + `replicad-opencascadejs` (recommended) | Raw `opencascade.js` | `manifold-3d` (mesh-only) |
| --- | --- | --- | --- |
| **True B-Rep solids & analytic edges/faces** | Yes (full OpenCascade kernel) | Yes | No (polygon mesh only) |
| **Fillets, chamfers, shell, draft, loft, sweep, revolve** | High-level CAD API built in | Low-level C++-style bindings (~10× boilerplate) | No true fillets/shells/draft |
| **STEP import/export & 2D HLR drawing projection** | Yes (`exportSTEP`, `importSTEP`, 2D blueprint projection) | Yes, manual plumbing | No STEP |
| **WASM bundle size (lazy-loaded in Web Worker)** | ~18–24 MB raw / **~5–7 MB Brotli** | ~25–35 MB raw / ~7–10 MB Brotli | ~0.5 MB raw |
| **Worker cold-start (Intel Iris Xe / 12 GB RAM)** | ~0.8–1.8 s once on first CAD operation (zero impact on initial paint) | ~1.2–2.5 s | ~0.1 s |
| **CSG boolean reliability** | Exact analytic B-Rep booleans | Exact analytic | Fast watertight mesh booleans |
| **API ergonomics in TypeScript** | Clean fluent TS API (`sketch().extrude().fillet()`) | Verbose manual `Handle_` disposal | Simple mesh API |
| **License** | MIT / LGPL-2.1 (OpenCascade) | LGPL-2.1 | Apache-2.0 |

## Performance & Memory Notes (Intel Iris Xe, 12 GB RAM)
- Initial viewport paint stays untouched because the WASM kernel runs inside a **dedicated Web Worker** (`src/kernel/cadWorker.ts`) loaded lazily on the first B-Rep operation (or in background idle time after the viewport is ready).
- Tessellated output (`positions`, `normals`, `indices`, `edgePolylines`, `faceIdMap`, `edgeIdMap`) is transferred back via zero-copy `ArrayBuffer` transferables and cached in Three.js keyed by `geometryRevision` (added in F2).
- Interactive orbit/pan/zoom/hand-tracking runs entirely on the main thread at 60 FPS with zero kernel calls during camera motion.
- Memory footprint: ~60–120 MB worker heap typical for medium mechanical assemblies — comfortable within 12 GB RAM.
- Long operations (multi-edge fillets, complex lofts, STEP import) report progress messages and support cancellation via worker abort/restart.

## Migration Architecture (Zero-Breaking-Change)
1. **Dual representation:** Add an optional `featureTree?: FeatureNode[]` and `brepHash?: string` on `SceneObjectData` (schema v3), keeping `params` + cached tessellation as fast fallback for existing v1/v2 scenes.
2. **Kernel facade (`src/kernel/geometryKernel.ts`):** Clean async RPC interface (`buildPart`, `boolean`, `fillet`, `chamfer`, `shell`, `revolve`, `sweep`, `loft`, `exportSTEP`, `importSTEP`, `project2D`).
3. **Fallback compatibility:** Legacy primitives (`box`, `sphere`, `cylinder`, `sketch`, `custom_mesh`) continue rendering identically on day one while parametric B-Rep features (`sketch2d`, `extrude`, `fillet`, `chamfer`, etc.) progressively execute in the worker.
4. **Hosting on Vercel:** Serve the WASM file from `public/cad/` (or CDN immutable asset with `Cache-Control: public, max-age=31536000, immutable`, matching `public/mediapipe/`). Note GitHub's 100 MB file limit is easily respected (~20 MB raw, or consider Git LFS / CDN if desired).

## Recommendation
Adopt **`replicad` + `replicad-opencascadejs`** inside a lazy-loaded Web Worker (`src/kernel/cadWorker.ts`), keeping `three-bvh-csg` temporarily for legacy `custom_mesh` compatibility until parametric solid features (Phase 2E–F) replace it.

### Decision needed from you
Please confirm whether you approve:
1. **Option A (Recommended):** Adopt `replicad` + `replicad-opencascadejs` in a lazy-loaded Web Worker (enables true fillets, chamfers, shells, drafts, analytic edges/faces, STEP import/export, and 2D drawing HLR projection).
2. **Option B:** Stick with mesh-only `manifold-3d` + `three-bvh-csg` (smaller bundle, fast booleans, but no true analytic fillets/chamfers or STEP files).
3. **Option C:** Use raw `opencascade.js` directly (maximum C++ API coverage, heavier maintenance).
