import * as THREE from 'three';
import type {
  MeasurementRecord,
  MeshEditMode,
  PendingBoxCreation,
  SceneObjectData,
  SnapResult,
  Vec3,
} from '../types/spatial';
import { formatAngle, formatLength } from '../geometry/units';
import { extractSubElements } from '../geometry/operations';
import { createHologramMaterial } from './hologramMaterials';

export interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  text: string;
  kind: 'distance' | 'angle' | 'draft' | 'snap' | 'hint';
}

/**
 * Dedicated viewport overlay & preview manager (F4 split from spatialViewport.ts).
 * Handles pending box preview, live drawing stroke preview, measurements,
 * sub-element edit handles, snap marker, 3D hand cursor ring, and projected labels.
 */
export class ViewportOverlays {
  readonly previewGroup = new THREE.Group();
  readonly measurementsGroup = new THREE.Group();
  readonly subElementGroup = new THREE.Group();
  readonly snapMarker: THREE.Mesh;
  readonly handCursorMesh: THREE.Mesh;
  readonly drawPlaneHelper: THREE.Mesh;

  subElementMarkers: THREE.Mesh[] = [];

  private previewMesh: THREE.Mesh | null = null;
  private previewEdges: THREE.LineSegments | null = null;
  private strokePreviewLine: THREE.Line | null = null;
  private drawPlaneBorder: THREE.LineLoop;

  constructor(scene: THREE.Scene) {
    this.previewGroup.name = 'overlays_preview';
    this.measurementsGroup.name = 'overlays_measurements';
    this.subElementGroup.name = 'overlays_subelements';
    scene.add(this.previewGroup);
    scene.add(this.measurementsGroup);
    scene.add(this.subElementGroup);

    // Translucent drawing plane visual guide
    const dpGeo = new THREE.PlaneGeometry(6, 6);
    const dpMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.045,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.drawPlaneHelper = new THREE.Mesh(dpGeo, dpMat);
    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-3, -3, 0),
      new THREE.Vector3(3, -3, 0),
      new THREE.Vector3(3, 3, 0),
      new THREE.Vector3(-3, 3, 0),
    ]);
    this.drawPlaneBorder = new THREE.LineLoop(
      borderGeo,
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.35 }),
    );
    this.drawPlaneHelper.add(this.drawPlaneBorder);
    this.drawPlaneHelper.visible = false;
    scene.add(this.drawPlaneHelper);

    // Snap indicator dot
    this.snapMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.065, 0),
      new THREE.MeshBasicMaterial({ color: 0x34d399 }),
    );
    this.snapMarker.visible = false;
    scene.add(this.snapMarker);

    // 3D hand cursor ring
    this.handCursorMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.075, 24),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.handCursorMesh.visible = false;
    scene.add(this.handCursorMesh);
  }

  updateDrawPlane(visible: boolean, plane: 'xy' | 'xz' | 'yz', offset: number): void {
    this.drawPlaneHelper.visible = visible;
    if (!visible) return;
    this.drawPlaneHelper.rotation.set(0, 0, 0);
    if (plane === 'xy') {
      this.drawPlaneHelper.position.set(0, 1.2, offset);
    } else if (plane === 'yz') {
      this.drawPlaneHelper.rotation.y = Math.PI / 2;
      this.drawPlaneHelper.position.set(offset, 1.2, 0);
    } else {
      this.drawPlaneHelper.rotation.x = -Math.PI / 2;
      this.drawPlaneHelper.position.set(0, offset, 0);
    }
  }

  updatePendingBox(pb: PendingBoxCreation | null): void {
    if (!pb) {
      if (this.previewMesh) {
        this.previewGroup.remove(this.previewMesh);
        this.previewMesh.geometry.dispose();
        (this.previewMesh.material as THREE.Material).dispose();
        this.previewMesh = null;
      }
      if (this.previewEdges) {
        this.previewGroup.remove(this.previewEdges);
        this.previewEdges.geometry.dispose();
        (this.previewEdges.material as THREE.Material).dispose();
        this.previewEdges = null;
      }
      return;
    }

    const w = Math.max(0.08, Math.abs(pb.corner2[0] - pb.corner1[0]));
    const d = Math.max(0.08, Math.abs(pb.corner2[2] - pb.corner1[2]));
    const h = Math.max(0.08, pb.height);
    const cx = (pb.corner1[0] + pb.corner2[0]) * 0.5;
    const cz = (pb.corner1[2] + pb.corner2[2]) * 0.5;

    const geo = new THREE.BoxGeometry(w, h, d);
    if (!this.previewMesh) {
      const mat = createHologramMaterial('#34d399', 0.24, true);
      this.previewMesh = new THREE.Mesh(geo, mat);
      this.previewEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.95 }),
      );
      this.previewGroup.add(this.previewMesh);
      this.previewGroup.add(this.previewEdges);
    } else {
      this.previewMesh.geometry.dispose();
      this.previewMesh.geometry = geo;
      if (this.previewEdges) {
        this.previewEdges.geometry.dispose();
        this.previewEdges.geometry = new THREE.EdgesGeometry(geo);
      }
    }
    this.previewMesh.position.set(cx, pb.corner1[1] + h * 0.5, cz);
    if (this.previewEdges) this.previewEdges.position.copy(this.previewMesh.position);
  }

  updateStrokePreview(pts: ReadonlyArray<Vec3>): void {
    if (this.strokePreviewLine) {
      this.previewGroup.remove(this.strokePreviewLine);
      this.strokePreviewLine.geometry.dispose();
      (this.strokePreviewLine.material as THREE.Material).dispose();
      this.strokePreviewLine = null;
    }
    if (pts.length < 2) return;
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)));
    const mat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.95 });
    this.strokePreviewLine = new THREE.Line(geo, mat);
    this.previewGroup.add(this.strokePreviewLine);
  }

  updateMeasurements(
    records: ReadonlyArray<MeasurementRecord>,
    draft: ReadonlyArray<Vec3>,
    visible: boolean,
  ): void {
    while (this.measurementsGroup.children.length > 0) {
      const ch = this.measurementsGroup.children.pop()!;
      if (ch instanceof THREE.Line || ch instanceof THREE.Mesh) {
        ch.geometry.dispose();
        if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
        else ch.material.dispose();
      }
    }
    this.measurementsGroup.visible = visible;
    if (!visible) return;

    const addPin = (pt: Vec3, color: number) => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 10, 8),
        new THREE.MeshBasicMaterial({ color }),
      );
      m.position.set(...pt);
      this.measurementsGroup.add(m);
    };

    for (const r of records) {
      if (r.points.length < 2) continue;
      const geo = new THREE.BufferGeometry().setFromPoints(
        r.points.map((p) => new THREE.Vector3(...p)),
      );
      const mat = new THREE.LineBasicMaterial({
        color: r.kind === 'distance' ? 0x34d399 : 0xfbbf24,
        transparent: true,
        opacity: 0.95,
      });
      this.measurementsGroup.add(new THREE.Line(geo, mat));
      r.points.forEach((pt) => addPin(pt, r.kind === 'distance' ? 0x34d399 : 0xfbbf24));
    }

    if (draft.length > 0) {
      draft.forEach((pt) => addPin(pt, 0x22d3ee));
      if (draft.length >= 2) {
        const geo = new THREE.BufferGeometry().setFromPoints(
          draft.map((p) => new THREE.Vector3(...p)),
        );
        this.measurementsGroup.add(
          new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x22d3ee })),
        );
      }
    }
  }

  updateSubElements(
    objects: ReadonlyArray<SceneObjectData>,
    primaryId: string | undefined,
    active: boolean,
    mode: MeshEditMode,
    selectedIdx: number | null,
  ): void {
    for (const m of this.subElementMarkers) {
      this.subElementGroup.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.subElementMarkers = [];
    if (!active || !primaryId) return;
    const obj = objects.find((o) => o.id === primaryId && o.kind !== 'group');
    if (!obj) return;
    // B19: Allow up to 800 handles so full CAD models aren't truncated at 160.
    const handles = extractSubElements(obj, mode, objects).slice(0, 800);
    const geo = new THREE.SphereGeometry(mode === 'vertex' ? 0.042 : 0.036, 8, 6);
    for (const h of handles) {
      const isSel = h.index === selectedIdx;
      const mat = new THREE.MeshBasicMaterial({
        color: isSel ? 0xfbbf24 : mode === 'vertex' ? 0x22d3ee : mode === 'edge' ? 0x60a5fa : 0x34d399,
      });
      const m = new THREE.Mesh(geo.clone(), mat);
      m.position.set(...h.centerWorld);
      m.userData.subElement = { ...h, objectId: obj.id };
      this.subElementGroup.add(m);
      this.subElementMarkers.push(m);
    }
    geo.dispose();
  }

  collectProjectedLabels(
    camera: THREE.Camera,
    width: number,
    height: number,
    params: {
      measurements: ReadonlyArray<MeasurementRecord>;
      showMeasurements: boolean;
      pendingBox: PendingBoxCreation | null;
      lastSnap: SnapResult | null;
      showSnapTag: boolean;
      unit: 'mm' | 'cm' | 'm' | 'in';
      calibrationFactor: number;
      scaleCalibrated: boolean;
    },
  ): ProjectedLabel[] {
    const project = (point: Vec3) => {
      const v = new THREE.Vector3(point[0], point[1], point[2]).project(camera);
      return {
        x: (v.x * 0.5 + 0.5) * width,
        y: (-v.y * 0.5 + 0.5) * height,
        visible: v.z >= -1 && v.z <= 1,
      };
    };

    const labels: ProjectedLabel[] = [];
    if (params.showMeasurements) {
      for (const r of params.measurements) {
        if (r.kind === 'distance' && r.points.length >= 2) {
          const mid: Vec3 = [
            (r.points[0][0] + r.points[1][0]) * 0.5,
            (r.points[0][1] + r.points[1][1]) * 0.5 + 0.14,
            (r.points[0][2] + r.points[1][2]) * 0.5,
          ];
          const p = project(mid);
          if (p.visible) {
            labels.push({
              id: r.id,
              x: p.x,
              y: p.y,
              text: formatLength(r.value, params.unit, params.calibrationFactor, params.scaleCalibrated),
              kind: 'distance',
            });
          }
        } else if (r.kind === 'angle' && r.points.length >= 3) {
          const p = project([r.points[1][0], r.points[1][1] + 0.18, r.points[1][2]]);
          if (p.visible) {
            labels.push({
              id: r.id,
              x: p.x,
              y: p.y,
              text: formatAngle(r.value),
              kind: 'angle',
            });
          }
        }
      }
    }

    if (params.pendingBox) {
      const pb = params.pendingBox;
      const w = Math.max(0.08, Math.abs(pb.corner2[0] - pb.corner1[0]));
      const d = Math.max(0.08, Math.abs(pb.corner2[2] - pb.corner1[2]));
      const p = project([
        (pb.corner1[0] + pb.corner2[0]) * 0.5,
        pb.corner1[1] + pb.height + 0.22,
        (pb.corner1[2] + pb.corner2[2]) * 0.5,
      ]);
      if (p.visible) {
        labels.push({
          id: 'pending-box',
          x: p.x,
          y: p.y,
          text: `${formatLength(w, params.unit, params.calibrationFactor, params.scaleCalibrated)} × ${formatLength(pb.height, params.unit, params.calibrationFactor, params.scaleCalibrated)} × ${formatLength(d, params.unit, params.calibrationFactor, params.scaleCalibrated)}`,
          kind: 'hint',
        });
      }
    }

    if (params.lastSnap && params.showSnapTag) {
      const p = project(params.lastSnap.point);
      if (p.visible) {
        labels.push({
          id: 'snap-tag',
          x: p.x + 14,
          y: p.y - 14,
          text: params.lastSnap.label,
          kind: 'snap',
        });
      }
    }

    return labels;
  }

  dispose(): void {
    this.updatePendingBox(null);
    this.updateStrokePreview([]);
    this.updateMeasurements([], [], false);
    this.updateSubElements([], undefined, false, 'vertex', null);
    this.drawPlaneHelper.geometry.dispose();
    (this.drawPlaneHelper.material as THREE.Material).dispose();
    this.drawPlaneBorder.geometry.dispose();
    (this.drawPlaneBorder.material as THREE.Material).dispose();
    this.snapMarker.geometry.dispose();
    (this.snapMarker.material as THREE.Material).dispose();
    this.handCursorMesh.geometry.dispose();
    (this.handCursorMesh.material as THREE.Material).dispose();
  }
}
