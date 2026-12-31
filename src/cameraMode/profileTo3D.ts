/**
 * Convert detected or hand-drawn camera 2D quadrilaterals & shapes into real editable 3D scene objects
 * stored directly inside `useSceneStore` (undoable, lock-aware, exportable to STL/STEP/OBJ/GLB).
 */
import type { Pt2 } from './coordinateMap';
import type { PlaneCalibration } from '../calibration/homography';
import { applyHomography } from '../calibration/homography';
import type { SceneObjectData, Vec2, Vec3 } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';

export interface ProfileConversionOptions {
  /** Extrusion thickness in scene metres (default 0.25 m = 25 cm). */
  extrudeDepth: number;
  /** Video aspect ratio (width / height) when uncalibrated. */
  aspect: number;
  /** Optional planar homography calibration mapping image corners -> real metres. */
  calibration: PlaneCalibration | null;
  name?: string;
  color?: string;
  bevelEnabled?: boolean;
}

/**
 * Compute centered 2D closed profile (`Vec2[]`) and world anchor position from 4 normalized mirrored video corners.
 */
export function quadToProfile2D(
  cornersNorm: readonly [Pt2, Pt2, Pt2, Pt2],
  opts: { aspect: number; calibration: PlaneCalibration | null; sceneScale?: number },
): { profile: Vec2[]; worldPosition: Vec3; widthM: number; heightM: number } {
  const scale = opts.sceneScale ?? 3.2; // maps full uncalibrated frame width to ~3.2 scene metres
  let pts2D: Pt2[];

  if (opts.calibration) {
    // Perspective-rectified real-world planar coordinates (metres)!
    pts2D = cornersNorm.map((c) => {
      const p = applyHomography(opts.calibration!.H, c);
      return { x: p.x, y: p.y };
    });
  } else {
    pts2D = cornersNorm.map((c) => ({
      x: (c.x - 0.5) * scale * opts.aspect,
      y: (0.5 - c.y) * scale,
    }));
  }

  let cx = 0, cy = 0;
  for (const p of pts2D) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts2D.length;
  cy /= pts2D.length;

  const profile: Vec2[] = pts2D.map((p) => [
    Number((p.x - cx).toFixed(4)),
    Number((p.y - cy).toFixed(4)),
  ]);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of profile) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  return {
    profile,
    worldPosition: [Number(cx.toFixed(4)), 0.02, Number((-cy).toFixed(4))],
    widthM: Math.max(0.02, maxX - minX),
    heightM: Math.max(0.02, maxY - minY),
  };
}

/**
 * Create a real editable 3D extrusion object inside `useSceneStore` from a camera quadrilateral.
 * One call = one undoable history step!
 */
export function commitCameraQuadAs3D(
  cornersNorm: readonly [Pt2, Pt2, Pt2, Pt2],
  options: ProfileConversionOptions,
): SceneObjectData {
  const store = useSceneStore.getState();
  const { profile, worldPosition } = quadToProfile2D(cornersNorm, {
    aspect: options.aspect,
    calibration: options.calibration,
  });

  const depth = Math.max(0.02, Math.min(4.0, options.extrudeDepth));
  const obj = store.addObject('extrusion', {
    name: options.name ?? 'Camera Solid',
    color: options.color ?? '#B8C2CC',
    opacity: 1,
    position: [worldPosition[0], depth * 0.5, worldPosition[2]],
    rotation: [-Math.PI / 2, 0, 0],
    params: {
      profile,
      extrudeDepth: depth,
      bevelEnabled: Boolean(options.bevelEnabled),
      closed: true,
    },
  });
  store.pushToast(`Created 3D solid "${obj.name}" (depth ${(depth * 100).toFixed(0)} cm).`, 'ok');
  return obj;
}

/** Generate normalized 2D circle / ellipse / polygon corners from start & end drag points in camera space. */
export function buildShapeProfilePoints(
  kind: 'rect' | 'square' | 'circle' | 'ellipse' | 'polygon',
  start: Pt2,
  end: Pt2,
  sides = 6,
): Pt2[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (kind === 'rect') {
    return [
      { x: start.x, y: start.y },
      { x: end.x, y: start.y },
      { x: end.x, y: end.y },
      { x: start.x, y: end.y },
    ];
  }
  if (kind === 'square') {
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    return [
      { x: start.x, y: start.y },
      { x: start.x + s * sx, y: start.y },
      { x: start.x + s * sx, y: start.y + s * sy },
      { x: start.x, y: start.y + s * sy },
    ];
  }
  const rx = Math.max(0.01, Math.abs(dx) * 0.5);
  const ry = kind === 'circle' ? rx : Math.max(0.01, Math.abs(dy) * 0.5);
  const cx = (start.x + end.x) * 0.5;
  const cy = (start.y + end.y) * 0.5;
  const count = kind === 'polygon' ? Math.max(3, sides) : 24;
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
  });
}
