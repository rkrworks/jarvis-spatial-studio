import { describe, expect, it } from 'vitest';
import {
  collectSketchIntersections,
  intersectCircleCircle,
  intersectLineCircle,
  intersectLineLine,
  makeRectLines,
  resolveSketchSnap,
  trimLineEntity,
  type SketchEntity,
} from '../sketch/sketchEngine';
import { useCadStore } from '../scene/cadStore';

describe('Feature 1 & 2: 2D Sketch Engine & Exact Snaps', () => {
  it('computes exact line-line, line-circle, and circle-circle intersections', () => {
    const ll = intersectLineLine([0, 0], [10, 10], [0, 10], [10, 0]);
    expect(ll?.[0]).toBeCloseTo(5, 5);
    expect(ll?.[1]).toBeCloseTo(5, 5);

    const lc = intersectLineCircle([-10, 0], [10, 0], [0, 0], 4);
    expect(lc).toHaveLength(2);
    expect(lc.map((p) => p[0]).sort((a, b) => a - b)[0]).toBeCloseTo(-4, 5);

    const cc = intersectCircleCircle([0, 0], 5, [6, 0], 5);
    expect(cc).toHaveLength(2);
    expect(cc[0][0]).toBeCloseTo(3, 5);
  });

  it('snaps to endpoint, midpoint, centre, and intersection', () => {
    const entities: SketchEntity[] = [
      { id: 'l1', kind: 'line', a: [0, 0], b: [10, 0] },
      { id: 'l2', kind: 'line', a: [5, -5], b: [5, 5] },
      { id: 'c1', kind: 'circle', center: [20, 0], radius: 4 },
    ];
    expect(collectSketchIntersections(entities)).toHaveLength(1);
    expect(resolveSketchSnap([0.2, 0.1], entities, 1)?.kind).toBe('endpoint');
    expect(resolveSketchSnap([4.9, 0.05], entities, 1)?.kind).toBe('midpoint');
    expect(resolveSketchSnap([20.2, -0.2], entities, 1)?.kind).toBe('centre');
    expect(resolveSketchSnap([5.05, 0.05], entities, 1, { endpoint: false, midpoint: false, centre: false, intersection: true })?.kind).toBe('intersection');
  });

  it('trims a line segment cleanly at its exact intersection', () => {
    const entities: SketchEntity[] = [
      { id: 'l1', kind: 'line', a: [0, 0], b: [10, 0] },
      { id: 'l2', kind: 'line', a: [4, -3], b: [4, 3] },
    ];
    // Clicking right side (x=8) removes [4,10] and keeps [0,4]
    const trimmed = trimLineEntity('l1', [8, 0], entities);
    const remainingL1 = trimmed.filter((e) => e.id.startsWith('l1'));
    expect(remainingL1).toHaveLength(1);
    if (remainingL1[0].kind === 'line') {
      expect(remainingL1[0].a[0]).toBeCloseTo(0, 5);
      expect(remainingL1[0].b[0]).toBeCloseTo(4, 5);
    }
  });

  it('creates 4 connected lines for a rectangle', () => {
    const rect = makeRectLines([0, 0], [10, 5], 'r');
    expect(rect).toHaveLength(4);
  });
});

describe('Phase 2 & 3 CAD Store', () => {
  it('toggles theme, section view, snap flags, and view requests cleanly', () => {
    const cad = useCadStore.getState();
    cad.setTheme('dark');
    expect(useCadStore.getState().theme).toBe('dark');
    cad.setTheme('light');
    expect(useCadStore.getState().theme).toBe('light');

    cad.setSectionView({ enabled: true, axis: 'y', offset: 0.4 });
    expect(useCadStore.getState().sectionView).toEqual({ enabled: true, axis: 'y', offset: 0.4 });
    cad.setSectionView({ enabled: false });

    cad.toggleSnapFlag('midpoint');
    expect(useCadStore.getState().snapFlags.midpoint).toBe(false);
    cad.toggleSnapFlag('midpoint');

    const prevNonce = useCadStore.getState().pendingView?.nonce ?? 0;
    cad.requestView('top');
    expect(useCadStore.getState().pendingView?.view).toBe('top');
    expect(useCadStore.getState().pendingView?.nonce).toBe(prevNonce + 1);
  });
});
