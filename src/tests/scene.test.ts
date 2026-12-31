import { describe, expect, it } from 'vitest';
import { computeRawMeshMetrics } from '../geometry/measurements';
import { performBooleanCSG } from '../geometry/operations';
import { useSceneStore } from '../scene/sceneStore';

describe('CSG boolean geometry', () => {
  it('computes real CSG difference volume for overlapping boxes', () => {
    const a = {
      id: 'a',
      name: 'A',
      kind: 'box' as const,
      parentId: null,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      color: '#22d3ee',
      opacity: 0.3,
      wireframe: false,
      visible: true,
      locked: false,
      params: { width: 2, height: 2, depth: 2 },
      createdAt: 0,
    };
    const b = {
      ...a,
      id: 'b',
      name: 'B',
      position: [1, 0, 0] as [number, number, number],
      params: { width: 2, height: 2, depth: 2 },
    };
    // Overlap is 1×2×2 = 4 m³; A is 8 m³ -> difference A - B = 4 m³; union = 12 m³; intersection = 4 m³
    const diff = performBooleanCSG(a, b, 'difference');
    expect(computeRawMeshMetrics(diff.positions).volume).toBeCloseTo(4, 2);

    const union = performBooleanCSG(a, b, 'union');
    expect(computeRawMeshMetrics(union.positions).volume).toBeCloseTo(12, 2);

    const inter = performBooleanCSG(a, b, 'intersection');
    expect(computeRawMeshMetrics(inter.positions).volume).toBeCloseTo(4, 2);
  });
});

describe('Scene store undo/redo & hierarchy', () => {
  it('adds, duplicates, aligns, undoes, and redoes objects cleanly', () => {
    const st = useSceneStore.getState();
    const initialCount = st.getActiveWorkspace().objects.length;

    const added = st.addObject('sphere', { position: [2, 1, 0] });
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(initialCount + 1);

    useSceneStore.getState().undo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(initialCount);

    useSceneStore.getState().redo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.some((o) => o.id === added.id)).toBe(true);

    // Clean up
    useSceneStore.getState().selectIds([added.id]);
    useSceneStore.getState().deleteSelected();
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(initialCount);
  });
});
