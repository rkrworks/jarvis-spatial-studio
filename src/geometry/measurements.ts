import * as THREE from 'three';
import type { ObjectMetrics, SceneObjectData, Vec3 } from '../types/spatial';
import { buildGeometry } from './primitives';
import { buildLocalMatrix, computeWorldMatrixMap } from '../scene/sceneGraph';
import { polygonPerimeter2D, polylineLength, v3Cross, v3Dot, v3Len, v3Sub } from './math';

/** Compute exact surface area and signed tetrahedron volume of a transformed BufferGeometry. */
export function computeGeometrySurfaceAndVolume(
  geometry: THREE.BufferGeometry,
  matrixWorld?: THREE.Matrix4,
): { surfaceArea: number; volume: number; triangleCount: number } {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 3) {
    return { surfaceArea: 0, volume: 0, triangleCount: 0 };
  }
  const index = geometry.getIndex();
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let surfaceArea = 0;
  let signedVolume = 0;

  for (let i = 0; i < triCount; i++) {
    const i0 = index ? index.getX(i * 3) : i * 3;
    const i1 = index ? index.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = index ? index.getX(i * 3 + 2) : i * 3 + 2;

    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);

    if (matrixWorld) {
      a.applyMatrix4(matrixWorld);
      b.applyMatrix4(matrixWorld);
      c.applyMatrix4(matrixWorld);
    }

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    surfaceArea += cross.length() * 0.5;

    // Signed volume of tetrahedron (0, a, b, c) = dot(a, cross(b, c)) / 6
    const bx = b.y * c.z - b.z * c.y;
    const by = b.z * c.x - b.x * c.z;
    const bz = b.x * c.y - b.y * c.x;
    signedVolume += (a.x * bx + a.y * by + a.z * bz) / 6;
  }

  return {
    surfaceArea,
    volume: Math.abs(signedVolume),
    triangleCount: triCount,
  };
}

/** Pure array-based version useful for unit tests without WebGL. */
export function computeRawMeshMetrics(
  positions: ReadonlyArray<number>,
  indices?: ReadonlyArray<number>,
): { surfaceArea: number; volume: number; triangleCount: number } {
  const triCount = Math.floor((indices ? indices.length : positions.length / 3) / 3);
  let surfaceArea = 0;
  let signedVolume = 0;

  for (let i = 0; i < triCount; i++) {
    const i0 = indices ? indices[i * 3] : i * 3;
    const i1 = indices ? indices[i * 3 + 1] : i * 3 + 1;
    const i2 = indices ? indices[i * 3 + 2] : i * 3 + 2;

    const a: Vec3 = [positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]];
    const b: Vec3 = [positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]];
    const c: Vec3 = [positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]];

    const cross = v3Cross(v3Sub(b, a), v3Sub(c, a));
    surfaceArea += v3Len(cross) * 0.5;
    signedVolume += v3Dot(a, v3Cross(b, c)) / 6;
  }

  return { surfaceArea, volume: Math.abs(signedVolume), triangleCount: triCount };
}

/** Compute full mathematical metrics for a SceneObjectData (using shared scene-graph world matrix). */
export function computeObjectMetrics(
  obj: SceneObjectData,
  allObjects?: ReadonlyArray<SceneObjectData>,
): ObjectMetrics {
  if (obj.kind === 'group') {
    return {
      width: 0,
      height: 0,
      depth: 0,
      radius: null,
      diameter: null,
      perimeter: null,
      surfaceArea: 0,
      volume: 0,
      centroid: [...obj.position],
      boundingMin: [...obj.position],
      boundingMax: [...obj.position],
      vertexCount: 0,
      triangleCount: 0,
    };
  }

  const geo = buildGeometry(obj.kind, obj.params);
  const matrix = allObjects
    ? computeWorldMatrixMap(allObjects).get(obj.id) ?? buildLocalMatrix(obj)
    : buildLocalMatrix(obj);
  const box = new THREE.Box3();
  const posAttr = geo.getAttribute('position');
  const tmp = new THREE.Vector3();
  if (posAttr) {
    for (let i = 0; i < posAttr.count; i++) {
      tmp.fromBufferAttribute(posAttr, i).applyMatrix4(matrix);
      box.expandByPoint(tmp);
    }
  } else {
    box.set(new THREE.Vector3(...obj.position), new THREE.Vector3(...obj.position));
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const { surfaceArea, volume, triangleCount } = computeGeometrySurfaceAndVolume(geo, matrix);
  const avgXZScale = (Math.abs(obj.scale[0]) + Math.abs(obj.scale[2])) * 0.5;
  let radius: number | null = null;
  let diameter: number | null = null;
  let perimeter: number | null = null;

  if (obj.kind === 'sphere') {
    radius = (obj.params.radius ?? 0.55) * ((Math.abs(obj.scale[0]) + Math.abs(obj.scale[1]) + Math.abs(obj.scale[2])) / 3);
    diameter = radius * 2;
    perimeter = 2 * Math.PI * radius;
  } else if (obj.kind === 'cylinder') {
    const r = ((obj.params.radiusTop ?? obj.params.radius ?? 0.45) + (obj.params.radiusBottom ?? obj.params.radius ?? 0.45)) * 0.5;
    radius = r * avgXZScale;
    diameter = radius * 2;
    perimeter = 2 * Math.PI * radius;
  } else if (obj.kind === 'cone' || obj.kind === 'pyramid') {
    radius = (obj.params.radius ?? 0.5) * avgXZScale;
    diameter = radius * 2;
    perimeter = obj.kind === 'cone'
      ? 2 * Math.PI * radius
      : 2 * (obj.params.sides ?? 4) * radius * Math.sin(Math.PI / (obj.params.sides ?? 4));
  } else if (obj.kind === 'torus') {
    radius = (obj.params.radius ?? 0.55) * avgXZScale;
    diameter = radius * 2;
    perimeter = 2 * Math.PI * radius;
  } else if (obj.kind === 'box') {
    const w = (obj.params.width ?? 1) * Math.abs(obj.scale[0]);
    const d = (obj.params.depth ?? 1) * Math.abs(obj.scale[2]);
    perimeter = 2 * (w + d);
  } else if (obj.kind === 'plane') {
    const w = (obj.params.planeWidth ?? 2) * Math.abs(obj.scale[0]);
    const d = (obj.params.planeDepth ?? 2) * Math.abs(obj.scale[2]);
    perimeter = 2 * (w + d);
  } else if (obj.kind === 'polygon' || obj.kind === 'extrusion') {
    if (obj.params.profile && obj.params.profile.length >= 3) {
      perimeter = polygonPerimeter2D(obj.params.profile) * avgXZScale;
    }
  } else if (obj.kind === 'sketch' && obj.params.strokePoints) {
    perimeter = polylineLength(obj.params.strokePoints, Boolean(obj.params.closed)) * avgXZScale;
  }

  const vertexCount = posAttr ? posAttr.count : 0;
  geo.dispose();

  return {
    width: size.x,
    height: size.y,
    depth: size.z,
    radius,
    diameter,
    perimeter,
    surfaceArea,
    volume: obj.kind === 'plane' ? 0 : volume,
    centroid: [center.x, center.y, center.z],
    boundingMin: [box.min.x, box.min.y, box.min.z],
    boundingMax: [box.max.x, box.max.y, box.max.z],
    vertexCount,
    triangleCount,
  };
}
