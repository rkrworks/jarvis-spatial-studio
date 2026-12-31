import * as THREE from 'three';
import type { SnapMode, SnapResult, Vec3 } from '../types/spatial';
import { snapVec3, v3Dist } from '../geometry/math';

const SNAP_THRESHOLD_WORLD = 0.28;

/** Find the best snap point (grid, vertex, edge midpoint, or face centroid) near a world ray/hit point. */
export function resolveSnapPoint(
  hitPoint: Vec3,
  hitObject: THREE.Mesh | null,
  snapMode: SnapMode,
  gridStep: number,
): SnapResult {
  if (snapMode === 'none') {
    return { point: hitPoint, mode: 'none', objectId: null, label: 'Free' };
  }

  if (snapMode === 'grid' || !hitObject) {
    const snapped = snapVec3(hitPoint, gridStep);
    return { point: snapped, mode: 'grid', objectId: null, label: 'Grid' };
  }

  const geo = hitObject.geometry;
  const pos = geo.getAttribute('position');
  const idx = geo.getIndex();
  const objId = (hitObject.userData?.objectId as string) ?? null;

  if (!pos || pos.count < 3) {
    const snapped = snapVec3(hitPoint, gridStep);
    return { point: snapped, mode: 'grid', objectId: null, label: 'Grid' };
  }

  const mat = hitObject.matrixWorld;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  let bestPoint: Vec3 = hitPoint;
  let bestDist = SNAP_THRESHOLD_WORLD;
  let found = false;

  if (snapMode === 'vertex') {
    // Sample up to 600 vertices for smooth responsiveness on Iris Xe
    const step = Math.max(1, Math.floor(pos.count / 600));
    for (let i = 0; i < pos.count; i += step) {
      a.fromBufferAttribute(pos, i).applyMatrix4(mat);
      const p: Vec3 = [a.x, a.y, a.z];
      const d = v3Dist(hitPoint, p);
      if (d < bestDist) {
        bestDist = d;
        bestPoint = p;
        found = true;
      }
    }
    if (found) return { point: bestPoint, mode: 'vertex', objectId: objId, label: 'Vertex' };
  }

  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  const triStep = Math.max(1, Math.floor(triCount / 220));

  if (snapMode === 'edge') {
    for (let t = 0; t < triCount; t += triStep) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      const mids: Vec3[] = [
        [(a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5],
        [(b.x + c.x) * 0.5, (b.y + c.y) * 0.5, (b.z + c.z) * 0.5],
        [(c.x + a.x) * 0.5, (c.y + a.y) * 0.5, (c.z + a.z) * 0.5],
      ];
      for (const m of mids) {
        const d = v3Dist(hitPoint, m);
        if (d < bestDist) {
          bestDist = d;
          bestPoint = m;
          found = true;
        }
      }
    }
    if (found) return { point: bestPoint, mode: 'edge', objectId: objId, label: 'Edge Mid' };
  }

  if (snapMode === 'face') {
    for (let t = 0; t < triCount; t += triStep) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      const centroid: Vec3 = [
        (a.x + b.x + c.x) / 3,
        (a.y + b.y + c.y) / 3,
        (a.z + b.z + c.z) / 3,
      ];
      const d = v3Dist(hitPoint, centroid);
      if (d < bestDist) {
        bestDist = d;
        bestPoint = centroid;
        found = true;
      }
    }
    if (found) return { point: bestPoint, mode: 'face', objectId: objId, label: 'Face Ctr' };
  }

  return { point: hitPoint, mode: snapMode, objectId: objId, label: 'Surface' };
}
