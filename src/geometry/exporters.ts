import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import type { SceneObjectData, SceneWorkspace } from '../types/spatial';
import { buildGeometry } from './primitives';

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

function buildExportGroup(objects: ReadonlyArray<SceneObjectData>): THREE.Group {
  const root = new THREE.Group();
  root.name = 'JARVIS_Scene';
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
    mesh.position.set(...obj.position);
    mesh.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ');
    mesh.scale.set(...obj.scale);
    root.add(mesh);
  }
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
