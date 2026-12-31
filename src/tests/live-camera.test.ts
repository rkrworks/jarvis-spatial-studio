import { describe, expect, it, beforeEach } from 'vitest';
import {
  canvasToDetectionPt,
  canvasToNorm,
  computeVideoDisplayRect,
  detectionPtToCanvas,
  hitTestQuad,
  normToCanvas,
  rawVideoNormToCanvas,
} from '../cameraMode/coordinateMap';
import {
  DEFAULT_DETECTION_CONFIG,
  QuadDetector,
  suppressDuplicateQuads,
} from '../vision/quadDetector';
import { QuadTracker } from '../vision/quadTracker';
import {
  applyHomography,
  buildPlaneCalibration,
  formatCameraDistance,
} from '../calibration/homography';
import { commitCameraQuadAs3D, quadToProfile2D } from '../cameraMode/profileTo3D';
import { useSceneStore } from '../scene/sceneStore';

/** Helper: paint a filled convex polygon into a synthetic RGBA buffer. */
function makeSyntheticFrame(
  w: number,
  h: number,
  bg: [number, number, number],
  shapes: Array<{ poly: Array<[number, number]>; color: [number, number, number] }>,
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = bg[0]; buf[o + 1] = bg[1]; buf[o + 2] = bg[2]; buf[o + 3] = 255;
  }
  const inside = (px: number, py: number, poly: Array<[number, number]>) => {
    let ok = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      const hit = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
      if (hit) ok = !ok;
    }
    return ok;
  };
  for (const sh of shapes) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (inside(x + 0.5, y + 0.5, sh.poly)) {
          const o = (y * w + x) * 4;
          buf[o] = sh.color[0]; buf[o + 1] = sh.color[1]; buf[o + 2] = sh.color[2];
        }
      }
    }
  }
  return buf;
}

describe('Live Camera Mode — Vision Detection & Tracking', () => {
  it('1. detects a white square and rectangle on a dark desk buffer', () => {
    const det = new QuadDetector();
    const frame = makeSyntheticFrame(160, 120, [30, 34, 40], [
      { poly: [[20, 20], [60, 20], [60, 60], [20, 60]], color: [235, 238, 240] },
      { poly: [[85, 25], [145, 25], [145, 65], [85, 65]], color: [235, 238, 240] },
    ]);
    const res = det.detect(frame, 160, 120, { ...DEFAULT_DETECTION_CONFIG, minAreaFraction: 0.04 });
    expect(res.detections.length).toBe(2);
    const kinds = res.detections.map((d) => d.kind).sort();
    expect(kinds).toEqual(['rectangle', 'square']);
  });

  it('2. detects a rotated quadrilateral accurately', () => {
    const det = new QuadDetector();
    const frame = makeSyntheticFrame(160, 120, [25, 28, 32], [
      { poly: [[80, 15], [125, 50], [90, 95], [45, 60]], color: [240, 240, 242] },
    ]);
    const res = det.detect(frame, 160, 120, { ...DEFAULT_DETECTION_CONFIG, minAreaFraction: 0.04 });
    expect(res.detections.length).toBe(1);
    expect(res.detections[0].corners.length).toBe(4);
    expect(res.detections[0].confidence).toBeGreaterThan(0.5);
  });

  it('3. detects a perspective-distorted trapezoid (angled sheet of paper)', () => {
    const det = new QuadDetector();
    const frame = makeSyntheticFrame(160, 120, [32, 36, 42], [
      { poly: [[48, 26], [112, 26], [134, 96], [26, 96]], color: [235, 235, 235] },
    ]);
    const res = det.detect(frame, 160, 120, { ...DEFAULT_DETECTION_CONFIG, minAreaFraction: 0.05 });
    expect(res.detections.length).toBe(1);
    expect(res.detections[0].kind).toBe('quadrilateral');
  });

  it('4. suppresses duplicate overlapping detections keeping highest confidence', () => {
    const a = {
      corners: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 0.2, y: 0.5 }] as any,
      center: { x: 0.35, y: 0.35 },
      aspectRatio: 1,
      orientationRad: 0,
      areaFraction: 0.09,
      widthPx: 96,
      heightPx: 96,
      confidence: 0.91,
      kind: 'square' as const,
    };
    const b = { ...a, confidence: 0.62, center: { x: 0.36, y: 0.36 } };
    const kept = suppressDuplicateQuads([b, a], 0.55);
    expect(kept.length).toBe(1);
    expect(kept[0].confidence).toBe(0.91);
  });

  it('5. maintains stable IDs across frames and rejects tiny/unstable contours', () => {
    const det = new QuadDetector();
    const frame = makeSyntheticFrame(160, 120, [25, 28, 32], [
      { poly: [[30, 25], [100, 25], [100, 85], [30, 85]], color: [235, 235, 235] },
      { poly: [[130, 10], [136, 10], [136, 16], [130, 16]], color: [235, 235, 235] }, // tiny noise
    ]);
    const res = det.detect(frame, 160, 120, { ...DEFAULT_DETECTION_CONFIG, minAreaFraction: 0.03 });
    expect(res.detections.length).toBe(1);

    const tracker = new QuadTracker({ minStableFrames: 3, maxLostFrames: 2 });
    const t1 = tracker.update(res.detections);
    expect(t1[0].stable).toBe(false);
    const id0 = t1[0].id;
    tracker.update(res.detections);
    const t3 = tracker.update(res.detections);
    expect(t3[0].id).toBe(id0);
    expect(t3[0].stable).toBe(true);
  });
});

describe('Live Camera Mode — Coordinates, Hit-Testing, Homography & 3D Conversion', () => {
  beforeEach(() => {
    useSceneStore.getState().createWorkspace('Live Camera Test');
  });

  it('6 & 7. maps mirrored fingertips & detection buffer coordinates accurately with aspect/letterbox', () => {
    const rectContain = computeVideoDisplayRect(640, 480, 1280, 720, 'contain', true);
    expect(rectContain.renderW).toBe(960);
    expect(rectContain.offsetX).toBe(160);

    // Fingertip at mirrored center round-trips identically
    const mid = normToCanvas({ x: 0.5, y: 0.5 }, rectContain);
    expect(mid.x).toBeCloseTo(640, 4);
    expect(mid.y).toBeCloseTo(360, 4);
    expect(canvasToNorm(mid, rectContain).x).toBeCloseTo(0.5, 4);

    // Raw unmirrored left edge (x=0.2) maps to mirrored right side (x=0.8)
    const rawMapped = rawVideoNormToCanvas({ x: 0.2, y: 0.25 }, rectContain);
    const detMapped = detectionPtToCanvas({ x: 64, y: 60 }, 320, 240, rectContain);
    expect(rawMapped.x).toBeCloseTo(detMapped.x, 4);
    expect(canvasToDetectionPt(detMapped, 320, 240, rectContain).x).toBeCloseTo(64, 3);
  });

  it('8. hit-tests corners, edges, center, and interior accurately', () => {
    const corners: [any, any, any, any] = [
      { x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 240 }, { x: 100, y: 240 },
    ];
    expect(hitTestQuad({ x: 104, y: 98 }, corners)?.kind).toBe('corner');
    expect(hitTestQuad({ x: 200, y: 170 }, corners)?.kind).toBe('center');
    expect(hitTestQuad({ x: 200, y: 102 }, corners)?.kind).toBe('edge');
    expect(hitTestQuad({ x: 150, y: 150 }, corners)?.kind).toBe('body');
    expect(hitTestQuad({ x: 20, y: 20 }, corners)).toBeNull();
  });

  it('9 & 10. computes exact planar homography and labels calibrated vs pixel measurements honestly', () => {
    const corners: [any, any, any, any] = [
      { x: 0.25, y: 0.22 }, { x: 0.75, y: 0.25 }, { x: 0.80, y: 0.78 }, { x: 0.20, y: 0.75 },
    ];
    const cal = buildPlaneCalibration(corners, 0.21, 0.297, 16 / 9, 'A4 Sheet');
    expect(cal).not.toBeNull();
    // Forward + inverse round-trip error < 1e-4
    const worldPt = applyHomography(cal!.H, corners[1]);
    expect(worldPt.x).toBeCloseTo(0.105, 4);
    expect(worldPt.y).toBeCloseTo(-0.1485, 4);
    const imgBack = applyHomography(cal!.HInv, worldPt);
    expect(imgBack.x).toBeCloseTo(corners[1].x, 4);
    expect(imgBack.y).toBeCloseTo(corners[1].y, 4);

    // Honest measurement labels
    const uncal = formatCameraDistance(corners[0], corners[1], 640, 480, null);
    expect(uncal.precisionKind).toBe('pixel');
    expect(uncal.text).toMatch(/px$/);

    const calDist = formatCameraDistance(corners[0], corners[1], 640, 480, cal);
    expect(calDist.precisionKind).toBe('calibrated');
    expect(calDist.text).toMatch(/21\.0 cm \(cal\)/);
  });

  it('11. converts detected quad to real 3D extrusion object with working undo/redo', () => {
    const corners: [any, any, any, any] = [
      { x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 },
    ];
    const prof = quadToProfile2D(corners, { aspect: 16 / 9, calibration: null });
    expect(prof.profile.length).toBe(4);
    expect(prof.widthM).toBeGreaterThan(0.5);

    const countBefore = useSceneStore.getState().getActiveWorkspace().objects.length;
    const obj = commitCameraQuadAs3D(corners, {
      extrudeDepth: 0.35,
      aspect: 16 / 9,
      calibration: null,
      name: 'Desk Paper Solid',
    });
    expect(obj.kind).toBe('extrusion');
    expect(obj.params.extrudeDepth).toBe(0.35);
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(countBefore + 1);

    useSceneStore.getState().undo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(countBefore);
    useSceneStore.getState().redo();
    expect(useSceneStore.getState().getActiveWorkspace().objects.length).toBe(countBefore + 1);
  });
});
