import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type {
  DrawPlaneKind,
  GestureSnapshot,
  MeasurementRecord,
  PerformanceTelemetry,
  PrimitiveKind,
  SceneObjectData,
  SnapResult,
  ToolId,
  Vec3,
} from '../types/spatial';
import { angleBetweenPointsDeg, clamp, v3Add, v3Dist, v3Sub } from '../geometry/math';
import { formatAngle, formatLength } from '../geometry/units';
import { buildGeometry, defaultParamsForKind, initialYForKind, regularPolygonProfile, strokeToProfile2D } from '../geometry/primitives';
import { extractSubElements } from '../geometry/operations';
import { resolveSnapPoint } from '../interaction/snapping';
import { useSceneStore } from '../scene/sceneStore';
import {
  createAmbientParticles,
  createHologramMaterial,
  createPrecisionAxes,
  createSpatialGridMesh,
} from './hologramMaterials';

export interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  text: string;
  kind: 'distance' | 'angle' | 'draft' | 'snap' | 'hint';
}

interface MeshEntry {
  group: THREE.Group;
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  signature: string;
}

const TOOL_CYCLE: ToolId[] = [
  'select', 'translate', 'rotate', 'scale', 'box', 'sphere', 'cylinder', 'draw', 'measure_distance',
];

function geometrySignature(obj: SceneObjectData): string {
  return JSON.stringify({ k: obj.kind, p: obj.params });
}

export class SpatialViewportEngine {
  private container: HTMLElement;
  private onLabels?: (labels: ProjectedLabel[]) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private orbit: OrbitControls;
  private transform: TransformControls;

  private gridMesh: THREE.Mesh;
  private axesGroup: THREE.Group;
  private particles: THREE.Points;
  private drawPlaneHelper: THREE.Mesh;
  private drawPlaneBorder: THREE.LineLoop;
  private objectsRoot: THREE.Group;
  private previewGroup: THREE.Group;
  private measurementsGroup: THREE.Group;
  private subElementGroup: THREE.Group;
  private snapMarker: THREE.Mesh;
  private handCursorMesh: THREE.Mesh;

  private meshMap = new Map<string, MeshEntry>();
  private subElementMarkers: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private pointerNDC = new THREE.Vector2();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private rafId = 0;
  private disposed = false;
  private clock = new THREE.Clock();
  private lastUnsub: (() => void) | null = null;
  private lastFocusCounter = 0;
  private gizmoDragging = false;
  private mouseDrawing = false;

  // Hand interaction state
  private handGrab: {
    objectId: string;
    grabOffset: Vec3;
    startPos: Vec3;
    hand: 'Left' | 'Right';
  } | null = null;
  private twoHandStart: {
    objectId: string;
    distance: number;
    midpoint: Vec3;
    angleRad: number;
    startScale: Vec3;
    startPos: Vec3;
    startRotY: number;
  } | null = null;
  private lastProcessedGestureEventId = 0;
  private lastHandPinching = false;
  private handCursorNDC: THREE.Vector2 | null = null;
  private lastSnap: SnapResult | null = null;
  private lastStrokeSampleMs = 0;
  private lastHandHoverWorld: Vec3 | null = null;

  // Box drag-creation helper
  private boxDragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private previewMesh: THREE.Mesh | null = null;
  private previewEdges: THREE.LineSegments | null = null;
  private strokePreviewLine: THREE.Line | null = null;
  private draftMeasureLine: THREE.Line | null = null;

  // Performance tracking
  private frameTimes: number[] = [];
  private lastTelemetryTime = 0;
  private currentPixelRatio = 1;
  private trackingFps = 0;
  private trackingMs = 0;
  private resizeObserver: ResizeObserver;
  private lastWidth = 1;
  private lastHeight = 1;

  // Store-driven snapshot refs for zero-alloc loop
  private scanEnabled = true;

  constructor(container: HTMLElement, onLabels?: (labels: ProjectedLabel[]) => void) {
    this.container = container;
    this.onLabels = onLabels;
    this.lastWidth = Math.max(1, container.clientWidth);
    this.lastHeight = Math.max(1, container.clientHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#060a12');
    this.scene.fog = new THREE.FogExp2('#060a12', 0.032);

    this.currentPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.setSize(this.lastWidth, this.lastHeight);
    this.renderer.domElement.id = 'viewport-canvas';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D spatial workspace');
    container.appendChild(this.renderer.domElement);

    const aspect = this.lastWidth / this.lastHeight;
    this.perspCamera = new THREE.PerspectiveCamera(46, aspect, 0.05, 160);
    this.perspCamera.position.set(4.2, 3.1, 4.9);

    const frustum = 6.2;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.05,
      160,
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera = this.perspCamera;

    // Subtle crisp lighting for any standard helper meshes
    this.scene.add(new THREE.AmbientLight(0xdbeafe, 0.6));
    const keyLight = new THREE.DirectionalLight(0x7dd3fc, 0.9);
    keyLight.position.set(5, 8, 6);
    this.scene.add(keyLight);

    // Core environment
    this.gridMesh = createSpatialGridMesh(26);
    this.scene.add(this.gridMesh);
    this.axesGroup = createPrecisionAxes(4.2);
    this.scene.add(this.axesGroup);
    this.particles = createAmbientParticles(160);
    this.scene.add(this.particles);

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
    this.scene.add(this.drawPlaneHelper);

    this.objectsRoot = new THREE.Group();
    this.scene.add(this.objectsRoot);

    this.previewGroup = new THREE.Group();
    this.scene.add(this.previewGroup);

    this.measurementsGroup = new THREE.Group();
    this.scene.add(this.measurementsGroup);

    this.subElementGroup = new THREE.Group();
    this.scene.add(this.subElementGroup);

    // Snap indicator dot
    this.snapMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.065, 0),
      new THREE.MeshBasicMaterial({ color: 0x34d399, wireframe: false }),
    );
    this.snapMarker.visible = false;
    this.scene.add(this.snapMarker);

    // 3D Hand cursor ring
    this.handCursorMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.075, 24),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );
    this.handCursorMesh.visible = false;
    this.scene.add(this.handCursorMesh);

    // Controls
    this.orbit = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.07;
    this.orbit.target.set(0, 0.55, 0);
    this.orbit.maxDistance = 42;
    this.orbit.minDistance = 0.4;
    this.orbit.update();

    this.transform = new TransformControls(this.activeCamera, this.renderer.domElement);
    this.transform.setSize(0.78);
    this.transform.addEventListener('dragging-changed', (e) => {
      const dragging = Boolean(e.value);
      this.gizmoDragging = dragging;
      this.orbit.enabled = !dragging;
      if (dragging) {
        useSceneStore.getState().commitHistorySnapshot();
      }
    });
    this.transform.addEventListener('objectChange', () => {
      this.syncTransformControlToStore();
    });
    const gizmoHelper = this.transform.getHelper();
    this.scene.add(gizmoHelper);

    // Bind pointer events
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('dblclick', this.handleDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Subscribe to scene store changes
    this.syncAllFromStore();
    this.lastUnsub = useSceneStore.subscribe(() => {
      this.syncAllFromStore();
    });

    this.animate();
  }

  setTrackingMetrics(fps: number, detectMs: number): void {
    this.trackingFps = fps;
    this.trackingMs = detectMs;
  }

  /** Feed real MediaPipe hand gesture snapshot every tracking frame. */
  applyGestureSnapshot(snapshot: GestureSnapshot): void {
    const store = useSceneStore.getState();
    const cal = store.calibration;

    if (!cal.gesturesEnabled || snapshot.hands.length === 0) {
      this.handCursorMesh.visible = false;
      this.handCursorNDC = null;
      this.lastHandPinching = false;
      this.handGrab = null;
      this.twoHandStart = null;
      return;
    }

    // Handle discrete gesture events (swipes, deliberate three-finger undo, open palm release)
    const ev = snapshot.lastEvent;
    if (ev && ev.accepted && ev.id !== this.lastProcessedGestureEventId) {
      this.lastProcessedGestureEventId = ev.id;
      if (ev.gesture === 'swipe_right' || ev.gesture === 'swipe_left') {
        const idx = TOOL_CYCLE.indexOf(store.activeTool);
        const dir = ev.gesture === 'swipe_right' ? 1 : -1;
        const nextIdx = (idx + dir + TOOL_CYCLE.length) % TOOL_CYCLE.length;
        store.setActiveTool(TOOL_CYCLE[nextIdx]);
        store.pushToast(`Gesture switched tool → ${TOOL_CYCLE[nextIdx].replace('_', ' ')}.`, 'info');
      } else if (ev.gesture === 'three_finger') {
        store.undo();
      } else if (ev.gesture === 'open_palm') {
        this.handGrab = null;
        this.twoHandStart = null;
        if (store.activeTool === 'draw' && store.activeStrokePoints.length >= 2) {
          this.commitActiveStroke(false);
        }
      }
    }

    // Two-hand proportional scale + translate + rotate when both hands engaged
    const th = snapshot.twoHand;
    if (th && th.active && store.selectedIds.length > 0) {
      const ws = store.getActiveWorkspace();
      const obj = ws.objects.find((o) => o.id === store.selectedIds[0] && !o.locked);
      if (obj) {
        if (!this.twoHandStart || this.twoHandStart.objectId !== obj.id) {
          store.commitHistorySnapshot();
          this.twoHandStart = {
            objectId: obj.id,
            distance: Math.max(0.05, th.distance),
            midpoint: [...th.midpoint],
            angleRad: th.angleRad,
            startScale: [...obj.scale],
            startPos: [...obj.position],
            startRotY: obj.rotation[1],
          };
        } else {
          const ratio = clamp(th.distance / this.twoHandStart.distance, 0.2, 5.0);
          const dx = (th.midpoint[0] - this.twoHandStart.midpoint[0]) * 6.5 * cal.cursorSensitivity;
          const dy = -(th.midpoint[1] - this.twoHandStart.midpoint[1]) * 5.0 * cal.cursorSensitivity;
          let dAngle = th.angleRad - this.twoHandStart.angleRad;
          if (dAngle > Math.PI) dAngle -= Math.PI * 2;
          if (dAngle < -Math.PI) dAngle += Math.PI * 2;

          store.updateObject(obj.id, {
            scale: [
              this.twoHandStart.startScale[0] * ratio,
              this.twoHandStart.startScale[1] * ratio,
              this.twoHandStart.startScale[2] * ratio,
            ],
            position: [
              this.twoHandStart.startPos[0] + dx,
              Math.max(0.05, this.twoHandStart.startPos[1] + dy),
              this.twoHandStart.startPos[2],
            ],
            rotation: [obj.rotation[0], this.twoHandStart.startRotY + dAngle * 1.4, obj.rotation[2]],
          });
        }
        return;
      }
    } else {
      this.twoHandStart = null;
    }

    // Dominant hand single-hand interaction
    const domHand =
      snapshot.hands.find((h) => h.handedness === cal.dominantHand) ?? snapshot.hands[0];
    const domState = snapshot.handStates[domHand.handedness];
    if (!domHand || !domState) return;

    const cursorPt = domState.pinching ? domHand.pinchPoint : domHand.indexTip;
    const ndcX = clamp((cursorPt.x * 2 - 1) * cal.cursorSensitivity, -1, 1);
    const ndcY = clamp((-(cursorPt.y * 2 - 1)) * cal.cursorSensitivity, -1, 1);
    this.handCursorNDC = new THREE.Vector2(ndcX, ndcY);

    const worldHit = this.raycastWorkspace(this.handCursorNDC, store.activeTool === 'draw');
    if (worldHit) {
      this.handCursorMesh.position.set(...worldHit.point);
      this.handCursorMesh.lookAt(this.activeCamera.position);
      this.handCursorMesh.visible = true;
      (this.handCursorMesh.material as THREE.MeshBasicMaterial).color.setHex(
        domState.pinching ? 0x34d399 : 0x22d3ee,
      );
      this.lastSnap = worldHit;
      this.lastHandHoverWorld = worldHit.point;
    }

    const isPinchOrFist = domState.pinching || domState.activeGesture === 'fist';
    const justPressed = domState.pinching && !this.lastHandPinching;
    const justReleased = !domState.pinching && this.lastHandPinching;

    // Handle active gesture actions based on current tool
    if (store.activeTool === 'box' && worldHit) {
      if (justPressed) {
        if (!store.pendingBox) {
          store.setPendingBox({
            stage: 'sizing_base',
            corner1: worldHit.point,
            corner2: worldHit.point,
            height: 0.25,
          });
        } else if (store.pendingBox.stage === 'sizing_base') {
          store.setPendingBox({ ...store.pendingBox, stage: 'sizing_height' });
        } else if (store.pendingBox.stage === 'sizing_height') {
          this.finalizePendingBox();
        }
      } else if (store.pendingBox && store.pendingBox.stage === 'sizing_base') {
        store.setPendingBox({ ...store.pendingBox, corner2: worldHit.point });
      } else if (store.pendingBox && store.pendingBox.stage === 'sizing_height') {
        const dy = Math.max(0.1, (1 - cursorPt.y) * 2.5);
        store.setPendingBox({ ...store.pendingBox, height: dy });
      }
    } else if (store.activeTool === 'draw' && worldHit) {
      if (domState.pinching && !store.activeStrokePaused) {
        this.appendStrokePoint(worldHit.point);
      } else if (justReleased && store.drawSubMode === 'freehand' && store.activeStrokePoints.length >= 3) {
        this.commitActiveStroke(false);
      }
    } else if ((store.activeTool === 'measure_distance' || store.activeTool === 'measure_angle') && worldHit) {
      if (justPressed) {
        this.addMeasurementPoint(worldHit.point);
      }
    } else if (
      ['sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'plane', 'polygon', 'extrude'].includes(store.activeTool) &&
      worldHit &&
      justPressed
    ) {
      this.spawnPrimitiveAt(store.activeTool, worldHit.point);
    } else {
      // Grab & translate selected/hovered object with pinch or closed fist
      if ((justPressed || (domState.activeGesture === 'fist' && !this.handGrab)) && worldHit) {
        const pickedId = this.pickObjectId(this.handCursorNDC);
        if (pickedId) {
          store.selectIds([pickedId]);
          const obj = store.getActiveWorkspace().objects.find((o) => o.id === pickedId && !o.locked);
          if (obj) {
            store.commitHistorySnapshot();
            this.handGrab = {
              objectId: obj.id,
              grabOffset: v3Sub(obj.position, worldHit.point),
              startPos: [...obj.position],
              hand: domHand.handedness,
            };
          }
        }
      } else if (this.handGrab && isPinchOrFist && worldHit) {
        const nextPos = v3Add(worldHit.point, this.handGrab.grabOffset);
        store.updateObject(this.handGrab.objectId, { position: [nextPos[0], Math.max(0.05, nextPos[1]), nextPos[2]] });
      } else if (this.handGrab && !isPinchOrFist) {
        this.handGrab = null;
      }
    }

    this.lastHandPinching = domState.pinching;
  }

  public finalizePendingBox(): void {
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

  public commitActiveStroke(asExtrudedSolid = false): void {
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
      store.pushToast(asExtrudedSolid ? 'Extruded closed sketch into 3D solid.' : 'Created closed profile shape.', 'ok');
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

  private spawnPrimitiveAt(tool: ToolId, point: Vec3): void {
    const store = useSceneStore.getState();
    const kind: PrimitiveKind =
      tool === 'extrude' ? 'extrusion' : (tool as PrimitiveKind);
    const params =
      kind === 'polygon'
        ? { sides: 6, radius: 0.6, extrudeDepth: 0.14, profile: regularPolygonProfile(6, 0.6) }
        : defaultParamsForKind(kind);
    const y = Math.max(initialYForKind(kind, params), point[1] + initialYForKind(kind, params));
    const obj = store.addObject(kind, {
      position: [point[0], y, point[2]],
      params,
    });
    store.pushToast(`Created ${obj.name}.`, 'ok');
    store.setActiveTool('select');
  }

  private appendStrokePoint(point: Vec3): void {
    const now = performance.now();
    const store = useSceneStore.getState();
    if (store.drawSubMode === 'freehand' && now - this.lastStrokeSampleMs < 24) return;
    const pts = store.activeStrokePoints;
    if (pts.length > 0 && v3Dist(pts[pts.length - 1], point) < 0.03) return;
    this.lastStrokeSampleMs = now;
    store.setActiveStrokePoints([...pts, point]);
  }

  private addMeasurementPoint(point: Vec3): void {
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    const draft = [...store.measurementDraftPoints, point];

    if (store.activeTool === 'measure_distance') {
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
    } else if (store.activeTool === 'measure_angle') {
      if (draft.length >= 3) {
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
  }

  private getDrawingPlane(planeKind: DrawPlaneKind, offset: number): THREE.Plane {
    if (planeKind === 'xy') return new THREE.Plane(new THREE.Vector3(0, 0, 1), -offset);
    if (planeKind === 'yz') return new THREE.Plane(new THREE.Vector3(1, 0, 0), -offset);
    return new THREE.Plane(new THREE.Vector3(0, 1, 0), -offset);
  }

  private raycastWorkspace(ndc: THREE.Vector2, forceDrawPlane = false): SnapResult | null {
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    this.raycaster.setFromCamera(ndc, this.activeCamera);

    if (forceDrawPlane) {
      const plane = this.getDrawingPlane(store.drawPlane, store.drawOffset);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(plane, hit)) {
        const p: Vec3 = [hit.x, hit.y, hit.z];
        return resolveSnapPoint(p, null, store.snapMode === 'grid' ? 'grid' : 'none', ws.gridStep);
      }
      return null;
    }

    const meshes = Array.from(this.meshMap.values())
      .filter((m) => m.group.visible)
      .map((m) => m.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const h = hits[0];
      const p: Vec3 = [h.point.x, h.point.y, h.point.z];
      return resolveSnapPoint(p, h.object as THREE.Mesh, store.snapMode, ws.gridStep);
    }

    const groundHit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, groundHit)) {
      const p: Vec3 = [
        clamp(groundHit.x, -14, 14),
        0,
        clamp(groundHit.z, -14, 14),
      ];
      return resolveSnapPoint(p, null, store.snapMode === 'none' ? 'none' : 'grid', ws.gridStep);
    }
    return null;
  }

  private pickObjectId(ndc: THREE.Vector2): string | null {
    this.raycaster.setFromCamera(ndc, this.activeCamera);
    const meshes = Array.from(this.meshMap.values())
      .filter((m) => m.group.visible)
      .map((m) => m.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      return (hits[0].object.userData?.objectId as string) ?? null;
    }
    return null;
  }

  private updatePointerNDC(ev: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.gizmoDragging) return;
    this.updatePointerNDC(ev);
    const store = useSceneStore.getState();

    // Mesh edit sub-element picking
    if (store.activeTool === 'edit_mesh') {
      this.raycaster.setFromCamera(this.pointerNDC, this.activeCamera);
      const hits = this.raycaster.intersectObjects(this.subElementMarkers, false);
      if (hits.length > 0) {
        const el = hits[0].object.userData.subElement as {
          index: number;
          vertexIndices: number[];
          centerWorld: Vec3;
          objectId: string;
        };
        store.setSelectedSubElement({
          mode: store.meshEditMode,
          objectId: el.objectId,
          index: el.index,
          vertexIndices: el.vertexIndices,
          center: el.centerWorld,
        });
        return;
      }
    }

    // Box interactive creation (corner1 -> width/depth -> height)
    if (store.activeTool === 'box') {
      const hit = this.raycastWorkspace(this.pointerNDC, false);
      if (!hit) return;
      if (!store.pendingBox) {
        this.boxDragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point[1]);
        store.setPendingBox({
          stage: 'sizing_base',
          corner1: hit.point,
          corner2: hit.point,
          height: 0.6,
        });
        this.orbit.enabled = false;
      } else if (store.pendingBox.stage === 'sizing_base') {
        store.setPendingBox({ ...store.pendingBox, stage: 'sizing_height' });
        this.orbit.enabled = false;
      } else if (store.pendingBox.stage === 'sizing_height') {
        this.finalizePendingBox();
        this.orbit.enabled = true;
      }
      return;
    }

    // Spatial drawing
    if (store.activeTool === 'draw') {
      const hit = this.raycastWorkspace(this.pointerNDC, true);
      if (!hit || store.activeStrokePaused) return;
      if (store.drawSubMode === 'freehand') {
        this.mouseDrawing = true;
        this.orbit.enabled = false;
        this.appendStrokePoint(hit.point);
      } else {
        this.appendStrokePoint(hit.point);
      }
      return;
    }

    // Measurements
    if (store.activeTool === 'measure_distance' || store.activeTool === 'measure_angle') {
      const hit = this.raycastWorkspace(this.pointerNDC, false);
      if (hit) {
        this.addMeasurementPoint(hit.point);
      }
      return;
    }

    // Instant primitive placement tools
    if (['sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'plane', 'polygon', 'extrude'].includes(store.activeTool)) {
      const hit = this.raycastWorkspace(this.pointerNDC, false);
      if (hit) this.spawnPrimitiveAt(store.activeTool, hit.point);
      return;
    }

    // Standard selection
    if (['select', 'translate', 'rotate', 'scale'].includes(store.activeTool)) {
      const picked = this.pickObjectId(this.pointerNDC);
      if (picked) {
        if (ev.shiftKey) store.toggleSelectId(picked);
        else store.selectIds([picked]);
      } else if (!ev.shiftKey) {
        store.clearSelection();
      }
    }
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    this.updatePointerNDC(ev);
    const store = useSceneStore.getState();

    if (store.activeTool === 'box' && store.pendingBox) {
      if (store.pendingBox.stage === 'sizing_base') {
        this.raycaster.setFromCamera(this.pointerNDC, this.activeCamera);
        const hit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.boxDragPlane, hit)) {
          const snap = resolveSnapPoint([hit.x, hit.y, hit.z], null, store.snapMode === 'grid' ? 'grid' : 'none', store.getActiveWorkspace().gridStep);
          store.setPendingBox({ ...store.pendingBox, corner2: snap.point });
        }
      } else if (store.pendingBox.stage === 'sizing_height') {
        const h = clamp((this.pointerNDC.y + 0.6) * 2.1, 0.15, 4.5);
        store.setPendingBox({ ...store.pendingBox, height: h });
      }
      return;
    }

    if (store.activeTool === 'draw' && this.mouseDrawing && !store.activeStrokePaused) {
      const hit = this.raycastWorkspace(this.pointerNDC, true);
      if (hit) this.appendStrokePoint(hit.point);
      return;
    }

    if (store.activeTool === 'measure_distance' || store.activeTool === 'measure_angle' || store.activeTool === 'draw') {
      const snap = this.raycastWorkspace(this.pointerNDC, store.activeTool === 'draw');
      this.lastSnap = snap;
      if (snap) {
        this.snapMarker.position.set(...snap.point);
        this.snapMarker.visible = true;
      } else {
        this.snapMarker.visible = false;
      }
    } else if (!this.handCursorNDC) {
      this.lastSnap = null;
      this.snapMarker.visible = false;
    }
  };

  private handlePointerUp = (): void => {
    const store = useSceneStore.getState();
    if (this.mouseDrawing) {
      this.mouseDrawing = false;
      this.orbit.enabled = true;
      if (store.drawSubMode === 'freehand' && store.activeStrokePoints.length >= 2) {
        this.commitActiveStroke(false);
      }
    }
    if (store.activeTool === 'box' && !store.pendingBox) {
      this.orbit.enabled = true;
    }
  };

  private handleDoubleClick = (): void => {
    const store = useSceneStore.getState();
    if (store.activeTool === 'draw' && store.activeStrokePoints.length >= 2) {
      this.commitActiveStroke(store.drawSubMode === 'closed_profile');
    } else if (store.activeTool === 'box' && store.pendingBox) {
      this.finalizePendingBox();
      this.orbit.enabled = true;
    }
  };

  private syncTransformControlToStore(): void {
    const attached = this.transform.object;
    if (!attached) return;
    const id = attached.userData?.objectId as string | undefined;
    if (!id) return;
    const p = attached.position;
    const r = attached.rotation;
    const s = attached.scale;
    useSceneStore.getState().updateObject(id, {
      position: [p.x, p.y, p.z],
      rotation: [r.x, r.y, r.z],
      scale: [Math.max(0.05, s.x), Math.max(0.05, s.y), Math.max(0.05, s.z)],
    });
  }

  private syncAllFromStore(): void {
    if (this.disposed) return;
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();

    // Camera projection swap
    const wantOrtho = store.cameraProjection === 'orthographic';
    if (wantOrtho && this.activeCamera !== this.orthoCamera) {
      this.orthoCamera.position.copy(this.perspCamera.position);
      this.orthoCamera.lookAt(this.orbit.target);
      this.activeCamera = this.orthoCamera;
      this.orbit.object = this.activeCamera;
      this.transform.camera = this.activeCamera;
      this.orbit.update();
    } else if (!wantOrtho && this.activeCamera !== this.perspCamera) {
      this.perspCamera.position.copy(this.orthoCamera.position);
      this.perspCamera.lookAt(this.orbit.target);
      this.activeCamera = this.perspCamera;
      this.orbit.object = this.activeCamera;
      this.transform.camera = this.activeCamera;
      this.orbit.update();
    }

    // Environment flags
    this.gridMesh.visible = store.showGrid;
    this.axesGroup.visible = store.showAxes;
    this.particles.visible = store.showParticles;
    this.scanEnabled = store.workspaceMode === 'creative';
    const gridUniforms = (this.gridMesh.material as THREE.ShaderMaterial).uniforms;
    gridUniforms.uScanEnabled.value = this.scanEnabled ? 1.0 : 0.0;

    // Drawing plane guide
    this.drawPlaneHelper.visible = store.activeTool === 'draw';
    if (store.activeTool === 'draw') {
      this.drawPlaneHelper.rotation.set(0, 0, 0);
      if (store.drawPlane === 'xy') {
        this.drawPlaneHelper.position.set(0, 1.2, store.drawOffset);
      } else if (store.drawPlane === 'yz') {
        this.drawPlaneHelper.rotation.y = Math.PI / 2;
        this.drawPlaneHelper.position.set(store.drawOffset, 1.2, 0);
      } else {
        this.drawPlaneHelper.rotation.x = -Math.PI / 2;
        this.drawPlaneHelper.position.set(0, store.drawOffset, 0);
      }
    }

    // Sync scene objects
    const selectedSet = new Set(store.selectedIds);
    const activeIds = new Set<string>();
    for (const obj of ws.objects) {
      if (obj.kind === 'group') continue;
      activeIds.add(obj.id);
      const isSelected = selectedSet.has(obj.id);
      const sig = geometrySignature(obj);
      let entry = this.meshMap.get(obj.id);

      if (!entry) {
        const geo = buildGeometry(obj.kind, obj.params);
        const mat = createHologramMaterial(obj.color, obj.opacity, isSelected);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.objectId = obj.id;
        const edgeGeo = new THREE.EdgesGeometry(geo, 30);
        const edgeMat = new THREE.LineBasicMaterial({
          color: isSelected ? 0xedf2f7 : new THREE.Color(obj.color),
          transparent: true,
          opacity: isSelected ? 0.92 : 0.48,
        });
        const edges = new THREE.LineSegments(edgeGeo, edgeMat);
        const group = new THREE.Group();
        group.userData.objectId = obj.id;
        group.add(mesh);
        group.add(edges);
        this.objectsRoot.add(group);
        entry = { group, mesh, edges, signature: sig };
        this.meshMap.set(obj.id, entry);
      } else if (entry.signature !== sig) {
        entry.mesh.geometry.dispose();
        entry.edges.geometry.dispose();
        const nextGeo = buildGeometry(obj.kind, obj.params);
        entry.mesh.geometry = nextGeo;
        entry.edges.geometry = new THREE.EdgesGeometry(nextGeo, 30);
        entry.signature = sig;
      }

      if (!this.gizmoDragging || this.transform.object !== entry.group) {
        entry.group.position.set(...obj.position);
        entry.group.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ');
        entry.group.scale.set(...obj.scale);
      }
      entry.group.visible = obj.visible;

      const mat = entry.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uColor.value.set(obj.color);
      mat.uniforms.uOpacity.value = obj.wireframe ? 0.04 : obj.opacity;
      mat.uniforms.uSelected.value = isSelected ? 1.0 : 0.0;
      mat.uniforms.uScanEnabled.value = this.scanEnabled ? 1.0 : 0.0;

      const edgeMat = entry.edges.material as THREE.LineBasicMaterial;
      edgeMat.color.set(isSelected ? '#edf2f7' : obj.color);
      edgeMat.opacity = isSelected ? 0.94 : obj.wireframe ? 0.85 : 0.55;
    }

    // Dispose deleted objects
    for (const [id, entry] of this.meshMap.entries()) {
      if (!activeIds.has(id)) {
        if (this.transform.object === entry.group) this.transform.detach();
        this.objectsRoot.remove(entry.group);
        entry.mesh.geometry.dispose();
        (entry.mesh.material as THREE.Material).dispose();
        entry.edges.geometry.dispose();
        (entry.edges.material as THREE.Material).dispose();
        this.meshMap.delete(id);
      }
    }

    // Attach TransformControls
    const mode = store.activeTool;
    const primaryId = store.selectedIds[0];
    const primaryEntry = primaryId ? this.meshMap.get(primaryId) : undefined;
    if (
      primaryEntry &&
      (mode === 'translate' || mode === 'rotate' || mode === 'scale') &&
      !ws.objects.find((o) => o.id === primaryId)?.locked
    ) {
      this.transform.setMode(mode);
      if (this.transform.object !== primaryEntry.group) {
        this.transform.attach(primaryEntry.group);
      }
      this.transform.enabled = true;
    } else {
      this.transform.detach();
      this.transform.enabled = false;
    }

    // Sync pending box preview
    this.syncPendingBoxPreview(store.pendingBox);

    // Sync active stroke preview
    this.syncActiveStrokePreview(store.activeStrokePoints);

    // Sync measurement lines
    this.syncMeasurementsGeometry(ws.measurements, store.measurementDraftPoints, store.showMeasurements);

    // Sync sub-element edit handles
    this.syncSubElements(ws.objects, store.selectedIds[0], store.activeTool === 'edit_mesh', store.meshEditMode, store.selectedSubElement?.index ?? null);

    // Focus camera on selected object when requested
    if (store.focusCounter !== this.lastFocusCounter) {
      this.lastFocusCounter = store.focusCounter;
      this.focusSelection();
    }
  }

  private syncPendingBoxPreview(pb: ReturnType<typeof useSceneStore.getState>['pendingBox']): void {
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

  private syncActiveStrokePreview(pts: Vec3[]): void {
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

  private syncMeasurementsGeometry(
    records: MeasurementRecord[],
    draft: Vec3[],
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
    this.draftMeasureLine = null;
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
      const geo = new THREE.BufferGeometry().setFromPoints(r.points.map((p) => new THREE.Vector3(...p)));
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
        const geo = new THREE.BufferGeometry().setFromPoints(draft.map((p) => new THREE.Vector3(...p)));
        this.draftMeasureLine = new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({ color: 0x22d3ee }),
        );
        this.measurementsGroup.add(this.draftMeasureLine);
      }
    }
  }

  private syncSubElements(
    objects: SceneObjectData[],
    primaryId: string | undefined,
    active: boolean,
    mode: 'vertex' | 'edge' | 'face',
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
    const handles = extractSubElements(obj, mode).slice(0, 160);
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

  private focusSelection(): void {
    const store = useSceneStore.getState();
    const id = store.selectedIds[0];
    if (!id) {
      this.orbit.target.set(0, 0.55, 0);
      this.activeCamera.position.set(4.2, 3.1, 4.9);
      this.orbit.update();
      return;
    }
    const entry = this.meshMap.get(id);
    if (!entry) return;
    const box = new THREE.Box3().setFromObject(entry.group);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const radius = Math.max(0.8, size.length() * 0.5);
    const dir = new THREE.Vector3().subVectors(this.activeCamera.position, this.orbit.target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(1, 0.7, 1).normalize();
    this.orbit.target.copy(center);
    this.activeCamera.position.copy(center).addScaledVector(dir, radius * 3.1);
    this.orbit.update();
  }

  private projectToScreen(point: Vec3): { x: number; y: number; visible: boolean } {
    const v = new THREE.Vector3(...point).project(this.activeCamera);
    return {
      x: (v.x * 0.5 + 0.5) * this.lastWidth,
      y: (-v.y * 0.5 + 0.5) * this.lastHeight,
      visible: v.z >= -1 && v.z <= 1,
    };
  }

  private emitLabels(): void {
    if (!this.onLabels) return;
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    const labels: ProjectedLabel[] = [];

    if (store.showMeasurements) {
      for (const r of ws.measurements) {
        if (r.kind === 'distance' && r.points.length >= 2) {
          const mid: Vec3 = [
            (r.points[0][0] + r.points[1][0]) * 0.5,
            (r.points[0][1] + r.points[1][1]) * 0.5 + 0.14,
            (r.points[0][2] + r.points[1][2]) * 0.5,
          ];
          const p = this.projectToScreen(mid);
          if (p.visible) {
            labels.push({
              id: r.id,
              x: p.x,
              y: p.y,
              text: formatLength(r.value, ws.unit, ws.calibrationFactor, ws.scaleCalibrated),
              kind: 'distance',
            });
          }
        } else if (r.kind === 'angle' && r.points.length >= 3) {
          const p = this.projectToScreen([r.points[1][0], r.points[1][1] + 0.18, r.points[1][2]]);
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

    if (store.pendingBox) {
      const pb = store.pendingBox;
      const w = Math.max(0.08, Math.abs(pb.corner2[0] - pb.corner1[0]));
      const d = Math.max(0.08, Math.abs(pb.corner2[2] - pb.corner1[2]));
      const p = this.projectToScreen([
        (pb.corner1[0] + pb.corner2[0]) * 0.5,
        pb.corner1[1] + pb.height + 0.22,
        (pb.corner1[2] + pb.corner2[2]) * 0.5,
      ]);
      if (p.visible) {
        labels.push({
          id: 'pending-box',
          x: p.x,
          y: p.y,
          text: `${formatLength(w, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)} × ${formatLength(pb.height, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)} × ${formatLength(d, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}`,
          kind: 'hint',
        });
      }
    }

    if (this.lastSnap && (store.activeTool.startsWith('measure') || store.activeTool === 'draw')) {
      const p = this.projectToScreen(this.lastSnap.point);
      if (p.visible) {
        labels.push({
          id: 'snap-tag',
          x: p.x + 14,
          y: p.y - 14,
          text: this.lastSnap.label,
          kind: 'snap',
        });
      }
    }

    this.onLabels(labels);
  }

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.lastWidth = w;
    this.lastHeight = h;
    const aspect = w / h;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const frustum = 6.2;
    this.orthoCamera.left = (-frustum * aspect) / 2;
    this.orthoCamera.right = (frustum * aspect) / 2;
    this.orthoCamera.top = frustum / 2;
    this.orthoCamera.bottom = -frustum / 2;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(w, h);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const frameStart = performance.now();
    const elapsed = this.clock.getElapsedTime();

    // Update subtle hologram scan uniforms
    if (this.scanEnabled) {
      const gMat = this.gridMesh.material as THREE.ShaderMaterial;
      gMat.uniforms.uTime.value = elapsed;
      for (const entry of this.meshMap.values()) {
        const m = entry.mesh.material as THREE.ShaderMaterial;
        m.uniforms.uTime.value = elapsed;
      }
      if (this.particles.visible) {
        this.particles.rotation.y = elapsed * 0.018;
      }
    }

    this.orbit.update();
    this.renderer.render(this.scene, this.activeCamera);
    this.emitLabels();

    const frameMs = performance.now() - frameStart;
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length > 45) this.frameTimes.shift();

    const now = performance.now();
    if (now - this.lastTelemetryTime > 380) {
      const dtAvg = this.frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.frameTimes.length);
      // Use wall-clock smoothed FPS counter for accurate reporting
      const wallFps = Math.round(clamp(this.lastInstantFps, 1, 120));
      const quality: PerformanceTelemetry['adaptiveQuality'] =
        wallFps >= 48 ? 'high' : wallFps >= 28 ? 'balanced' : 'performance';

      // Adaptive DPR tuning for Intel Iris Xe
      const targetPr = quality === 'performance' ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.5);
      if (Math.abs(targetPr - this.currentPixelRatio) > 0.1) {
        this.currentPixelRatio = targetPr;
        this.renderer.setPixelRatio(targetPr);
      }

      const info = this.renderer.info.render;
      useSceneStore.getState().setTelemetry({
        fps: wallFps,
        frameMs: Number(dtAvg.toFixed(1)),
        trackingFps: this.trackingFps,
        trackingMs: Number(this.trackingMs.toFixed(1)),
        pixelRatio: this.currentPixelRatio,
        adaptiveQuality: quality,
        triangleCount: info.triangles,
        objectCount: this.meshMap.size,
        drawCalls: info.calls,
      });
      this.lastTelemetryTime = now;
    }
  };

  private lastInstantFps = 60;
  private rafPrev = performance.now();

  public tickFpsCounter(now: number): void {
    const dt = now - this.rafPrev;
    this.rafPrev = now;
    if (dt > 1 && dt < 2000) {
      this.lastInstantFps = this.lastInstantFps * 0.85 + (1000 / dt) * 0.15;
    }
  }

  public getLastHandHoverWorld(): Vec3 | null {
    return this.lastHandHoverWorld;
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.lastUnsub?.();
    this.resizeObserver.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('dblclick', this.handleDoubleClick);
    this.orbit.dispose();
    this.transform.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
