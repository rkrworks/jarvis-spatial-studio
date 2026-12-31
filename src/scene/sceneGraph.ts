import * as THREE from 'three';
import type { SceneObjectData, Vec3 } from '../types/spatial';

/**
 * Shared scene-graph math module (F3).
 * Single source of truth for local/world transforms used by rendering,
 * picking, metrics, CSG booleans, operations, and exporters.
 */

export function buildLocalMatrix(obj: Pick<SceneObjectData, 'position' | 'rotation' | 'scale'>): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(obj.position[0], obj.position[1], obj.position[2]),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ'),
    ),
    new THREE.Vector3(obj.scale[0], obj.scale[1], obj.scale[2]),
  );
}

/**
 * Compute world matrices for every object in the scene graph via parent chaining.
 * Guards against dangling or cyclic `parentId` links safely.
 */
export function computeWorldMatrixMap(
  objects: ReadonlyArray<SceneObjectData>,
): Map<string, THREE.Matrix4> {
  const byId = new Map<string, SceneObjectData>();
  for (const obj of objects) {
    byId.set(obj.id, obj);
  }

  const worldMap = new Map<string, THREE.Matrix4>();
  const visiting = new Set<string>();

  const resolve = (id: string): THREE.Matrix4 => {
    const cached = worldMap.get(id);
    if (cached) return cached;

    const obj = byId.get(id);
    if (!obj) {
      return new THREE.Matrix4();
    }

    // Cycle guard
    if (visiting.has(id)) {
      const local = buildLocalMatrix(obj);
      worldMap.set(id, local);
      return local;
    }

    visiting.add(id);
    const local = buildLocalMatrix(obj);
    let world: THREE.Matrix4;
    if (obj.parentId && byId.has(obj.parentId)) {
      const parentWorld = resolve(obj.parentId);
      world = new THREE.Matrix4().multiplyMatrices(parentWorld, local);
    } else {
      world = local;
    }
    visiting.delete(id);
    worldMap.set(id, world);
    return world;
  };

  for (const obj of objects) {
    resolve(obj.id);
  }

  return worldMap;
}

export function getObjectWorldMatrix(
  objects: ReadonlyArray<SceneObjectData>,
  objectId: string,
): THREE.Matrix4 {
  return computeWorldMatrixMap(objects).get(objectId) ?? new THREE.Matrix4();
}

export function decomposeMatrix(matrix: THREE.Matrix4): {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
} {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  matrix.decompose(pos, quat, scl);
  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
  return {
    position: [pos.x, pos.y, pos.z],
    rotation: [euler.x, euler.y, euler.z],
    scale: [scl.x, scl.y, scl.z],
  };
}

export function localToWorldPoint(point: Vec3, worldMatrix: THREE.Matrix4): Vec3 {
  const v = new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(worldMatrix);
  return [v.x, v.y, v.z];
}

export function worldToLocalPoint(point: Vec3, worldMatrix: THREE.Matrix4): Vec3 {
  const inv = worldMatrix.clone().invert();
  const v = new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(inv);
  return [v.x, v.y, v.z];
}

/** Return all descendants of `rootId` in breadth-first order. */
export function getDescendants(
  objects: ReadonlyArray<SceneObjectData>,
  rootId: string,
): SceneObjectData[] {
  const childrenByParent = new Map<string, SceneObjectData[]>();
  for (const obj of objects) {
    if (!obj.parentId) continue;
    let list = childrenByParent.get(obj.parentId);
    if (!list) {
      list = [];
      childrenByParent.set(obj.parentId, list);
    }
    list.push(obj);
  }

  const out: SceneObjectData[] = [];
  const visited = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const kids = childrenByParent.get(curr);
    if (!kids) continue;
    for (const kid of kids) {
      if (visited.has(kid.id)) continue;
      visited.add(kid.id);
      out.push(kid);
      queue.push(kid.id);
    }
  }
  return out;
}

/** True if assigning `candidateParentId` as parent of `childId` would introduce a cycle. */
export function wouldCreateCycle(
  objects: ReadonlyArray<SceneObjectData>,
  childId: string,
  candidateParentId: string | null,
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === childId) return true;
  const byId = new Map(objects.map((o) => [o.id, o]));
  const seen = new Set<string>([childId]);
  let curr: string | null = candidateParentId;
  while (curr) {
    if (seen.has(curr)) return true;
    seen.add(curr);
    curr = byId.get(curr)?.parentId ?? null;
  }
  return false;
}

/** True if the object or any ancestor is locked. */
export function isEffectivelyLocked(
  objects: ReadonlyArray<SceneObjectData>,
  objectId: string,
): boolean {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const seen = new Set<string>();
  let curr = byId.get(objectId);
  while (curr) {
    if (seen.has(curr.id)) break;
    seen.add(curr.id);
    if (curr.locked) return true;
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return false;
}

/** True if the object and all ancestors are visible. */
export function isEffectivelyVisible(
  objects: ReadonlyArray<SceneObjectData>,
  objectId: string,
): boolean {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const seen = new Set<string>();
  let curr = byId.get(objectId);
  while (curr) {
    if (seen.has(curr.id)) break;
    seen.add(curr.id);
    if (!curr.visible) return false;
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return true;
}

/** Return the root-most ancestor group id for a child object (or self if top-level). */
export function getRootAncestorId(
  objects: ReadonlyArray<SceneObjectData>,
  objectId: string,
): string {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const seen = new Set<string>();
  let curr = byId.get(objectId);
  let lastId = objectId;
  while (curr) {
    if (seen.has(curr.id)) break;
    seen.add(curr.id);
    lastId = curr.id;
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return lastId;
}
