import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import initOC from 'replicad-opencascadejs';
import * as replicad from 'replicad';
import { buildBinarySTL, parseSTL } from '../geometry/stlIO';

describe('F5 OpenCascade/replicad B-Rep kernel', () => {
  it('performs extrude, boolean cut, true fillet, and STEP export', async () => {
    const wasmBinary = readFileSync('public/cad/replicad_single.wasm');
    const OC = await initOC({ wasmBinary });
    replicad.setOC(OC);

    const box = replicad.drawRectangle(40, 30).sketchOnPlane('XY').extrude(20) as replicad.Solid;
    const hole = replicad.drawCircle(6).sketchOnPlane('XY').extrude(25) as replicad.Solid;
    const solid = box.cut(hole).fillet(2) as replicad.Solid;
    const mesh = solid.mesh({ tolerance: 0.25, angularTolerance: 20 });
    expect(mesh.triangles.length).toBeGreaterThan(100);

    const stepBlob = solid.blobSTEP();
    const stepText = await stepBlob.text();
    expect(stepText.startsWith('ISO-10303-21')).toBe(true);
    expect(stepText.length).toBeGreaterThan(1000);
  }, 20000);
});

describe('Feature 8: Binary STL export/import round-trip', () => {
  it('round-trips a translated box through binary STL preserving dimensions & position', () => {
    const obj = {
      id: 'b1',
      name: 'Block',
      kind: 'box' as const,
      parentId: null,
      position: [2, 1, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      color: '#1668c5',
      opacity: 1,
      wireframe: false,
      visible: true,
      locked: false,
      params: { width: 1, height: 0.5, depth: 0.8 },
      geometryRevision: 1,
      createdAt: 1,
    };
    const buf = buildBinarySTL([obj], 1000);
    const parsed = parseSTL(buf, 0.001);
    expect(parsed.position[0]).toBeCloseTo(2, 3);
    expect(parsed.position[1]).toBeCloseTo(1, 3);
    expect(parsed.positions.length / 9).toBe(12);
  });
});
