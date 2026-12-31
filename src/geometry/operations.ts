import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';
import type { MeshEditMode, SceneObjectData, Vec3 } from '../types/spatial';
import { buildGeometry, serializeBufferGeometry } from './primitives';
import { buildLocalMatrix, computeWorldMatrixMap } from '../scene/sceneGraph';
import { extractFeatureEdges } from '../interaction/snapping';

export type BooleanOp = 'union' | 'difference' | 'intersection';

/** Build a clean BufferGeometry baked into world space (non-indexed for CSG/safe editing). */
export function buildWorldGeometry(
  obj: SceneObjectData,
  allObjects?: ReadonlyArray<SceneObjectData>,
): THREE.BufferGeometry {
  const geo = buildGeometry(obj.kind, obj.params);
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  const matrix = allObjects
    ? computeWorldMatrixMap(allObjects).get(obj.id) ?? buildLocalMatrix(obj)
    : buildLocalMatrix(obj);
  nonIndexed.applyMatrix4(matrix);
  // Ensure consistent attribute set for CSG (position, normal, uv)
  if (!nonIndexed.getAttribute('normal')) {
    nonIndexed.computeVertexNormals();
  }
  if (!nonIndexed.getAttribute('uv')) {
    const count = nonIndexed.getAttribute('position').count;
    nonIndexed.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  nonIndexed.computeBoundingBox();
  nonIndexed.computeBoundingSphere();
  return nonIndexed;
}

/** Recenter a world-space geometry around its bounding box center and return new position + serialized mesh params. */
function recenterBakedGeometry(worldGeo: THREE.BufferGeometry): {
  position: Vec3;
  positions: number[];
  indices: number[];
} {
  worldGeo.computeBoundingBox();
  const center = new THREE.Vector3();
  if (worldGeo.boundingBox) {
    worldGeo.boundingBox.getCenter(center);
  }
  worldGeo.translate(-center.x, -center.y, -center.z);
  worldGeo.computeVertexNormals();
  const serialized = serializeBufferGeometry(worldGeo);
  return {
    position: [center.x, center.y, center.z],
    positions: serialized.positions,
    indices: serialized.indices,
  };
}

/** Perform real CSG boolean operation (union, difference, intersection) using three-bvh-csg. */
export function performBooleanCSG(
  objA: SceneObjectData,
  objB: SceneObjectData,
  operation: BooleanOp,
  allObjects?: ReadonlyArray<SceneObjectData>,
): { position: Vec3; positions: number[]; indices: number[] } {
  const geoA = buildWorldGeometry(objA, allObjects);
  const geoB = buildWorldGeometry(objB, allObjects);
  try {
    const brushA = new Brush(geoA);
    brushA.updateMatrixWorld();
    const brushB = new Brush(geoB);
    brushB.updateMatrixWorld();

    const evaluator = new Evaluator();
    evaluator.useGroups = false;
    const op =
      operation === 'union'
        ? ADDITION
        : operation === 'difference'
          ? SUBTRACTION
          : INTERSECTION;
    const result = evaluator.evaluate(brushA, brushB, op);
    const resultGeo = result.geometry;
    const pos = resultGeo.getAttribute('position');
    if (!pos || pos.count < 3) {
      throw new Error('Boolean operation produced empty geometry.');
    }
    const baked = recenterBakedGeometry(resultGeo);
    resultGeo.dispose();
    return baked;
  } finally {
    geoA.dispose();
    geoB.dispose();
  }
}

/** Mirror geometry along local X, Y, or Z axis with reversed triangle winding to keep outward normals. */
export function mirrorObjectGeometry(
  obj: SceneObjectData,
  axis: 'x' | 'y' | 'z',
): { positions: number[]; indices: number[] } {
  const geo = buildGeometry(obj.kind, obj.params);
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  const posAttr = nonIdx.getAttribute('position');
  const arr = Array.from(posAttr.array);
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i + axisIdx] = -arr[i + axisIdx];
  }
  // Flip each triangle's winding order (v0, v1, v2) -> (v0, v2, v1)
  for (let i = 0; i + 8 < arr.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const tmp = arr[i + 3 + k];
      arr[i + 3 + k] = arr[i + 6 + k];
      arr[i + 6 + k] = tmp;
    }
  }
  nonIdx.dispose();
  return { positions: arr, indices: [] };
}

/** 1-to-4 midpoint triangle subdivision (preserves exact surface while quadrupling face resolution). */
export function subdivideObjectGeometry(obj: SceneObjectData): { positions: number[]; indices: number[] } {
  const geo = buildGeometry(obj.kind, obj.params);
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  const pos = nonIdx.getAttribute('position');
  const src = pos.array;
  const maxTris = 8000; // Guard Intel Iris Xe memory & frame budget
  const triCount = Math.floor(src.length / 9);
  if (triCount > maxTris) {
    nonIdx.dispose();
    throw new Error(`Mesh already has ${triCount} triangles; subdivision capped for smooth performance.`);
  }
  const out: number[] = [];
  for (let i = 0; i < src.length; i += 9) {
    const ax = src[i], ay = src[i + 1], az = src[i + 2];
    const bx = src[i + 3], by = src[i + 4], bz = src[i + 5];
    const cx = src[i + 6], cy = src[i + 7], cz = src[i + 8];

    const abx = (ax + bx) * 0.5, aby = (ay + by) * 0.5, abz = (az + bz) * 0.5;
    const bcx = (bx + cx) * 0.5, bcy = (by + cy) * 0.5, bcz = (bz + cz) * 0.5;
    const cax = (cx + ax) * 0.5, cay = (cy + ay) * 0.5, caz = (cz + az) * 0.5;

    out.push(
      ax, ay, az, abx, aby, abz, cax, cay, caz,
      abx, aby, abz, bx, by, bz, bcx, bcy, bcz,
      cax, cay, caz, bcx, bcy, bcz, cx, cy, cz,
      abx, aby, abz, bcx, bcy, bcz, cax, cay, caz,
    );
  }
  nonIdx.dispose();
  return { positions: out, indices: [] };
}

/** Combine multiple scene objects in world space into one recentered custom_mesh. */
export function combineObjectsGeometry(
  objects: ReadonlyArray<SceneObjectData>,
  allObjects?: ReadonlyArray<SceneObjectData>,
): { position: Vec3; positions: number[]; indices: number[] } {
  const combined: number[] = [];
  for (const obj of objects) {
    if (obj.kind === 'group') continue;
    const worldGeo = buildWorldGeometry(obj, allObjects ?? objects);
    const pos = worldGeo.getAttribute('position');
    if (pos) {
      for (let i = 0; i < pos.array.length; i++) {
        combined.push(pos.array[i]);
      }
    }
    worldGeo.dispose();
  }
  if (combined.length < 9) {
    throw new Error('Select at least two mesh objects to combine.');
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(combined, 3));
  const baked = recenterBakedGeometry(merged);
  merged.dispose();
  return baked;
}

/** Separate disconnected triangle shells (by shared quantized vertex positions) into distinct objects. */
export function separateObjectGeometry(
  obj: SceneObjectData,
  allObjects?: ReadonlyArray<SceneObjectData>,
): Array<{ position: Vec3; positions: number[]; indices: number[] }> {
  const worldGeo = buildWorldGeometry(obj, allObjects);
  const pos = worldGeo.getAttribute('position');
  if (!pos || pos.count < 3) {
    worldGeo.dispose();
    return [];
  }
  const triCount = Math.floor(pos.count / 3);
  const arr = pos.array;
  const quantKey = (vIdx: number): string => {
    const i = vIdx * 3;
    return `${Math.round(arr[i] * 10000)}_${Math.round(arr[i + 1] * 10000)}_${Math.round(arr[i + 2] * 10000)}`;
  };

  // Map vertex key -> list of triangles containing it
  const vertToTris = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const key = quantKey(t * 3 + k);
      let list = vertToTris.get(key);
      if (!list) {
        list = [];
        vertToTris.set(key, list);
      }
      list.push(t);
    }
  }

  const visited = new Uint8Array(triCount);
  const components: number[][] = [];
  for (let t = 0; t < triCount; t++) {
    if (visited[t]) continue;
    const queue = [t];
    visited[t] = 1;
    const comp: number[] = [];
    while (queue.length > 0) {
      const curr = queue.pop()!;
      comp.push(curr);
      for (let k = 0; k < 3; k++) {
        const key = quantKey(curr * 3 + k);
        const neighbors = vertToTris.get(key);
        if (!neighbors) continue;
        for (const nt of neighbors) {
          if (!visited[nt]) {
            visited[nt] = 1;
            queue.push(nt);
          }
        }
      }
    }
    components.push(comp);
  }

  const results = components.map((tris) => {
    const compPositions: number[] = [];
    for (const t of tris) {
      const base = t * 9;
      for (let i = 0; i < 9; i++) {
        compPositions.push(arr[base + i]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(compPositions, 3));
    const baked = recenterBakedGeometry(g);
    g.dispose();
    return baked;
  });

  worldGeo.dispose();
  return results;
}

export interface SubElementHandle {
  index: number;
  centerLocal: Vec3;
  centerWorld: Vec3;
  /** Quantized indices into non-indexed BufferGeometry position array (vertex index, not float index). */
  vertexIndices: number[];
}

/** Extract editable vertices, edges, or faces from a SceneObjectData. */
export function extractSubElements(
  obj: SceneObjectData,
  mode: MeshEditMode,
  allObjects?: ReadonlyArray<SceneObjectData>,
): SubElementHandle[] {
  const geo = buildGeometry(obj.kind, obj.params);
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  const pos = nonIdx.getAttribute('position');
  if (!pos || pos.count < 3) {
    nonIdx.dispose();
    return [];
  }
  const arr = pos.array;
  const matrix = allObjects
    ? computeWorldMatrixMap(allObjects).get(obj.id) ?? buildLocalMatrix(obj)
    : buildLocalMatrix(obj);
  const tmp = new THREE.Vector3();
  const toWorld = (v: Vec3): Vec3 => {
    tmp.set(v[0], v[1], v[2]).applyMatrix4(matrix);
    return [tmp.x, tmp.y, tmp.z];
  };

  const q = (x: number, y: number, z: number) => `${Math.round(x * 10000)}_${Math.round(y * 10000)}_${Math.round(z * 10000)}`;

  // Group co-located vertices
  const vertClusters = new Map<string, { pos: Vec3; indices: number[] }>();
  for (let vi = 0; vi < pos.count; vi++) {
    const x = arr[vi * 3], y = arr[vi * 3 + 1], z = arr[vi * 3 + 2];
    const key = q(x, y, z);
    let cluster = vertClusters.get(key);
    if (!cluster) {
      cluster = { pos: [x, y, z], indices: [] };
      vertClusters.set(key, cluster);
    }
    cluster.indices.push(vi);
  }

  const out: SubElementHandle[] = [];
  if (mode === 'vertex') {
    let idx = 0;
    for (const c of vertClusters.values()) {
      out.push({
        index: idx++,
        centerLocal: c.pos,
        centerWorld: toWorld(c.pos),
        vertexIndices: c.indices,
      });
    }
  } else if (mode === 'edge') {
    // B19: Show TRUE feature edges (no coplanar triangle diagonals!)
    const featureEdges = extractFeatureEdges(nonIdx, 25);
    let idx = 0;
    for (const fe of featureEdges) {
      const ka = q(fe.a.x, fe.a.y, fe.a.z);
      const kb = q(fe.b.x, fe.b.y, fe.b.z);
      const ca = vertClusters.get(ka);
      const cb = vertClusters.get(kb);
      if (!ca || !cb) continue;
      const mid: Vec3 = [
        (ca.pos[0] + cb.pos[0]) * 0.5,
        (ca.pos[1] + cb.pos[1]) * 0.5,
        (ca.pos[2] + cb.pos[2]) * 0.5,
      ];
      out.push({
        index: idx++,
        centerLocal: mid,
        centerWorld: toWorld(mid),
        vertexIndices: [...ca.indices, ...cb.indices],
      });
    }
  } else {
    const triCount = Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const v0 = t * 3, v1 = t * 3 + 1, v2 = t * 3 + 2;
      const k0 = q(arr[v0 * 3], arr[v0 * 3 + 1], arr[v0 * 3 + 2]);
      const k1 = q(arr[v1 * 3], arr[v1 * 3 + 1], arr[v1 * 3 + 2]);
      const k2 = q(arr[v2 * 3], arr[v2 * 3 + 1], arr[v2 * 3 + 2]);
      const c0 = vertClusters.get(k0)!;
      const c1 = vertClusters.get(k1)!;
      const c2 = vertClusters.get(k2)!;
      const mid: Vec3 = [
        (c0.pos[0] + c1.pos[0] + c2.pos[0]) / 3,
        (c0.pos[1] + c1.pos[1] + c2.pos[1]) / 3,
        (c0.pos[2] + c1.pos[2] + c2.pos[2]) / 3,
      ];
      out.push({
        index: t,
        centerLocal: mid,
        centerWorld: toWorld(mid),
        vertexIndices: [...c0.indices, ...c1.indices, ...c2.indices],
      });
    }
  }

  nonIdx.dispose();
  return out;
}

/** Move selected sub-element vertices in local space (converts world delta into local delta). */
export function moveSubElementVertices(
  obj: SceneObjectData,
  vertexIndices: ReadonlyArray<number>,
  worldDelta: Vec3,
  allObjects?: ReadonlyArray<SceneObjectData>,
): { positions: number[]; indices: number[] } {
  const geo = buildGeometry(obj.kind, obj.params);
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  const pos = nonIdx.getAttribute('position');
  const arr = Array.from(pos.array);

  const worldMat = allObjects
    ? computeWorldMatrixMap(allObjects).get(obj.id) ?? buildLocalMatrix(obj)
    : buildLocalMatrix(obj);
  const rotScale = worldMat.clone().setPosition(0, 0, 0);
  const invMat = rotScale.invert();
  const localDelta = new THREE.Vector3(...worldDelta).applyMatrix4(invMat);

  const unique = new Set(vertexIndices);
  for (const vi of unique) {
    const base = vi * 3;
    if (base + 2 >= arr.length) continue;
    arr[base] += localDelta.x;
    arr[base + 1] += localDelta.y;
    arr[base + 2] += localDelta.z;
  }
  nonIdx.dispose();
  return { positions: arr, indices: [] };
}

/** Check whether a SceneObjectData represents a closed, watertight solid eligible for CSG booleans (B27). */
export function isWatertightSolid(obj: SceneObjectData): { ok: boolean; reason?: string } {
  if (obj.kind === 'group') {
    return { ok: false, reason: `"${obj.name}" is a group, not a solid body.` };
  }
  if (obj.kind === 'plane') {
    return { ok: false, reason: `"${obj.name}" is an open plane, not a closed solid.` };
  }
  if (obj.kind === 'sketch' && !obj.params.closed) {
    return { ok: false, reason: `"${obj.name}" is an open sketch stroke. Extrude or close it first.` };
  }
  if (obj.kind === 'custom_mesh') {
    const geo = buildGeometry(obj.kind, obj.params);
    const pos = geo.getAttribute('position');
    if (!pos || pos.count < 12) {
      geo.dispose();
      return { ok: false, reason: `"${obj.name}" has too few triangles to be a solid.` };
    }
    const idx = geo.getIndex();
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    const counts = new Map<string, number>();
    const q = (vi: number) =>
      `${Math.round(pos.getX(vi) * 10000)}_${Math.round(pos.getY(vi) * 10000)}_${Math.round(pos.getZ(vi) * 10000)}`;
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const pairs = [[q(i0), q(i1)], [q(i1), q(i2)], [q(i2), q(i0)]];
      for (const [ka, kb] of pairs) {
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    geo.dispose();
    for (const c of counts.values()) {
      if (c === 1) {
        return { ok: false, reason: `"${obj.name}" is non-watertight (has open boundary edges).` };
      }
    }
  }
  return { ok: true };
}

/** Extrude the selected object along its local Y (B23: respects object rotation!). */
export function extrudeObjectByDelta(
  obj: SceneObjectData,
  delta: number,
): Partial<SceneObjectData> {
  if (obj.kind === 'polygon' || obj.kind === 'extrusion') {
    const nextDepth = Math.max(0.05, (obj.params.extrudeDepth ?? 0.4) + delta);
    return {
      params: { ...obj.params, extrudeDepth: nextDepth },
    };
  }
  if (obj.kind === 'plane') {
    return {
      kind: 'box',
      params: {
        width: obj.params.planeWidth ?? 2,
        depth: obj.params.planeDepth ?? 2,
        height: Math.max(0.05, Math.abs(delta)),
      },
      position: [obj.position[0], obj.position[1] + delta * 0.5, obj.position[2]],
    };
  }
  if (obj.kind === 'box' || obj.kind === 'cylinder' || obj.kind === 'cone' || obj.kind === 'pyramid') {
    const prevH = obj.params.height ?? (obj.kind === 'box' ? 1 : 1.1);
    const nextH = Math.max(0.05, prevH + delta);
    const halfShift = (nextH - prevH) * 0.5;
    const localOffset = new THREE.Vector3(0, halfShift, 0).applyEuler(
      new THREE.Euler(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ'),
    );
    return {
      params: { ...obj.params, height: nextH },
      position: [
        obj.position[0] + localOffset.x,
        obj.position[1] + localOffset.y,
        obj.position[2] + localOffset.z,
      ],
    };
  }
  return {
    scale: [obj.scale[0], Math.max(0.1, obj.scale[1] + delta * 0.5), obj.scale[2]],
  };
}
