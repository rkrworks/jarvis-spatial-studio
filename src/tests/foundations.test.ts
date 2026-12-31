import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { migrateWorkspace } from '../scene/migrations';
import {
  AddObjectsCommand,
  HistoryManager,
  UpdateObjectCommand,
  type SceneMutationContext,
} from '../scene/history';
import {
  computeWorldMatrixMap,
  decomposeMatrix,
  getDescendants,
  localToWorldPoint,
  wouldCreateCycle,
  worldToLocalPoint,
} from '../scene/sceneGraph';
import { computeObjectMetrics } from '../geometry/measurements';
import { useSceneStore } from '../scene/sceneStore';
import { createToolRegistry } from '../rendering/tools';
import { CURRENT_WORKSPACE_SCHEMA_VERSION, type MeasurementRecord, type SceneObjectData, type UnitKind } from '../types/spatial';

function makeObj(id: string, overrides: Partial<SceneObjectData> = {}): SceneObjectData {
  return {
    id,
    name: `Obj ${id}`,
    kind: 'box',
    parentId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: '#22d3ee',
    opacity: 0.3,
    wireframe: false,
    visible: true,
    locked: false,
    params: { width: 1, height: 1, depth: 1 },
    geometryRevision: 1,
    createdAt: 1,
    ...overrides,
  };
}

function makeFakeCtx(initialObjects: SceneObjectData[]) {
  let objects = initialObjects;
  let measurements: MeasurementRecord[] = [];
  let selectedIds: string[] = [];
  let unit: UnitKind = 'cm';
  const ctx: SceneMutationContext = {
    getObjects: () => objects,
    setObjects: (next) => { objects = next; },
    getMeasurements: () => measurements,
    setMeasurements: (next) => { measurements = next; },
    getSelectedIds: () => selectedIds,
    setSelectedIds: (next) => { selectedIds = next; },
    getUnit: () => unit,
    setUnit: (u) => { unit = u; },
  };
  return { ctx, getState: () => ({ objects, measurements, selectedIds, unit }) };
}

describe('Schema migration (Rule 5)', () => {
  it('upgrades a legacy v1 workspace to v2 with geometryRevision and repaired parent links', () => {
    const legacy = {
      id: 'ws_legacy',
      name: 'Old Lab',
      objects: [
        { id: 'a', name: 'A', kind: 'box', parentId: 'missing', position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1], params: { width: 2, height: 2, depth: 2 } },
        { id: 'b', name: 'B', kind: 'box', parentId: 'c', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], params: {} },
        { id: 'c', name: 'C', kind: 'box', parentId: 'b', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], params: {} },
      ],
      measurements: [],
      unit: 'mm',
    };
    const migrated = migrateWorkspace(legacy);
    expect(migrated.schemaVersion).toBe(CURRENT_WORKSPACE_SCHEMA_VERSION);
    expect(migrated.unit).toBe('mm');
    expect(migrated.objects[0].geometryRevision).toBe(1);
    expect(migrated.objects[0].parentId).toBeNull(); // dangling repaired
    expect(migrated.objects[1].parentId).toBeNull(); // cycle repaired
    expect(migrated.objects[2].parentId).toBe('b');
  });
});

describe('F1: Command-based history & transactions', () => {
  it('coalesces commands sharing a mergeKey into one undo step', () => {
    const { ctx, getState } = makeFakeCtx([makeObj('a')]);
    const hm = new HistoryManager();

    const base = makeObj('a', { position: [0, 0, 0] });
    const step1 = makeObj('a', { position: [1, 0, 0] });
    const step2 = makeObj('a', { position: [5, 0, 0] });

    hm.execute(new UpdateObjectCommand('Move A', base, step1, 'move:a', 1000), ctx);
    hm.execute(new UpdateObjectCommand('Move A', step1, step2, 'move:a', 1200), ctx);

    expect(hm.pastCount).toBe(1);
    expect(getState().objects[0].position).toEqual([5, 0, 0]);

    hm.undo(ctx);
    expect(getState().objects[0].position).toEqual([0, 0, 0]);
    expect(hm.canUndo).toBe(false);
  });

  it('commits a multi-step drag transaction as exactly one undo step and preserves redo on no-op', () => {
    const { ctx, getState } = makeFakeCtx([makeObj('a')]);
    const hm = new HistoryManager();

    hm.execute(new AddObjectsCommand('Add B', [makeObj('b')], [], ['b']), ctx);
    hm.undo(ctx);
    expect(hm.canRedo).toBe(true);

    // No-op transaction must NOT clear redo
    hm.beginTransaction('No-op grab', ctx);
    expect(hm.commitTransaction(ctx)).toBe(false);
    expect(hm.canRedo).toBe(true);

    // Multi-mutation transaction becomes 1 undo step
    hm.beginTransaction('Drag A', ctx);
    ctx.setObjects([{ ...getState().objects[0], position: [1, 0, 0] }]);
    ctx.setObjects([{ ...getState().objects[0], position: [2, 3, 0] }]);
    expect(hm.commitTransaction(ctx)).toBe(true);
    expect(hm.pastCount).toBe(1);
    expect(hm.canRedo).toBe(false);

    hm.undo(ctx);
    expect(getState().objects[0].position).toEqual([0, 0, 0]);
  });

  it('reverts cleanly on cancelTransaction without clearing redo', () => {
    const { ctx, getState } = makeFakeCtx([makeObj('a')]);
    const hm = new HistoryManager();
    hm.execute(new AddObjectsCommand('Add B', [makeObj('b')], [], ['b']), ctx);
    hm.undo(ctx);
    expect(hm.canRedo).toBe(true);

    hm.beginTransaction('Cancelled drag', ctx);
    ctx.setObjects([{ ...getState().objects[0], position: [9, 9, 9] }]);
    hm.cancelTransaction(ctx);

    expect(getState().objects[0].position).toEqual([0, 0, 0]);
    expect(hm.canRedo).toBe(true);
  });
});

describe('F2: Selective geometryRevision tracking', () => {
  it('increments geometryRevision only on params/kind changes, not transform or color changes', () => {
    const store = useSceneStore.getState();
    const obj = store.addObject('box');
    const rev1 = obj.geometryRevision ?? 1;

    useSceneStore.getState().updateObject(obj.id, { position: [2, 1, 0], color: '#34d399' });
    const afterTransform = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)!;
    expect(afterTransform.geometryRevision).toBe(rev1);

    useSceneStore.getState().updateObject(obj.id, { params: { width: 2.5 } });
    const afterGeom = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === obj.id)!;
    expect(afterGeom.geometryRevision).toBe(rev1 + 1);

    useSceneStore.getState().selectIds([obj.id]);
    useSceneStore.getState().deleteSelected();
  });
});

describe('F3: Real scene graph & shared world matrices', () => {
  it('chains parent translation and rotation onto children and matches metrics', () => {
    const grp = makeObj('g', { kind: 'group', position: [10, 0, 0], rotation: [0, Math.PI / 2, 0] });
    const child = makeObj('c', { parentId: 'g', position: [0, 0, 2], params: { width: 1, height: 1, depth: 1 } });
    const objects = [grp, child];

    const worldMap = computeWorldMatrixMap(objects);
    const childWorld = worldMap.get('c')!;
    const decomposed = decomposeMatrix(childWorld);

    // Rotating [0,0,2] by +90 deg around Y gives [2,0,0]; + group [10,0,0] => [12,0,0]
    expect(decomposed.position[0]).toBeCloseTo(12, 4);
    expect(decomposed.position[1]).toBeCloseTo(0, 4);
    expect(decomposed.position[2]).toBeCloseTo(0, 4);

    const metrics = computeObjectMetrics(child, objects);
    expect(metrics.centroid[0]).toBeCloseTo(12, 4);
    expect(metrics.centroid[2]).toBeCloseTo(0, 4);

    // Round-trip point conversion
    const wp = localToWorldPoint([0, 1, 0], childWorld);
    const lp = worldToLocalPoint(wp, childWorld);
    expect(lp[0]).toBeCloseTo(0, 4);
    expect(lp[1]).toBeCloseTo(1, 4);
    expect(lp[2]).toBeCloseTo(0, 4);

    expect(wouldCreateCycle(objects, 'g', 'c')).toBe(true);
    expect(wouldCreateCycle(objects, 'c', 'g')).toBe(false);
    expect(getDescendants(objects, 'g').map((d) => d.id)).toEqual(['c']);

    // Verify matrix matches manual THREE multiplication within float precision
    const expected = new THREE.Matrix4()
      .makeTranslation(10, 0, 0)
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
      .multiply(new THREE.Matrix4().makeTranslation(0, 0, 2));
    for (let i = 0; i < 16; i++) {
      expect(childWorld.elements[i]).toBeCloseTo(expected.elements[i], 10);
    }
  });
});

describe('F4: Unified input tool registry', () => {
  it('exposes a unified ToolController for every ToolId', () => {
    const reg = createToolRegistry();
    const ids = [
      'select', 'translate', 'rotate', 'scale', 'box', 'sphere', 'cylinder',
      'cone', 'pyramid', 'torus', 'plane', 'polygon', 'extrude', 'draw',
      'measure_distance', 'measure_angle', 'edit_mesh',
    ] as const;
    for (const id of ids) {
      const tool = reg[id];
      expect(tool).toBeDefined();
      expect(typeof tool.onDown).toBe('function');
      expect(typeof tool.onMove).toBe('function');
      expect(typeof tool.onUp).toBe('function');
      expect(typeof tool.onCancel).toBe('function');
      expect(typeof tool.preview).toBe('function');
    }
  });
});
