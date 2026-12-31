import { describe, expect, it } from 'vitest';
import {
  angleBetweenPointsDeg,
  closestPointOnSegment,
  interpolateCatmullRom3D,
  polygonArea2D,
  polygonPerimeter2D,
  polylineLength,
  smoothStroke3D,
  v3Dist,
} from '../geometry/math';
import { computeObjectMetrics, computeRawMeshMetrics } from '../geometry/measurements';
import { ALL_UNITS, formatLength, metersToUnit, unitToMeters } from '../geometry/units';
import { buildGeometry, regularPolygonProfile, serializeBufferGeometry } from '../geometry/primitives';
import { mirrorObjectGeometry, separateObjectGeometry, subdivideObjectGeometry, combineObjectsGeometry } from '../geometry/operations';
import type { SceneObjectData } from '../types/spatial';

function makeBox(id: string, w: number, h: number, d: number, pos: [number, number, number] = [0, 0, 0]): SceneObjectData {
  return {
    id,
    name: `Box ${id}`,
    kind: 'box',
    parentId: null,
    position: pos,
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: '#22d3ee',
    opacity: 0.3,
    wireframe: false,
    visible: true,
    locked: false,
    params: { width: w, height: h, depth: d },
    createdAt: 0,
  };
}

describe('Units conversion', () => {
  it('round-trips meters to every supported unit', () => {
    for (const unit of ALL_UNITS) {
      const converted = metersToUnit(1.234, unit, 1);
      const back = unitToMeters(converted, unit, 1);
      expect(back).toBeCloseTo(1.234, 6);
    }
  });

  it('clearly flags uncalibrated units with asterisk', () => {
    expect(formatLength(0.2, 'cm', 1, false)).toBe('20.00 cm*');
    expect(formatLength(0.2, 'cm', 1, true)).toBe('20.00 cm');
  });
});

describe('Geometry math', () => {
  it('computes 3D distance, angles, and closest point on segment', () => {
    expect(v3Dist([0, 0, 0], [3, 4, 0])).toBeCloseTo(5, 6);
    expect(angleBetweenPointsDeg([1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeCloseTo(90, 5);
    expect(angleBetweenPointsDeg([1, 0, 0], [0, 0, 0], [-1, 0, 0])).toBeCloseTo(180, 5);
    const hit = closestPointOnSegment([1, 2, 0], [0, 0, 0], [2, 0, 0]);
    expect(hit.point).toEqual([1, 0, 0]);
    expect(hit.distance).toBeCloseTo(2, 6);
  });

  it('computes polygon area, perimeter, polyline smoothing and Catmull-Rom curve', () => {
    const sq: Array<[number, number]> = [[0, 0], [2, 0], [2, 3], [0, 3]];
    expect(polygonArea2D(sq)).toBeCloseTo(6, 6);
    expect(polygonPerimeter2D(sq)).toBeCloseTo(10, 6);
    expect(polylineLength([[0, 0, 0], [1, 0, 0], [1, 2, 0]], false)).toBeCloseTo(3, 6);

    const smoothed = smoothStroke3D([[0, 0, 0], [1, 1, 0], [2, 0, 0]], 2, 0.5, false);
    expect(smoothed[0]).toEqual([0, 0, 0]);
    expect(smoothed[2]).toEqual([2, 0, 0]);
    expect(smoothed[1][1]).toBeLessThan(1);

    const interp = interpolateCatmullRom3D([[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]], 4, false);
    expect(interp.length).toBeGreaterThan(8);
  });

  it('creates regular polygon profiles with expected vertex count', () => {
    const hex = regularPolygonProfile(6, 1);
    expect(hex).toHaveLength(6);
  });
});

describe('Mesh metrics and volume', () => {
  it('computes exact surface area and volume for a rectangular prism', () => {
    const box = makeBox('b1', 2, 3, 4);
    const m = computeObjectMetrics(box);
    expect(m.width).toBeCloseTo(2, 4);
    expect(m.height).toBeCloseTo(3, 4);
    expect(m.depth).toBeCloseTo(4, 4);
    expect(m.surfaceArea).toBeCloseTo(2 * (2 * 3 + 3 * 4 + 2 * 4), 4);
    expect(m.volume).toBeCloseTo(24, 4);
    expect(m.perimeter).toBeCloseTo(12, 4);
  });

  it('computes sphere volume accurately within tessellation tolerance', () => {
    const sphere: SceneObjectData = {
      ...makeBox('s1', 1, 1, 1),
      kind: 'sphere',
      params: { radius: 1, segments: 40 },
    };
    const m = computeObjectMetrics(sphere);
    const expectedVol = (4 / 3) * Math.PI;
    expect(m.volume).toBeCloseTo(expectedVol, 1);
    expect(m.diameter).toBeCloseTo(2, 4);
  });

  it('computes raw mesh metrics from serialized unit box geometry', () => {
    const geo = buildGeometry('box', { width: 1, height: 1, depth: 1 });
    const s = serializeBufferGeometry(geo);
    geo.dispose();
    const raw = computeRawMeshMetrics(s.positions, s.indices);
    expect(raw.volume).toBeCloseTo(1, 5);
    expect(raw.surfaceArea).toBeCloseTo(6, 5);
    expect(raw.triangleCount).toBe(12);
  });
});

describe('Mesh operations', () => {
  it('subdivides a box 1-to-4 (12 -> 48 triangles) preserving volume', () => {
    const box = makeBox('b1', 2, 2, 2);
    const sub = subdivideObjectGeometry(box);
    const raw = computeRawMeshMetrics(sub.positions);
    expect(raw.triangleCount).toBe(48);
    expect(raw.volume).toBeCloseTo(8, 4);
  });

  it('mirrors geometry preserving positive outward volume', () => {
    const box = makeBox('b1', 1, 2, 3);
    const mirrored = mirrorObjectGeometry(box, 'x');
    const raw = computeRawMeshMetrics(mirrored.positions);
    expect(raw.volume).toBeCloseTo(6, 4);
  });

  it('combines and cleanly separates disconnected meshes', () => {
    const a = makeBox('a', 1, 1, 1, [-3, 0, 0]);
    const b = makeBox('b', 1, 1, 1, [3, 0, 0]);
    const combined = combineObjectsGeometry([a, b]);
    const combinedObj: SceneObjectData = {
      ...makeBox('c', 1, 1, 1, combined.position),
      kind: 'custom_mesh',
      params: { positions: combined.positions, indices: combined.indices },
    };
    const parts = separateObjectGeometry(combinedObj);
    expect(parts).toHaveLength(2);
  });
});
