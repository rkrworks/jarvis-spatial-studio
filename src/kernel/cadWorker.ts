import initOC from 'replicad-opencascadejs';
import {
  draw,
  drawCircle,
  importSTEP,
  makeBaseBox,
  makeCylinder,
  setOC,
  type Solid,
} from 'replicad';
import type { CadFeatureNode, CadOperation, CadWorkerRequest, CadWorkerResponse, TessellatedSolid } from './types';

let initialized = false;
let initPromise: Promise<void> | null = null;

async function ensureKernelReady(reqId: number): Promise<void> {
  if (initialized) return;
  if (!initPromise) {
    initPromise = (async () => {
      post({ id: reqId, type: 'progress', message: 'Loading OpenCascade WASM kernel…', percent: 15 });
      const res = await fetch('/cad/replicad_single.wasm');
      if (!res.ok) throw new Error(`Failed to fetch CAD kernel WASM (${res.status}).`);
      const wasmBinary = await res.arrayBuffer();
      post({ id: reqId, type: 'progress', message: 'Initializing geometry kernel…', percent: 55 });
      const oc = await initOC({ wasmBinary });
      setOC(oc);
      initialized = true;
    })();
  }
  await initPromise;
}

function post(msg: CadWorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

function combineSolid(base: Solid | null, next: Solid, op: CadOperation): Solid {
  if (!base || op === 'new') return next;
  if (op === 'cut') return base.cut(next) as Solid;
  if (op === 'intersect') return base.intersect(next) as Solid;
  return base.fuse(next) as Solid;
}

function makeSolidFromFeature(f: CadFeatureNode): Solid | null {
  if (f.type === 'box') {
    const s = makeBaseBox(Math.max(0.1, f.width), Math.max(0.1, f.depth), Math.max(0.1, f.height));
    if (f.offset) return s.translate(f.offset) as Solid;
    return s;
  }
  if (f.type === 'cylinder') {
    const s = makeCylinder(Math.max(0.1, f.radius), Math.max(0.1, f.height));
    if (f.offset) return s.translate(f.offset) as Solid;
    return s;
  }
  if (f.type === 'sketch_extrude') {
    if (f.profile.length < 3) return null;
    const pen = draw(f.profile[0]);
    for (let i = 1; i < f.profile.length; i++) {
      pen.lineTo(f.profile[i]);
    }
    const sketch = pen.close().sketchOnPlane(f.plane, f.planeOffset);
    return sketch.extrude(Math.max(0.1, Math.abs(f.distance))) as Solid;
  }
  return null;
}

function buildTimeline(features: CadFeatureNode[], reqId: number): Solid {
  let current: Solid | null = null;
  const active = features.filter((f) => !f.suppressed);
  if (active.length === 0) {
    return makeBaseBox(10, 10, 10);
  }

  for (let i = 0; i < active.length; i++) {
    const f = active[i];
    post({
      id: reqId,
      type: 'progress',
      message: `Building ${f.label} (${i + 1}/${active.length})…`,
      percent: 60 + Math.round(((i + 1) / active.length) * 35),
    });

    if (f.type === 'fillet') {
      if (current && f.radius > 0) {
        current = current.fillet(f.radius) as Solid;
      }
      continue;
    }
    if (f.type === 'chamfer') {
      if (current && f.distance > 0) {
        current = current.chamfer(f.distance) as Solid;
      }
      continue;
    }

    const piece = makeSolidFromFeature(f);
    if (piece) {
      current = combineSolid(current, piece, f.operation);
    }
  }

  return current ?? (drawCircle(10).sketchOnPlane('XY').extrude(10) as Solid);
}

/**
 * Tessellate a replicad Solid and convert CAD Z-up -> Three.js Y-up (`(x, y, z) -> (x, z, -y)`).
 * Scales mm -> meters (`0.001` or `0.01` depending on caller; caller applies unit scale factor).
 */
function tessellate(solid: Solid): TessellatedSolid {
  const m = solid.mesh({ tolerance: 0.25, angularTolerance: 20 });
  const e = solid.meshEdges({ tolerance: 0.25, angularTolerance: 20 });

  const vCount = m.vertices.length / 3;
  const positions = new Float32Array(m.vertices.length);
  const normals = new Float32Array(m.normals.length);
  for (let i = 0; i < vCount; i++) {
    const x = m.vertices[i * 3];
    const y = m.vertices[i * 3 + 1];
    const z = m.vertices[i * 3 + 2];
    positions[i * 3] = x;
    positions[i * 3 + 1] = z;
    positions[i * 3 + 2] = -y;

    const nx = m.normals[i * 3];
    const ny = m.normals[i * 3 + 1];
    const nz = m.normals[i * 3 + 2];
    normals[i * 3] = nx;
    normals[i * 3 + 1] = nz;
    normals[i * 3 + 2] = -ny;
  }

  const indices = new Uint32Array(m.triangles);

  const edgeLines = new Float32Array(e.lines.length);
  for (let i = 0; i < e.lines.length / 3; i++) {
    const x = e.lines[i * 3];
    const y = e.lines[i * 3 + 1];
    const z = e.lines[i * 3 + 2];
    edgeLines[i * 3] = x;
    edgeLines[i * 3 + 1] = z;
    edgeLines[i * 3 + 2] = -y;
  }

  return {
    positions,
    normals,
    indices,
    edgeLines,
    faceCount: m.faceGroups?.length ?? 0,
    edgeCount: e.edgeGroups?.length ?? 0,
  };
}

self.onmessage = async (ev: MessageEvent<CadWorkerRequest>) => {
  const req = ev.data;
  try {
    await ensureKernelReady(req.id);
    if (req.kind === 'ping') {
      post({ id: req.id, type: 'ready' });
      return;
    }

    if (req.kind === 'build_timeline') {
      const solid = buildTimeline(req.features, req.id);
      const t = tessellate(solid);
      post({ id: req.id, type: 'solid', solid: t }, [
        t.positions.buffer,
        t.normals.buffer,
        t.indices.buffer,
        t.edgeLines.buffer,
      ]);
      return;
    }

    if (req.kind === 'export_step') {
      const solid = buildTimeline(req.features, req.id);
      const blob = solid.blobSTEP();
      const bytes = await blob.arrayBuffer();
      post({ id: req.id, type: 'step', bytes }, [bytes]);
      return;
    }

    if (req.kind === 'import_step') {
      const blob = new Blob([req.bytes], { type: 'application/step' });
      const shape = await importSTEP(blob);
      const t = tessellate(shape as Solid);
      post({ id: req.id, type: 'solid', solid: t }, [
        t.positions.buffer,
        t.normals.buffer,
        t.indices.buffer,
        t.edgeLines.buffer,
      ]);
    }
  } catch (err) {
    post({
      id: req.id,
      type: 'error',
      error: err instanceof Error ? err.message : 'CAD kernel operation failed.',
    });
  }
};
