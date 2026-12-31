import * as THREE from 'three';
import type { DrawPlaneKind, SnapMode, SnapResult, Vec3 } from '../types/spatial';
import { snapScalar, snapVec3, v3Dist } from '../geometry/math';

const SNAP_THRESHOLD_WORLD = 0.28;

export interface FeatureEdge {
  a: THREE.Vector3;
  b: THREE.Vector3;
  midpoint: THREE.Vector3;
}

/**
 * Extract true geometric feature edges (ignoring coplanar triangle diagonals).
 * Returns local-space edges whose adjacent face normals differ by > angleThresholdDeg,
 * plus open boundary edges.
 */
export function extractFeatureEdges(
  geometry: THREE.BufferGeometry,
  angleThresholdDeg = 25,
): FeatureEdge[] {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 3) return [];

  const idx = geometry.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  const cosThresh = Math.cos((angleThresholdDeg * Math.PI) / 180);

  const q = (v: THREE.Vector3) =>
    `${Math.round(v.x * 10000)}_${Math.round(v.y * 10000)}_${Math.round(v.z * 10000)}`;

  interface EdgeRec {
    a: THREE.Vector3;
    b: THREE.Vector3;
    normals: THREE.Vector3[];
  }
  const edgeMap = new Map<string, EdgeRec>();

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    v0.fromBufferAttribute(pos, i0);
    v1.fromBufferAttribute(pos, i1);
    v2.fromBufferAttribute(pos, i2);
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();

    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [
      [v0, v1],
      [v1, v2],
      [v2, v0],
    ];
    for (const [pa, pb] of pairs) {
      const ka = q(pa);
      const kb = q(pb);
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      let rec = edgeMap.get(key);
      if (!rec) {
        rec = { a: pa.clone(), b: pb.clone(), normals: [] };
        edgeMap.set(key, rec);
      }
      rec.normals.push(n);
    }
  }

  const out: FeatureEdge[] = [];
  for (const rec of edgeMap.values()) {
    let keep = rec.normals.length === 1;
    if (!keep && rec.normals.length >= 2) {
      for (let i = 1; i < rec.normals.length; i++) {
        if (rec.normals[0].dot(rec.normals[i]) < cosThresh) {
          keep = true;
          break;
        }
      }
    }
    if (keep) {
      out.push({
        a: rec.a,
        b: rec.b,
        midpoint: new THREE.Vector3().addVectors(rec.a, rec.b).multiplyScalar(0.5),
      });
    }
  }
  return out;
}

const featureEdgeCache = new WeakMap<THREE.BufferGeometry, { version: number; edges: FeatureEdge[] }>();

function getCachedFeatureEdges(geo: THREE.BufferGeometry): FeatureEdge[] {
  const ver = (geo.getAttribute('position') as THREE.BufferAttribute | undefined)?.version ?? 0;
  const cached = featureEdgeCache.get(geo);
  if (cached && cached.version === ver) return cached.edges;
  const edges = extractFeatureEdges(geo, 25);
  featureEdgeCache.set(geo, { version: ver, edges });
  return edges;
}

/**
 * Find the best snap point near a world ray/hit point.
 * - B2: When `drawPlane` is supplied, grid snap modifies ONLY the two in-plane axes.
 * - B17: Grid snap never pulls surface mesh hits off the mesh surface.
 * - B18: Uses exact feature edges (no triangle diagonals) and full endpoint scan.
 */
export function resolveSnapPoint(
  hitPoint: Vec3,
  hitObject: THREE.Mesh | null,
  snapMode: SnapMode,
  gridStep: number,
  drawPlane?: DrawPlaneKind,
): SnapResult {
  if (snapMode === 'none') {
    return { point: hitPoint, mode: 'none', objectId: null, label: 'Free' };
  }

  if (snapMode === 'grid') {
    // B17: surface hits stay on the exact hit surface when grid snap is active.
    if (hitObject) {
      const objId = (hitObject.userData?.objectId as string) ?? null;
      return { point: hitPoint, mode: 'grid', objectId: objId, label: 'Surface' };
    }
    // B2: snap only the two in-plane axes on drawing planes.
    if (drawPlane === 'xy') {
      return {
        point: [snapScalar(hitPoint[0], gridStep), snapScalar(hitPoint[1], gridStep), hitPoint[2]],
        mode: 'grid',
        objectId: null,
        label: 'Grid',
      };
    }
    if (drawPlane === 'yz') {
      return {
        point: [hitPoint[0], snapScalar(hitPoint[1], gridStep), snapScalar(hitPoint[2], gridStep)],
        mode: 'grid',
        objectId: null,
        label: 'Grid',
      };
    }
    if (drawPlane === 'xz') {
      return {
        point: [snapScalar(hitPoint[0], gridStep), hitPoint[1], snapScalar(hitPoint[2], gridStep)],
        mode: 'grid',
        objectId: null,
        label: 'Grid',
      };
    }
    return { point: snapVec3(hitPoint, gridStep), mode: 'grid', objectId: null, label: 'Grid' };
  }

  if (!hitObject) {
    return { point: hitPoint, mode: snapMode, objectId: null, label: 'Free' };
  }

  const geo = hitObject.geometry;
  const pos = geo.getAttribute('position');
  const objId = (hitObject.userData?.objectId as string) ?? null;
  if (!pos || pos.count < 3) {
    return { point: hitPoint, mode: snapMode, objectId: objId, label: 'Surface' };
  }

  const mat = hitObject.matrixWorld;
  const featureEdges = getCachedFeatureEdges(geo);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  let bestPoint: Vec3 = hitPoint;
  let bestDist = SNAP_THRESHOLD_WORLD;
  let found = false;

  if (snapMode === 'vertex') {
    // True feature edge endpoints first (fast, exact, no subset skipping!)
    const seen = new Set<string>();
    for (const fe of featureEdges) {
      for (const lv of [fe.a, fe.b]) {
        const key = `${Math.round(lv.x * 10000)}_${Math.round(lv.y * 10000)}_${Math.round(lv.z * 10000)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tmpA.copy(lv).applyMatrix4(mat);
        const p: Vec3 = [tmpA.x, tmpA.y, tmpA.z];
        const d = v3Dist(hitPoint, p);
        if (d < bestDist) {
          bestDist = d;
          bestPoint = p;
          found = true;
        }
      }
    }
    // Fallback full scan if smooth mesh has no sharp feature edges
    if (!found && pos.count <= 25000) {
      for (let i = 0; i < pos.count; i++) {
        tmpA.fromBufferAttribute(pos, i).applyMatrix4(mat);
        const p: Vec3 = [tmpA.x, tmpA.y, tmpA.z];
        const d = v3Dist(hitPoint, p);
        if (d < bestDist) {
          bestDist = d;
          bestPoint = p;
          found = true;
        }
      }
    }
    if (found) return { point: bestPoint, mode: 'vertex', objectId: objId, label: 'Endpoint' };
  }

  if (snapMode === 'edge') {
    const seg = new THREE.Line3();
    const hitVec = new THREE.Vector3(hitPoint[0], hitPoint[1], hitPoint[2]);
    const closest = new THREE.Vector3();
    let bestLabel = 'Edge';
    for (const fe of featureEdges) {
      tmpA.copy(fe.a).applyMatrix4(mat);
      tmpB.copy(fe.b).applyMatrix4(mat);
      const mid: Vec3 = [
        (tmpA.x + tmpB.x) * 0.5,
        (tmpA.y + tmpB.y) * 0.5,
        (tmpA.z + tmpB.z) * 0.5,
      ];
      const dm = v3Dist(hitPoint, mid);
      if (dm < bestDist) {
        bestDist = dm;
        bestPoint = mid;
        bestLabel = 'Midpoint';
        found = true;
      }
      seg.set(tmpA, tmpB);
      seg.closestPointToPoint(hitVec, true, closest);
      const ds = closest.distanceTo(hitVec);
      if (ds < bestDist * 0.85) {
        bestDist = ds;
        bestPoint = [closest.x, closest.y, closest.z];
        bestLabel = 'On Edge';
        found = true;
      }
    }
    if (found) return { point: bestPoint, mode: 'edge', objectId: objId, label: bestLabel };
  }

  if (snapMode === 'face') {
    const idx = geo.getIndex();
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    const tmpC = new THREE.Vector3();
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      tmpA.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      tmpB.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      tmpC.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      const c: Vec3 = [
        (tmpA.x + tmpB.x + tmpC.x) / 3,
        (tmpA.y + tmpB.y + tmpC.y) / 3,
        (tmpA.z + tmpB.z + tmpC.z) / 3,
      ];
      const d = v3Dist(hitPoint, c);
      if (d < bestDist) {
        bestDist = d;
        bestPoint = c;
        found = true;
      }
    }
    if (found) return { point: bestPoint, mode: 'face', objectId: objId, label: 'Face Ctr' };
  }

  return { point: hitPoint, mode: snapMode, objectId: objId, label: 'Surface' };
}
