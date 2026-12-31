import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import type { SceneObjectData, SceneWorkspace } from '../types/spatial';
import { buildGeometry } from './primitives';
import { computeWorldMatrixMap, decomposeMatrix } from '../scene/sceneGraph';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildExportGroupForTest(objects: ReadonlyArray<SceneObjectData>): THREE.Group {
  return buildExportGroup(objects);
}

function buildExportGroup(objects: ReadonlyArray<SceneObjectData>): THREE.Group {
  const root = new THREE.Group();
  root.name = 'JARVIS_Scene';
  const worldMap = computeWorldMatrixMap(objects);
  for (const obj of objects) {
    if (obj.kind === 'group' || !obj.visible) continue;
    const geo = buildGeometry(obj.kind, obj.params);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(obj.color),
      transparent: obj.opacity < 1,
      opacity: obj.opacity,
      roughness: 0.35,
      metalness: 0.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = obj.name.replace(/\s+/g, '_');
    const worldMat = worldMap.get(obj.id);
    if (worldMat) {
      const { position, rotation, scale } = decomposeMatrix(worldMat);
      mesh.position.set(...position);
      mesh.rotation.set(rotation[0], rotation[1], rotation[2], 'XYZ');
      mesh.scale.set(...scale);
    } else {
      mesh.position.set(...obj.position);
      mesh.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ');
      mesh.scale.set(...obj.scale);
    }
    root.add(mesh);
  }
  root.updateMatrixWorld(true);
  return root;
}

function disposeExportGroup(group: THREE.Group): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material.dispose();
      }
    }
  });
}

export async function exportSceneToGLB(workspace: SceneWorkspace): Promise<void> {
  const group = buildExportGroup(workspace.objects);
  const exporter = new GLTFExporter();
  try {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            const json = new TextEncoder().encode(JSON.stringify(result, null, 2));
            resolve(json.buffer);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error('GLB export failed.')),
        { binary: true },
      );
    });
    const safeName = workspace.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    triggerDownload(new Blob([buffer], { type: 'model/gltf-binary' }), `${safeName || 'jarvis-scene'}.glb`);
  } finally {
    disposeExportGroup(group);
  }
}

export function exportSceneToOBJ(workspace: SceneWorkspace): void {
  const group = buildExportGroup(workspace.objects);
  const exporter = new OBJExporter();
  try {
    const objText = exporter.parse(group);
    const safeName = workspace.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    triggerDownload(new Blob([objText], { type: 'text/plain;charset=utf-8' }), `${safeName || 'jarvis-scene'}.obj`);
  } finally {
    disposeExportGroup(group);
  }
}

export function exportWorkspaceJSON(workspace: SceneWorkspace): void {
  const safeName = workspace.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
  const blob = new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' });
  triggerDownload(blob, `${safeName || 'jarvis-scene'}.jarvis.json`);
}
