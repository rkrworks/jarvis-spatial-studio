import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type {
  GestureSnapshot,
  PerformanceTelemetry,
  SceneObjectData,
  SnapResult,
  ToolId,
  Vec3,
} from '../types/spatial';
import { clamp } from '../geometry/math';
import { buildGeometry } from '../geometry/primitives';
import { useSceneStore } from '../scene/sceneStore';
import {
  createAmbientParticles,
  createHologramMaterial,
  createPrecisionAxes,
  createSpatialGridMesh,
} from './hologramMaterials';
import { ViewportPicker } from './viewportPicking';
import { ViewportOverlays, type ProjectedLabel } from './viewportOverlays';
import {
  commitStrokeToStore,
  createToolRegistry,
  finalizePendingBoxInStore,
  type ToolContext,
  type ToolController,
} from './tools';

export type { ProjectedLabel } from './viewportOverlays';

interface SceneNodeEntry {
  id: string;
  kind: SceneObjectData['kind'];
  group: THREE.Group;
  mesh: THREE.Mesh | null;
  edges: THREE.LineSegments | null;
  geometryRevision: number;
}

const TOOL_CYCLE: ToolId[] = [
  'select', 'translate', 'rotate', 'scale', 'box', 'sphere', 'cylinder', 'draw', 'measure_distance',
];

/**
 * Decoupled Three.js viewport engine (F2 + F3 + F4):
 * - Selective Zustand slice subscriptions (telemetry updates trigger zero scene syncs!).
 * - Geometry rebuilds strictly keyed on numeric `geometryRevision` (no JSON.stringify).
 * - Real nested `THREE.Group` hierarchy mirroring `parentId`.
 * - Unified `ToolController` state machine driven by mouse, keyboard, and hands.
 */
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
  private objectsRoot: THREE.Group;
  private picker = new ViewportPicker();
  private overlays: ViewportOverlays;
  private tools: Record<ToolId, ToolController> = createToolRegistry();
  private toolContext: ToolContext;

  private nodeMap = new Map<string, SceneNodeEntry>();
  private unsubscribers: Array<() => void> = [];
  private pointerNDC = new THREE.Vector2();

  private rafId = 0;
  private disposed = false;
  private clock = new THREE.Clock();
  private gizmoDragging = false;
  private scanEnabled = true;
  private pointerDownClient: { x: number; y: number } | null = null;
  private pointerDragged = false;
  private lastWasTwoHand = false;

  // Hand state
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
  private lastSnap: SnapResult | null = null;
  private lastHandHoverWorld: Vec3 | null = null;

  // Performance telemetry
  private frameTimes: number[] = [];
  private lastTelemetryTime = 0;
  private currentPixelRatio = 1;
  private trackingFps = 0;
  private trackingMs = 0;
  private lastInstantFps = 60;
  private rafPrev = performance.now();
  private resizeObserver: ResizeObserver;
  private lastWidth = 1;
  private lastHeight = 1;

  // Counters used in profiling / tests to confirm selective sync (F2)
  public syncCounts = {
    objects: 0,
    selection: 0,
    environment: 0,
    overlays: 0,
  };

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

    this.scene.add(new THREE.AmbientLight(0xdbeafe, 0.6));
    const keyLight = new THREE.DirectionalLight(0x7dd3fc, 0.9);
    keyLight.position.set(5, 8, 6);
    this.scene.add(keyLight);

    this.gridMesh = createSpatialGridMesh(26);
    this.scene.add(this.gridMesh);
    this.axesGroup = createPrecisionAxes(4.2);
    this.scene.add(this.axesGroup);
    this.particles = createAmbientParticles(140);
    this.scene.add(this.particles);

    this.objectsRoot = new THREE.Group();
    this.objectsRoot.name = 'scene_graph_root';
    this.scene.add(this.objectsRoot);

    this.overlays = new ViewportOverlays(this.scene);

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
        useSceneStore.getState().beginTransaction('Transform object');
      } else {
        useSceneStore.getState().commitTransaction();
      }
    });
    this.transform.addEventListener('objectChange', () => {
      this.syncTransformControlToStore();
    });
    this.scene.add(this.transform.getHelper());

    this.toolContext = {
      getCamera: () => this.activeCamera,
      getPickableMeshes: () => this.getPickableMeshes(),
      getSubElementMarkers: () => this.overlays.subElementMarkers,
      picker: this.picker,
      setOrbitEnabled: (enabled) => {
        this.orbit.enabled = enabled;
      },
      setSnapFeedback: (snap) => {
        this.lastSnap = snap;
        if (snap) {
          this.overlays.snapMarker.position.set(snap.point[0], snap.point[1], snap.point[2]);
          this.overlays.snapMarker.visible = true;
        } else {
          this.overlays.snapMarker.visible = false;
        }
      },
      commitPendingBox: () => finalizePendingBoxInStore(),
      commitActiveStroke: (asExtruded) => commitStrokeToStore(asExtruded),
    };

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('dblclick', this.handleDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Initial sync across all slices
    this.syncEnvironment();
    this.syncObjects();
    this.syncSelectionAndGizmo();
    this.syncDrawPlane();
    this.syncMeasurements();
    this.syncSubElements();

    this.subscribeSlices();
    this.animate();
  }

  private getActiveTool(): ToolController {
    return this.tools[useSceneStore.getState().activeTool];
  }

  private getPickableMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    this.objectsRoot.traverse((node) => {
      if (node instanceof THREE.Mesh && node.userData?.objectId && node.visible) {
        // Confirm ancestors are visible too
        let curr: THREE.Object3D | null = node.parent;
        let vis = true;
        while (curr && curr !== this.objectsRoot) {
          if (!curr.visible) {
            vis = false;
            break;
          }
          curr = curr.parent;
        }
        if (vis) meshes.push(node);
      }
    });
    return meshes;
  }

  /**
   * Selective slice subscriptions (F2).
   * High-frequency `telemetry` updates never enter any of these listeners.
   */
  private subscribeSlices(): void {
    const sub = useSceneStore.subscribe;

    // 1. Active workspace objects
    this.unsubscribers.push(
      sub(
        (s) => s.workspaces.find((w) => w.id === s.activeWorkspaceId)?.objects,
        () => {
          this.syncObjects();
          this.syncSelectionAndGizmo();
          this.syncSubElements();
        },
      ),
    );

    // 2. Selection & active tool (gizmo attachment)
    this.unsubscribers.push(
      sub(
        (s) => ({ selectedIds: s.selectedIds, activeTool: s.activeTool }),
        () => {
          this.syncSelectionAndGizmo();
          this.syncDrawPlane();
          this.syncSubElements();
        },
        {
          equalityFn: (a, b) =>
            a.activeTool === b.activeTool &&
            a.selectedIds.length === b.selectedIds.length &&
            a.selectedIds.every((id, i) => id === b.selectedIds[i]),
        },
      ),
    );

    // 3. Environment & projection toggles
    this.unsubscribers.push(
      sub(
        (s) => ({
          cameraProjection: s.cameraProjection,
          showGrid: s.showGrid,
          showAxes: s.showAxes,
          showParticles: s.showParticles,
          workspaceMode: s.workspaceMode,
        }),
        () => this.syncEnvironment(),
        {
          equalityFn: (a, b) =>
            a.cameraProjection === b.cameraProjection &&
            a.showGrid === b.showGrid &&
            a.showAxes === b.showAxes &&
            a.showParticles === b.showParticles &&
            a.workspaceMode === b.workspaceMode,
        },
      ),
    );

    // 4. Drawing plane guide
    this.unsubscribers.push(
      sub(
        (s) => ({ drawPlane: s.drawPlane, drawOffset: s.drawOffset, activeTool: s.activeTool }),
        () => this.syncDrawPlane(),
        {
          equalityFn: (a, b) =>
            a.drawPlane === b.drawPlane &&
            a.drawOffset === b.drawOffset &&
            a.activeTool === b.activeTool,
        },
      ),
    );

    // 5. Pending box preview
    this.unsubscribers.push(
      sub(
        (s) => s.pendingBox,
        (pb) => {
          this.syncCounts.overlays++;
          this.overlays.updatePendingBox(pb);
        },
      ),
    );

    // 6. Active stroke preview
    this.unsubscribers.push(
      sub(
        (s) => s.activeStrokePoints,
        (pts) => {
          this.syncCounts.overlays++;
          this.overlays.updateStrokePreview(pts);
        },
      ),
    );

    // 7. Measurements & draft points
    this.unsubscribers.push(
      sub(
        (s) => ({
          measurements: s.workspaces.find((w) => w.id === s.activeWorkspaceId)?.measurements,
          draft: s.measurementDraftPoints,
          show: s.showMeasurements,
        }),
        () => this.syncMeasurements(),
        {
          equalityFn: (a, b) =>
            a.measurements === b.measurements && a.draft === b.draft && a.show === b.show,
        },
      ),
    );

    // 8. Mesh edit sub-elements
    this.unsubscribers.push(
      sub(
        (s) => ({ mode: s.meshEditMode, sel: s.selectedSubElement }),
        () => this.syncSubElements(),
        { equalityFn: (a, b) => a.mode === b.mode && a.sel?.index === b.sel?.index },
      ),
    );

    // 9. Focus camera requests
    this.unsubscribers.push(
      sub(
        (s) => s.focusCounter,
        () => this.focusSelection(),
      ),
    );
  }

  private syncEnvironment(): void {
    if (this.disposed) return;
    this.syncCounts.environment++;
    const store = useSceneStore.getState();

    const wantOrtho = store.cameraProjection === 'orthographic';
    if (wantOrtho && this.activeCamera !== this.orthoCamera) {
      // B26: Preserve framing distance & zoom when switching Perspective -> Orthographic.
      const dist = this.perspCamera.position.distanceTo(this.orbit.target);
      const visibleHeight = 2 * dist * Math.tan((this.perspCamera.fov * Math.PI) / 360);
      const aspect = this.lastWidth / this.lastHeight;
      this.orthoCamera.position.copy(this.perspCamera.position);
      this.orthoCamera.left = (-visibleHeight * aspect) / 2;
      this.orthoCamera.right = (visibleHeight * aspect) / 2;
      this.orthoCamera.top = visibleHeight / 2;
      this.orthoCamera.bottom = -visibleHeight / 2;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
      this.orthoCamera.lookAt(this.orbit.target);
      this.activeCamera = this.orthoCamera;
      this.orbit.object = this.activeCamera;
      this.transform.camera = this.activeCamera;
      this.orbit.update();
    } else if (!wantOrtho && this.activeCamera !== this.perspCamera) {
      const visibleHeight = (this.orthoCamera.top - this.orthoCamera.bottom) / Math.max(0.05, this.orthoCamera.zoom);
      const dist = Math.max(0.6, visibleHeight / (2 * Math.tan((this.perspCamera.fov * Math.PI) / 360)));
      const dir = new THREE.Vector3().subVectors(this.orthoCamera.position, this.orbit.target).normalize();
      if (dir.lengthSq() < 0.01) dir.set(1, 0.7, 1).normalize();
      this.perspCamera.position.copy(this.orbit.target).addScaledVector(dir, dist);
      this.perspCamera.lookAt(this.orbit.target);
      this.activeCamera = this.perspCamera;
      this.orbit.object = this.activeCamera;
      this.transform.camera = this.activeCamera;
      this.orbit.update();
    }

    this.gridMesh.visible = store.showGrid;
    this.axesGroup.visible = store.showAxes;
    this.particles.visible = store.showParticles;
    this.scanEnabled = store.workspaceMode === 'creative';
    const gridUniforms = (this.gridMesh.material as THREE.ShaderMaterial).uniforms;
    gridUniforms.uScanEnabled.value = this.scanEnabled ? 1.0 : 0.0;
  }

  private syncDrawPlane(): void {
    const s = useSceneStore.getState();
    this.overlays.updateDrawPlane(s.activeTool === 'draw', s.drawPlane, s.drawOffset);
  }

  private syncMeasurements(): void {
    this.syncCounts.overlays++;
    const s = useSceneStore.getState();
    const ws = s.getActiveWorkspace();
    this.overlays.updateMeasurements(ws.measurements, s.measurementDraftPoints, s.showMeasurements);
  }

  private syncSubElements(): void {
    const s = useSceneStore.getState();
    const ws = s.getActiveWorkspace();
    this.overlays.updateSubElements(
      ws.objects,
      s.selectedIds[0],
      s.activeTool === 'edit_mesh',
      s.meshEditMode,
      s.selectedSubElement?.index ?? null,
    );
  }

  /** Sync real nested `THREE.Group` scene graph (F3) using numeric `geometryRevision` (F2). */
  private syncObjects(): void {
    if (this.disposed) return;
    this.syncCounts.objects++;
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    const objects = ws.objects;
    const activeIds = new Set<string>();

    // Pass 1: create or update node geometry/local transforms
    for (const obj of objects) {
      activeIds.add(obj.id);
      const rev = obj.geometryRevision ?? 1;
      let entry = this.nodeMap.get(obj.id);

      if (!entry || entry.kind !== obj.kind) {
        if (entry) {
          this.disposeNode(entry);
        }
        const group = new THREE.Group();
        group.name = obj.name;
        group.userData.objectId = obj.id;
        let mesh: THREE.Mesh | null = null;
        let edges: THREE.LineSegments | null = null;

        if (obj.kind !== 'group') {
          const geo = buildGeometry(obj.kind, obj.params);
          const mat = createHologramMaterial(obj.color, obj.opacity, false);
          mesh = new THREE.Mesh(geo, mat);
          mesh.userData.objectId = obj.id;
          const edgeGeo = new THREE.EdgesGeometry(geo, 30);
          const edgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color(obj.color),
            transparent: true,
            opacity: 0.48,
          });
          edges = new THREE.LineSegments(edgeGeo, edgeMat);
          group.add(mesh);
          group.add(edges);
        }

        this.objectsRoot.add(group);
        entry = { id: obj.id, kind: obj.kind, group, mesh, edges, geometryRevision: rev };
        this.nodeMap.set(obj.id, entry);
      } else if (entry.mesh && entry.edges && entry.geometryRevision !== rev) {
        entry.mesh.geometry.dispose();
        entry.edges.geometry.dispose();
        const nextGeo = buildGeometry(obj.kind, obj.params);
        entry.mesh.geometry = nextGeo;
        entry.edges.geometry = new THREE.EdgesGeometry(nextGeo, 30);
        entry.geometryRevision = rev;
      }

      if (!this.gizmoDragging || this.transform.object !== entry.group) {
        entry.group.position.set(obj.position[0], obj.position[1], obj.position[2]);
        entry.group.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2], 'XYZ');
        entry.group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
      }
      entry.group.visible = obj.visible;
      entry.group.name = obj.name;
    }

    // Pass 2: remove deleted nodes
    for (const [id, entry] of this.nodeMap.entries()) {
      if (!activeIds.has(id)) {
        this.disposeNode(entry);
        this.nodeMap.delete(id);
      }
    }

    // Pass 3: wire parent-child THREE.Group hierarchy
    for (const obj of objects) {
      const entry = this.nodeMap.get(obj.id);
      if (!entry) continue;
      const desiredParent =
        obj.parentId && this.nodeMap.has(obj.parentId) && obj.parentId !== obj.id
          ? this.nodeMap.get(obj.parentId)!.group
          : this.objectsRoot;
      if (entry.group.parent !== desiredParent) {
        desiredParent.add(entry.group);
      }
    }
  }

  private disposeNode(entry: SceneNodeEntry): void {
    if (this.transform.object === entry.group) {
      this.transform.detach();
    }
    // Re-parent surviving children to root before removing this group
    while (entry.group.children.length > 0) {
      const child = entry.group.children[0];
      if (child === entry.mesh || child === entry.edges) {
        entry.group.remove(child);
      } else {
        this.objectsRoot.add(child);
      }
    }
    entry.group.parent?.remove(entry.group);
    if (entry.mesh) {
      entry.mesh.geometry.dispose();
      (entry.mesh.material as THREE.Material).dispose();
    }
    if (entry.edges) {
      entry.edges.geometry.dispose();
      (entry.edges.material as THREE.Material).dispose();
    }
  }

  private syncSelectionAndGizmo(): void {
    if (this.disposed) return;
    this.syncCounts.selection++;
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    const selectedSet = new Set(store.selectedIds);

    for (const obj of ws.objects) {
      const entry = this.nodeMap.get(obj.id);
      if (!entry || !entry.mesh || !entry.edges) continue;
      const isSelected = selectedSet.has(obj.id);
      const mat = entry.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uColor.value.set(obj.color);
      mat.uniforms.uOpacity.value = obj.wireframe ? 0.04 : obj.opacity;
      mat.uniforms.uSelected.value = isSelected ? 1.0 : 0.0;
      mat.uniforms.uScanEnabled.value = this.scanEnabled ? 1.0 : 0.0;

      const edgeMat = entry.edges.material as THREE.LineBasicMaterial;
      edgeMat.color.set(isSelected ? '#edf2f7' : obj.color);
      edgeMat.opacity = isSelected ? 0.94 : obj.wireframe ? 0.85 : 0.48;
    }

    const mode = store.activeTool;
    const primaryId = store.selectedIds[0];
    const primaryEntry = primaryId ? this.nodeMap.get(primaryId) : undefined;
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
  }

  setTrackingMetrics(fps: number, detectMs: number): void {
    this.trackingFps = fps;
    this.trackingMs = detectMs;
  }

  /** B21: Clear all transient hand cursor, grab, and two-hand state (e.g. when stopping camera). */
  public clearHandState(): void {
    this.overlays.handCursorMesh.visible = false;
    if (this.lastHandPinching) {
      this.getActiveTool().onCancel(this.toolContext);
      this.lastHandPinching = false;
    }
    if (this.twoHandStart) {
      useSceneStore.getState().commitTransaction();
      this.twoHandStart = null;
    }
    this.lastWasTwoHand = false;
    this.lastHandHoverWorld = null;
  }

  /** Feed real MediaPipe hand gesture snapshot into the unified tool state machine. */
  applyGestureSnapshot(snapshot: GestureSnapshot): void {
    const store = useSceneStore.getState();
    const cal = store.calibration;

    if (!cal.gesturesEnabled || snapshot.hands.length === 0) {
      this.clearHandState();
      return;
    }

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
        this.getActiveTool().onCancel(this.toolContext);
        if (this.twoHandStart) {
          store.commitTransaction();
          this.twoHandStart = null;
        }
        if (store.activeTool === 'draw' && store.activeStrokePoints.length >= 2) {
          commitStrokeToStore(false);
        }
      }
    }

    // Two-hand proportional scale + translate + rotate (single undo transaction)
    const th = snapshot.twoHand;
    if (th && th.active && store.selectedIds.length > 0) {
      const ws = store.getActiveWorkspace();
      const obj = ws.objects.find((o) => o.id === store.selectedIds[0] && !o.locked);
      if (obj) {
        // B20: Reset stale single-hand pinch state entering two-hand mode.
        this.lastHandPinching = false;
        this.lastWasTwoHand = true;
        if (!this.twoHandStart || this.twoHandStart.objectId !== obj.id) {
          store.beginTransaction(`Two-hand transform ${obj.name}`);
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
    } else if (this.twoHandStart || this.lastWasTwoHand) {
      if (this.twoHandStart) {
        store.commitTransaction();
        this.twoHandStart = null;
      }
      // B20: Reset pinch state leaving two-hand mode so release never fires a stray click.
      this.lastWasTwoHand = false;
      this.lastHandPinching = true;
      return;
    }

    const domHand =
      snapshot.hands.find((h) => h.handedness === cal.dominantHand) ?? snapshot.hands[0];
    const domState = snapshot.handStates[domHand.handedness];
    if (!domHand || !domState) return;

    const cursorPt = domState.pinching ? domHand.pinchPoint : domHand.indexTip;
    const ndcX = clamp((cursorPt.x * 2 - 1) * cal.cursorSensitivity, -1, 1);
    const ndcY = clamp((-(cursorPt.y * 2 - 1)) * cal.cursorSensitivity, -1, 1);
    const ndc = new THREE.Vector2(ndcX, ndcY);

    const worldHit = this.picker.raycastWorkspace(
      ndc,
      this.activeCamera,
      this.getPickableMeshes(),
      store.activeTool === 'draw',
    );
    if (worldHit) {
      this.overlays.handCursorMesh.position.set(...worldHit.point);
      this.overlays.handCursorMesh.lookAt(this.activeCamera.position);
      this.overlays.handCursorMesh.visible = true;
      (this.overlays.handCursorMesh.material as THREE.MeshBasicMaterial).color.setHex(
        domState.pinching ? 0x34d399 : 0x22d3ee,
      );
      this.lastSnap = worldHit;
      this.lastHandHoverWorld = worldHit.point;
    }

    const tool = this.getActiveTool();
    const justPressed = domState.pinching && !this.lastHandPinching;
    const justReleased = !domState.pinching && this.lastHandPinching;
    const toolEvent = { source: 'hand' as const, ndc, rawCursorY: cursorPt.y };

    if (justPressed) {
      tool.onDown(toolEvent, this.toolContext);
    } else if (domState.pinching) {
      tool.onMove(toolEvent, this.toolContext);
    } else if (justReleased) {
      tool.onUp(toolEvent, this.toolContext);
    } else {
      tool.onMove(toolEvent, this.toolContext);
    }

    this.lastHandPinching = domState.pinching;
  }

  public finalizePendingBox(): void {
    finalizePendingBoxInStore();
  }

  public commitActiveStroke(asExtrudedSolid = false): void {
    commitStrokeToStore(asExtrudedSolid);
  }

  private updatePointerNDC(ev: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  // B13: Only commit click/placement/select actions on pointerup if pointer moved < 4 px!
  private isImmediateDragTool(): boolean {
    const tool = useSceneStore.getState().activeTool;
    return tool === 'draw' && useSceneStore.getState().drawSubMode === 'freehand';
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.gizmoDragging) return;
    this.updatePointerNDC(ev);
    this.pointerDownClient = { x: ev.clientX, y: ev.clientY };
    this.pointerDragged = false;
    if (this.isImmediateDragTool()) {
      this.getActiveTool().onDown(
        { source: 'mouse', ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey },
        this.toolContext,
      );
    }
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    this.updatePointerNDC(ev);
    if (this.pointerDownClient && !this.pointerDragged) {
      if (Math.hypot(ev.clientX - this.pointerDownClient.x, ev.clientY - this.pointerDownClient.y) >= 4) {
        this.pointerDragged = true;
      }
    }
    this.getActiveTool().onMove(
      { source: 'mouse', ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey },
      this.toolContext,
    );
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    this.updatePointerNDC(ev);
    const wasImmediate = this.isImmediateDragTool();
    const moved = this.pointerDragged;
    this.pointerDownClient = null;
    this.pointerDragged = false;

    if (wasImmediate) {
      this.getActiveTool().onUp(
        { source: 'mouse', ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey },
        this.toolContext,
      );
    } else if (!moved && !this.gizmoDragging) {
      // Pure click (< 4px movement): run down + up cleanly so orbiting never clears selection or spawns!
      const evData = { source: 'mouse' as const, ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey };
      const tool = this.getActiveTool();
      tool.onDown(evData, this.toolContext);
      tool.onUp(evData, this.toolContext);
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

  private focusSelection(): void {
    const store = useSceneStore.getState();
    const id = store.selectedIds[0];
    if (!id) {
      this.orbit.target.set(0, 0.55, 0);
      this.activeCamera.position.set(4.2, 3.1, 4.9);
      if (this.activeCamera instanceof THREE.OrthographicCamera) {
        this.activeCamera.zoom = 1;
        this.activeCamera.updateProjectionMatrix();
      }
      this.orbit.update();
      return;
    }
    const entry = this.nodeMap.get(id);
    if (!entry) return;
    const box = new THREE.Box3().setFromObject(entry.group);
    if (box.isEmpty()) {
      box.setFromCenterAndSize(entry.group.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(1, 1, 1));
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const radius = Math.max(0.5, size.length() * 0.5);
    const dir = new THREE.Vector3().subVectors(this.activeCamera.position, this.orbit.target).normalize();
    if (dir.lengthSq() < 0.01) dir.set(1, 0.7, 1).normalize();
    this.orbit.target.copy(center);
    this.activeCamera.position.copy(center).addScaledVector(dir, radius * 3.1);
    // B26: Also fit zoom cleanly in orthographic projection!
    if (this.activeCamera instanceof THREE.OrthographicCamera) {
      const frustumH = this.activeCamera.top - this.activeCamera.bottom;
      const targetSpan = Math.max(size.y, size.x / Math.max(0.5, this.lastWidth / this.lastHeight)) * 1.6;
      this.activeCamera.zoom = clamp(frustumH / Math.max(0.2, targetSpan), 0.15, 25);
      this.activeCamera.updateProjectionMatrix();
    }
    this.orbit.update();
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

    if (this.scanEnabled) {
      const gMat = this.gridMesh.material as THREE.ShaderMaterial;
      gMat.uniforms.uTime.value = elapsed;
      for (const entry of this.nodeMap.values()) {
        if (entry.mesh) {
          (entry.mesh.material as THREE.ShaderMaterial).uniforms.uTime.value = elapsed;
        }
      }
      if (this.particles.visible) {
        this.particles.rotation.y = elapsed * 0.018;
      }
    }

    this.orbit.update();
    this.renderer.render(this.scene, this.activeCamera);

    if (this.onLabels) {
      const store = useSceneStore.getState();
      const ws = store.getActiveWorkspace();
      const labels = this.overlays.collectProjectedLabels(
        this.activeCamera,
        this.lastWidth,
        this.lastHeight,
        {
          measurements: ws.measurements,
          showMeasurements: store.showMeasurements,
          pendingBox: store.pendingBox,
          lastSnap: this.lastSnap,
          showSnapTag:
            store.activeTool.startsWith('measure') || store.activeTool === 'draw',
          unit: ws.unit,
          calibrationFactor: ws.calibrationFactor,
          scaleCalibrated: ws.scaleCalibrated,
        },
      );
      this.onLabels(labels);
    }

    const frameMs = performance.now() - frameStart;
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length > 45) this.frameTimes.shift();

    const now = performance.now();
    if (now - this.lastTelemetryTime > 380) {
      const dtAvg = this.frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.frameTimes.length);
      const wallFps = Math.round(clamp(this.lastInstantFps, 1, 120));
      const quality: PerformanceTelemetry['adaptiveQuality'] =
        wallFps >= 48 ? 'high' : wallFps >= 28 ? 'balanced' : 'performance';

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
        objectCount: this.nodeMap.size,
        drawCalls: info.calls,
      });
      this.lastTelemetryTime = now;
    }
  };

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
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.resizeObserver.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('dblclick', this.handleDoubleClick);
    this.orbit.dispose();
    this.transform.dispose();
    this.overlays.dispose();
    this.scene.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.Points
      ) {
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
