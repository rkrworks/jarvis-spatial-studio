import * as THREE from 'three';
import type { PrimitiveKind, SnapResult, ToolId, Vec3 } from '../types/spatial';
import { angleBetweenPointsDeg, clamp, v3Add, v3Dist, v3Sub } from '../geometry/math';
import { formatAngle, formatLength } from '../geometry/units';
import { defaultParamsForKind, initialYForKind, regularPolygonProfile, strokeToProfile2D } from '../geometry/primitives';
import { resolveSnapPoint } from '../interaction/snapping';
import { getRootAncestorId } from '../scene/sceneGraph';
import { useSceneStore } from '../scene/sceneStore';
import type { ViewportPicker } from './viewportPicking';

/**
 * Unified input state machine & tool interface (F4).
 * Mouse, keyboard, and hand gestures all produce `ToolInputEvent`s dispatched through
 * the active `ToolController` (`onDown`, `onMove`, `onUp`, `onCancel`, `preview`).
 */

export type InputSource = 'mouse' | 'hand' | 'keyboard';

export interface ToolInputEvent {
  source: InputSource;
  ndc: THREE.Vector2;
  shiftKey?: boolean;
  /** Optional cursor vertical coordinate in [0..1] for gesture height control. */
  rawCursorY?: number;
}

export interface ToolContext {
  getCamera(): THREE.Camera;
  getPickableMeshes(): THREE.Mesh[];
  getSubElementMarkers(): THREE.Mesh[];
  picker: ViewportPicker;
  setOrbitEnabled(enabled: boolean): void;
  setSnapFeedback(snap: SnapResult | null): void;
  commitPendingBox(): void;
  commitActiveStroke(asExtrudedSolid: boolean): void;
}

export interface ToolController {
  readonly id: string;
  onDown(ev: ToolInputEvent, ctx: ToolContext): void;
  onMove(ev: ToolInputEvent, ctx: ToolContext): void;
  onUp(ev: ToolInputEvent, ctx: ToolContext): void;
  onCancel(ctx: ToolContext): void;
  preview(ctx: ToolContext): void;
}

class SelectTool implements ToolController {
  readonly id = 'select';
  private activeGrab: { objectId: string; offset: Vec3 } | null = null;

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    const picked = ctx.picker.pickObjectId(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes());
    if (picked) {
      // B16: Clicking a child selects its top-level group (use Shift to multi-select or scene tree to drill in).
      const targetId = getRootAncestorId(store.getActiveWorkspace().objects, picked);
      if (ev.shiftKey) store.toggleSelectId(targetId);
      else store.selectIds([targetId]);

      // Hand pinch/fist starts a single-transaction drag
      if (ev.source === 'hand') {
        const obj = store.getActiveWorkspace().objects.find((o) => o.id === targetId && !o.locked);
        const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
        if (obj && hit) {
          store.beginTransaction(`Move ${obj.name}`);
          this.activeGrab = { objectId: obj.id, offset: v3Sub(obj.position, hit.point) };
        }
      }
    } else if (!ev.shiftKey) {
      store.clearSelection();
    }
  }

  onMove(ev: ToolInputEvent, ctx: ToolContext): void {
    if (!this.activeGrab) return;
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    if (!hit) return;
    const nextPos = v3Add(hit.point, this.activeGrab.offset);
    useSceneStore.getState().updateObject(this.activeGrab.objectId, {
      position: [nextPos[0], Math.max(0.05, nextPos[1]), nextPos[2]],
    });
  }

  onUp(_ev: ToolInputEvent, _ctx: ToolContext): void {
    if (this.activeGrab) {
      useSceneStore.getState().commitTransaction();
      this.activeGrab = null;
    }
  }

  onCancel(_ctx: ToolContext): void {
    if (this.activeGrab) {
      useSceneStore.getState().cancelTransaction();
      this.activeGrab = null;
    }
  }

  preview(_ctx: ToolContext): void {
    // Selection highlight handled reactively by viewport engine slice subscription.
  }
}

class BoxTool implements ToolController {
  readonly id = 'box';
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    if (!hit) return;
    if (!store.pendingBox) {
      this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point[1]);
      store.setPendingBox({
        stage: 'sizing_base',
        corner1: hit.point,
        corner2: hit.point,
        height: ev.source === 'hand' ? 0.25 : 0.6,
      });
      ctx.setOrbitEnabled(false);
    } else if (store.pendingBox.stage === 'sizing_base') {
      store.setPendingBox({ ...store.pendingBox, stage: 'sizing_height' });
      ctx.setOrbitEnabled(false);
    } else if (store.pendingBox.stage === 'sizing_height') {
      ctx.commitPendingBox();
      ctx.setOrbitEnabled(true);
    }
  }

  onMove(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    if (!store.pendingBox) return;
    if (store.pendingBox.stage === 'sizing_base') {
      const planeHit = ctx.picker.raycastPlane(ev.ndc, ctx.getCamera(), this.dragPlane);
      if (!planeHit) return;
      const snap = resolveSnapPoint(
        planeHit,
        null,
        store.snapMode === 'grid' ? 'grid' : 'none',
        store.getActiveWorkspace().gridStep,
      );
      store.setPendingBox({ ...store.pendingBox, corner2: snap.point });
    } else if (store.pendingBox.stage === 'sizing_height') {
      const h =
        ev.source === 'hand' && ev.rawCursorY !== undefined
          ? Math.max(0.1, (1 - ev.rawCursorY) * 2.5)
          : clamp((ev.ndc.y + 0.6) * 2.1, 0.15, 4.5);
      store.setPendingBox({ ...store.pendingBox, height: h });
    }
  }

  onUp(_ev: ToolInputEvent, ctx: ToolContext): void {
    if (!useSceneStore.getState().pendingBox) {
      ctx.setOrbitEnabled(true);
    }
  }

  onCancel(ctx: ToolContext): void {
    useSceneStore.getState().setPendingBox(null);
    ctx.setOrbitEnabled(true);
  }

  preview(_ctx: ToolContext): void {
    // Live box preview rendered by ViewportOverlays from `pendingBox` slice.
  }
}

class PrimitivePlacementTool implements ToolController {
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    if (!hit) return;
    const store = useSceneStore.getState();
    const kind: PrimitiveKind = this.id === 'extrude' ? 'extrusion' : (this.id as PrimitiveKind);
    const params =
      kind === 'polygon'
        ? { sides: 6, radius: 0.6, extrudeDepth: 0.14, profile: regularPolygonProfile(6, 0.6) }
        : defaultParamsForKind(kind);
    const y = Math.max(initialYForKind(kind, params), hit.point[1] + initialYForKind(kind, params));
    const obj = store.addObject(kind, {
      position: [hit.point[0], y, hit.point[2]],
      params,
    });
    store.pushToast(`Created ${obj.name}.`, 'ok');
    store.setActiveTool('select');
  }

  onMove(ev: ToolInputEvent, ctx: ToolContext): void {
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    ctx.setSnapFeedback(hit);
  }

  onUp(_ev: ToolInputEvent, _ctx: ToolContext): void {}

  onCancel(ctx: ToolContext): void {
    ctx.setSnapFeedback(null);
    useSceneStore.getState().setActiveTool('select');
  }

  preview(_ctx: ToolContext): void {}
}

class DrawTool implements ToolController {
  readonly id = 'draw';
  private active = false;
  private lastSampleMs = 0;

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    if (store.activeStrokePaused) return;
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), true);
    if (!hit) return;
    if (store.drawSubMode === 'freehand') {
      this.active = true;
      if (ev.source === 'mouse') ctx.setOrbitEnabled(false);
    }
    this.appendPoint(hit.point);
  }

  onMove(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), true);
    ctx.setSnapFeedback(hit);
    if (!hit || store.activeStrokePaused) return;
    if (this.active) {
      this.appendPoint(hit.point);
    }
  }

  onUp(_ev: ToolInputEvent, ctx: ToolContext): void {
    if (!this.active) return;
    this.active = false;
    ctx.setOrbitEnabled(true);
    const store = useSceneStore.getState();
    if (store.drawSubMode === 'freehand' && store.activeStrokePoints.length >= 2) {
      ctx.commitActiveStroke(false);
    }
  }

  onCancel(ctx: ToolContext): void {
    this.active = false;
    ctx.setOrbitEnabled(true);
    useSceneStore.getState().setActiveStrokePoints([]);
    useSceneStore.getState().setActiveStrokePaused(false);
  }

  preview(_ctx: ToolContext): void {}

  private appendPoint(point: Vec3): void {
    const now = performance.now();
    const store = useSceneStore.getState();
    if (store.drawSubMode === 'freehand' && now - this.lastSampleMs < 24) return;
    const pts = store.activeStrokePoints;
    if (pts.length > 0 && v3Dist(pts[pts.length - 1], point) < 0.03) return;
    this.lastSampleMs = now;
    store.setActiveStrokePoints([...pts, point]);
  }
}

class MeasureTool implements ToolController {
  readonly id: 'measure_distance' | 'measure_angle';
  constructor(id: 'measure_distance' | 'measure_angle') {
    this.id = id;
  }

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    if (!hit) return;
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    const draft = [...store.measurementDraftPoints, hit.point];

    if (this.id === 'measure_distance') {
      if (draft.length >= 2) {
        const dist = v3Dist(draft[0], draft[1]);
        store.addMeasurement({
          kind: 'distance',
          label: `Dist ${ws.measurements.filter((m) => m.kind === 'distance').length + 1}`,
          points: [draft[0], draft[1]],
          value: dist,
        });
        store.setMeasurementDraftPoints([]);
        store.pushToast(
          `Distance: ${formatLength(dist, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}`,
          'ok',
        );
      } else {
        store.setMeasurementDraftPoints(draft);
      }
    } else if (draft.length >= 3) {
      const deg = angleBetweenPointsDeg(draft[0], draft[1], draft[2]);
      store.addMeasurement({
        kind: 'angle',
        label: `Angle ${ws.measurements.filter((m) => m.kind === 'angle').length + 1}`,
        points: [draft[0], draft[1], draft[2]],
        value: deg,
      });
      store.setMeasurementDraftPoints([]);
      store.pushToast(`Angle: ${formatAngle(deg)}`, 'ok');
    } else {
      store.setMeasurementDraftPoints(draft);
    }
  }

  onMove(ev: ToolInputEvent, ctx: ToolContext): void {
    const hit = ctx.picker.raycastWorkspace(ev.ndc, ctx.getCamera(), ctx.getPickableMeshes(), false);
    ctx.setSnapFeedback(hit);
  }

  onUp(_ev: ToolInputEvent, _ctx: ToolContext): void {}

  onCancel(ctx: ToolContext): void {
    ctx.setSnapFeedback(null);
    useSceneStore.getState().setMeasurementDraftPoints([]);
  }

  preview(_ctx: ToolContext): void {}
}

class MeshEditTool implements ToolController {
  readonly id = 'edit_mesh';

  onDown(ev: ToolInputEvent, ctx: ToolContext): void {
    const store = useSceneStore.getState();
    const el = ctx.picker.pickSubElement<{
      index: number;
      vertexIndices: number[];
      centerWorld: Vec3;
      objectId: string;
    }>(ev.ndc, ctx.getCamera(), ctx.getSubElementMarkers());
    if (el) {
      store.setSelectedSubElement({
        mode: store.meshEditMode,
        objectId: el.objectId,
        index: el.index,
        vertexIndices: el.vertexIndices,
        center: el.centerWorld,
      });
    }
  }

  onMove(_ev: ToolInputEvent, _ctx: ToolContext): void {}
  onUp(_ev: ToolInputEvent, _ctx: ToolContext): void {}

  onCancel(_ctx: ToolContext): void {
    useSceneStore.getState().setSelectedSubElement(null);
  }

  preview(_ctx: ToolContext): void {}
}

export function createToolRegistry(): Record<ToolId, ToolController> {
  const select = new SelectTool();
  const box = new BoxTool();
  const draw = new DrawTool();
  const dist = new MeasureTool('measure_distance');
  const angle = new MeasureTool('measure_angle');
  const edit = new MeshEditTool();

  return {
    select,
    translate: select,
    rotate: select,
    scale: select,
    box,
    sphere: new PrimitivePlacementTool('sphere'),
    cylinder: new PrimitivePlacementTool('cylinder'),
    cone: new PrimitivePlacementTool('cone'),
    pyramid: new PrimitivePlacementTool('pyramid'),
    torus: new PrimitivePlacementTool('torus'),
    plane: new PrimitivePlacementTool('plane'),
    polygon: new PrimitivePlacementTool('polygon'),
    extrude: new PrimitivePlacementTool('extrude'),
    draw,
    measure_distance: dist,
    measure_angle: angle,
    edit_mesh: edit,
  };
}

/** Shared helper for committing the active stroke to the scene store. */
export function commitStrokeToStore(asExtrudedSolid = false): void {
  const store = useSceneStore.getState();
  const pts = store.activeStrokePoints;
  if (pts.length < 2) {
    store.setActiveStrokePoints([]);
    return;
  }

  if (asExtrudedSolid || store.drawSubMode === 'closed_profile') {
    if (pts.length < 3) {
      store.pushToast('Need at least 3 points to form a closed profile.', 'warn');
      return;
    }
    const { profile, center } = strokeToProfile2D(pts, store.drawPlane);
    store.addObject('extrusion', {
      position: center,
      params: {
        profile,
        extrudeDepth: asExtrudedSolid ? 0.45 : 0.04,
        drawPlane: store.drawPlane,
        bevelEnabled: false,
      },
    });
    store.pushToast(
      asExtrudedSolid ? 'Extruded closed sketch into 3D solid.' : 'Created closed profile shape.',
      'ok',
    );
  } else {
    store.addObject('sketch', {
      position: [0, 0, 0],
      params: {
        strokePoints: pts.map((p) => [...p] as Vec3),
        strokeRadius: store.strokeRadius,
        closed: false,
        curveMode: store.drawSubMode,
      },
    });
    store.pushToast('Created 3D spatial stroke.', 'ok');
  }
  store.setActiveStrokePoints([]);
  store.setActiveStrokePaused(false);
}

/** Shared helper for finalizing the pending interactive box creation. */
export function finalizePendingBoxInStore(): void {
  const store = useSceneStore.getState();
  const pb = store.pendingBox;
  if (!pb) return;
  const w = Math.max(0.15, Math.abs(pb.corner2[0] - pb.corner1[0]));
  const d = Math.max(0.15, Math.abs(pb.corner2[2] - pb.corner1[2]));
  const h = Math.max(0.15, pb.height);
  const cx = (pb.corner1[0] + pb.corner2[0]) * 0.5;
  const cz = (pb.corner1[2] + pb.corner2[2]) * 0.5;
  store.addObject('box', {
    position: [cx, pb.corner1[1] + h * 0.5, cz],
    params: { width: w, height: h, depth: d },
  });
  store.setPendingBox(null);
  store.pushToast(`Created box (${w.toFixed(2)} × ${h.toFixed(2)} × ${d.toFixed(2)}).`, 'ok');
}
