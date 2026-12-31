import * as THREE from 'three';
import type { SceneObjectData, SceneWorkspace } from '../types/spatial';
import { buildGeometry } from './primitives';
import { computeWorldMatrixMap } from '../scene/sceneGraph';

/** Export workspace objects to binary STL (Feature 8). */
export function buildBinarySTL(objects: ReadonlyArray<SceneObjectData>, scaleToMm = 1000): ArrayBuffer {
  const worldMap = computeWorldMatrixMap(objects);
  const triangles: number[] = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (const obj of objects) {
    if (obj.kind === 'group' || !obj.visible) continue;
    const geo = buildGeometry(obj.kind, obj.params);
    const pos = geo.getAttribute('position');
    const idx = geo.getIndex();
    const mat = worldMap.get(obj.id) ?? new THREE.Matrix4();
    const triCount = pos ? Math.floor((idx ? idx.count : pos.count) / 3) : 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mat).multiplyScalar(scaleToMm);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mat).multiplyScalar(scaleToMm);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mat).multiplyScalar(scaleToMm);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      n.crossVectors(ab, ac).normalize();
      triangles.push(n.x, n.y, n.z, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
    geo.dispose();
  }

  const triTotal = triangles.length / 12;
  const buffer = new ArrayBuffer(84 + triTotal * 50);
  const view = new DataView(buffer);
  const header = 'JARVIS Spatial Studio Binary STL';
  for (let i = 0; i < header.length; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, triTotal, true);

  let offset = 84;
  for (let t = 0; t < triTotal; t++) {
    const base = t * 12;
    for (let k = 0; k < 12; k++) {
      view.setFloat32(offset, triangles[base + k], true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}

/** Parse binary or ASCII STL into centered mesh coordinates (scale from mm -> scene meters). */
export function parseSTL(buffer: ArrayBuffer, scaleFromMm = 0.001): {
  position: [number, number, number];
  positions: number[];
  indices: number[];
} {
  const bytes = new Uint8Array(buffer);
  const rawPositions: number[] = [];

  // Detect binary STL strictly by length match
  const view = new DataView(buffer);
  const triCountBin = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const isBinary = buffer.byteLength >= 84 && 84 + triCountBin * 50 === buffer.byteLength;

  if (isBinary) {
    let offset = 84;
    for (let t = 0; t < triCountBin; t++) {
      offset += 12; // skip normal
      for (let v = 0; v < 3; v++) {
        rawPositions.push(
          view.getFloat32(offset, true) * scaleFromMm,
          view.getFloat32(offset + 4, true) * scaleFromMm,
          view.getFloat32(offset + 8, true) * scaleFromMm,
        );
        offset += 12;
      }
      offset += 2;
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const re = /vertex\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      rawPositions.push(Number(m[1]) * scaleFromMm, Number(m[2]) * scaleFromMm, Number(m[3]) * scaleFromMm);
    }
  }

  if (rawPositions.length < 9) {
    throw new Error('STL file contains no triangles.');
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rawPositions, 3));
  geo.computeBoundingBox();
  const center = new THREE.Vector3();
  geo.boundingBox?.getCenter(center);
  geo.translate(-center.x, -center.y, -center.z);
  const outPositions = Array.from(geo.getAttribute('position').array);
  geo.dispose();
  return {
    position: [center.x, center.y, center.z],
    positions: outPositions,
    indices: [],
  };
}

export function exportWorkspaceSTL(workspace: SceneWorkspace): void {
  const buf = buildBinarySTL(workspace.objects, 1000);
  const blob = new Blob([buf], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = workspace.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
  a.download = `${safeName || 'jarvis-model'}.stl`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
