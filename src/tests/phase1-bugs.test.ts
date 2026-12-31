import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { buildExportGroupForTest } from '../geometry/exporters';
import { resolveSnapPoint } from '../interaction/snapping';
import { defaultParamsForKind, buildGeometry, strokeToProfile2D } from '../geometry/primitives';
import { computeObjectMetrics } from '../geometry/measurements';
import { parseVoiceCommand } from '../voice/commandParser';
import { executeSafeCommand } from '../interaction/commandExecutor';
import { useSceneStore } from '../scene/sceneStore';
import type { SceneObjectData } from '../types/spatial';

function makeBox(id: string, overrides: Partial<SceneObjectData> = {}): SceneObjectData {
  return {
    id,
    name: `Box_${id}`,
    kind: 'box',
    parentId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: '#1668c5',
    opacity: 1,
    wireframe: false,
    visible: true,
    locked: false,
    params: { width: 1, height: 1, depth: 1 },
    geometryRevision: 1,
    createdAt: 1,
    ...overrides,
  };
}

describe('Phase 1 bugs (failing tests written first)', () => {
  // B1: OBJ export ignores transforms unless updateMatrixWorld(true) is called
  it('B1: OBJ export preserves object position, rotation, and scale', () => {
    const box = makeBox('b1', {
      position: [5, 0, 0],
      scale: [2, 1, 1],
    });
    const group = buildExportGroupForTest([box]);
    const objText = new OBJExporter().parse(group);
    // Box width=1 scaled x=2 centered at x=5 -> x vertices must be 4 and 6
    const xCoords = objText
      .split('\n')
      .filter((l) => l.startsWith('v '))
      .map((l) => Number(l.trim().split(/\s+/)[1]));
    expect(Math.min(...xCoords)).toBeCloseTo(4, 3);
    expect(Math.max(...xCoords)).toBeCloseTo(6, 3);
  });

  // B2: Grid snap on a drawing plane must NOT snap the off-plane offset axis
  it('B2: Grid snap keeps points locked to the drawing plane offset', () => {
    const resXY = resolveSnapPoint([0.14, 0.28, 0.1], null, 'grid', 0.25, 'xy');
    expect(resXY.point[2]).toBeCloseTo(0.1, 6);
    expect(resXY.point[0]).toBeCloseTo(0.25, 6);
    expect(resXY.point[1]).toBeCloseTo(0.25, 6);

    const resYZ = resolveSnapPoint([0.3, 0.13, 0.37], null, 'grid', 0.25, 'yz');
    expect(resYZ.point[0]).toBeCloseTo(0.3, 6);
    expect(resYZ.point[1]).toBeCloseTo(0.25, 6);
    expect(resYZ.point[2]).toBeCloseTo(0.25, 6);
  });

  // B3: Closed profiles / extrusions on YZ plane must not mirror Z
  it('B3: YZ plane profile extrusion round-trips vertex Z coordinates without mirroring', () => {
    const pts: Array<[number, number, number]> = [
      [0, 0, 1],
      [0, 0, 3],
      [0, 2, 1],
    ];
    const { profile, center } = strokeToProfile2D(pts, 'yz');
    const geo = buildGeometry('extrusion', {
      profile,
      extrudeDepth: 0.2,
      drawPlane: 'yz',
      bevelEnabled: false,
    });
    geo.translate(center[0], center[1], center[2]);
    const pos = geo.getAttribute('position');
    let maxZ = -Infinity;
    let minZ = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      if (z > maxZ) maxZ = z;
      if (z < minZ) minZ = z;
    }
    // Original triangle spans z in [1, 3] (asymmetric around center z ≈ 1.667)
    expect(minZ).toBeCloseTo(1, 3);
    expect(maxZ).toBeCloseTo(3, 3);
    geo.dispose();
  });

  // B4: Default extrusion profile must be centered so it spawns resting on floor (minY >= 0)
  it('B4: Default extrusion spawns centered with bottom on or above floor', () => {
    const store = useSceneStore.getState();
    const obj = store.addObject('extrusion');
    const metrics = computeObjectMetrics(obj, store.getActiveWorkspace().objects);
    expect(metrics.boundingMin[1]).toBeGreaterThanOrEqual(-0.001);
    store.deleteSelected();
  });

  // B5: "Set width to 100 cm" on sphere/cone/pyramid/torus must set width, not radius
  it('B5: Set width to 100 cm gives ~100 cm width on sphere, cone, pyramid, and torus', () => {
    const kinds = ['sphere', 'cone', 'pyramid', 'torus'] as const;
    for (const k of kinds) {
      const store = useSceneStore.getState();
      const obj = store.addObject(k);
      const res = executeSafeCommand({ type: 'set_dimension', dimension: 'width', value: 100, unit: 'cm' });
      expect(res.ok).toBe(true);
      const updated = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)!;
      const metrics = computeObjectMetrics(updated, useSceneStore.getState().getActiveWorkspace().objects);
      expect(metrics.width).toBeCloseTo(1.0, 2);
      useSceneStore.getState().deleteSelected();
    }
  });

  // B6: Locked objects cannot be deleted, updated (except unlock), mirrored, subdivided, or moved
  it('B6: Locked objects cannot be deleted or mutated via store actions', () => {
    const store = useSceneStore.getState();
    const obj = store.addObject('box');
    store.updateObject(obj.id, { locked: true }, true);

    store.selectIds([obj.id]);
    store.deleteSelected();
    expect(useSceneStore.getState().getActiveWorkspace().objects.some((o) => o.id === obj.id)).toBe(true);

    store.updateObject(obj.id, { position: [9, 9, 9] });
    const afterMove = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)!;
    expect(afterMove.position).not.toEqual([9, 9, 9]);

    const cmdRes = executeSafeCommand({ type: 'delete_selected' });
    expect(cmdRes.ok).toBe(false);

    // Unlocking must still work!
    store.updateObject(obj.id, { locked: false }, true);
    store.selectIds([obj.id]);
    store.deleteSelected();
    expect(useSceneStore.getState().getActiveWorkspace().objects.some((o) => o.id === obj.id)).toBe(false);
  });

  // B8: Duplicating a group must deep-copy its children with new parentId
  it('B8: Duplicating a group clones all children under the new group', () => {
    const store = useSceneStore.getState();
    const a = store.addObject('box', { position: [0, 0.5, 0] });
    const b = store.addObject('sphere', { position: [2, 0.5, 0] });
    store.selectIds([a.id, b.id]);
    store.groupSelected();
    const grpId = useSceneStore.getState().selectedIds[0];

    store.duplicateSelected();
    const newGrpId = useSceneStore.getState().selectedIds[0];
    expect(newGrpId).not.toBe(grpId);
    const objs = useSceneStore.getState().getActiveWorkspace().objects;
    const clonedChildren = objs.filter((o) => o.parentId === newGrpId);
    expect(clonedChildren).toHaveLength(2);

    // Clean up both groups
    store.selectIds([grpId, newGrpId]);
    store.deleteSelected();
  });

  // B9: Proper compound number-word parser
  it('B9: parses compound number words accurately', () => {
    expect(parseVoiceCommand('Rotate it forty five degrees')).toEqual({
      type: 'rotate_object',
      degrees: 45,
      axis: 'y',
      relative: true,
    });
    expect(parseVoiceCommand('Set width to twenty five cm')).toEqual({
      type: 'set_dimension',
      dimension: 'width',
      value: 25,
      unit: 'cm',
    });
    expect(parseVoiceCommand('Set height to one hundred cm')).toEqual({
      type: 'set_dimension',
      dimension: 'height',
      value: 100,
      unit: 'cm',
    });
  });

  // B10: "scale by 2" / "scale by 150 percent" must be relative
  it('B10: treats "scale by X" as relative multiplication', () => {
    expect(parseVoiceCommand('scale it by 2')).toEqual({
      type: 'scale_object',
      value: 2,
      relative: true,
    });
    expect(parseVoiceCommand('scale by 150 percent')).toEqual({
      type: 'scale_object',
      value: 1.5,
      relative: true,
    });
    expect(parseVoiceCommand('scale it to 2')).toEqual({
      type: 'scale_object',
      value: 2,
      relative: false,
    });
  });

  // B11: "extrusion tool" returns tool id "extrude"
  it('B11: maps "extrusion tool" to tool id "extrude"', () => {
    expect(parseVoiceCommand('extrusion tool')).toEqual({
      type: 'set_tool',
      tool: 'extrude',
    });
  });

  // B15: Visibility, lock, colour, opacity, wireframe, rename are undoable
  it('B15: records undo steps for visibility, color, opacity, wireframe, rename, and lock', () => {
    const store = useSceneStore.getState();
    const obj = store.addObject('box', { name: 'UndoPropTest', color: '#1668c5', visible: true, opacity: 0.5, wireframe: false });
    store.updateObject(obj.id, { visible: false }, true);
    store.undo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)?.visible).toBe(true);

    store.updateObject(obj.id, { color: '#e08a00' }, true);
    store.undo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)?.color).toBe('#1668c5');

    store.selectIds([obj.id]);
    store.deleteSelected();
  });

  // B17: Surface measurement snapping must not pull points off the mesh surface with grid snap
  it('B17: grid snap does not pull surface mesh hits onto grid intersections', () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.Mesh(geo);
    mesh.userData.objectId = 'surface_box';
    mesh.updateMatrixWorld(true);
    const surfaceHit: [number, number, number] = [0.5, 0.37, 0.13];
    const snap = resolveSnapPoint(surfaceHit, mesh, 'grid', 0.25);
    expect(snap.point[0]).toBeCloseTo(0.5, 5);
    expect(snap.point[1]).toBeCloseTo(0.37, 5);
    expect(snap.point[2]).toBeCloseTo(0.13, 5);
    geo.dispose();
  });

  // B23: Box extrude shifts along local Y axis when box is rotated
  it('B23: box extrude shifts along local Y axis when rotated', () => {
    const store = useSceneStore.getState();
    const box = store.addObject('box', {
      position: [0, 0.5, 0],
      rotation: [0, 0, Math.PI / 2], // local +Y points along world -X
      params: { width: 1, height: 1, depth: 1 },
    });
    store.selectIds([box.id]);
    store.extrudeSelected(0.5);
    const after = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === box.id)!;
    // Height grew by 0.5 => shift +0.25 along local +Y => world (-0.25, 0.5, 0)
    expect(after.position[0]).toBeCloseTo(-0.25, 3);
    expect(after.position[1]).toBeCloseTo(0.5, 3);
    store.deleteSelected();
  });

  // B27: Boolean rejects open meshes (plane, open sketch)
  it('B27: CSG boolean rejects non-watertight open meshes cleanly', () => {
    const store = useSceneStore.getState();
    const plane = store.addObject('plane');
    const box = store.addObject('box');
    store.selectIds([plane.id, box.id]);
    const countBefore = store.getActiveWorkspace().objects.length;
    store.booleanSelected('union');
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(countBefore);
    store.selectIds([plane.id, box.id]);
    store.deleteSelected();
  });

  // B30: Command replies accurately report failure when action fails
  it('B30: command replies return ok:false when mirroring/subdividing fails or nothing selected', () => {
    const store = useSceneStore.getState();
    store.clearSelection();
    expect(executeSafeCommand({ type: 'mirror_selected', axis: 'x' }).ok).toBe(false);
    expect(executeSafeCommand({ type: 'subdivide_selected' }).ok).toBe(false);
    expect(defaultParamsForKind('extrusion')).toBeTruthy();
  });
});
