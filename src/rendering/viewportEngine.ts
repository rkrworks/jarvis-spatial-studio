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
import { useCadStore, type ViewPreset } from '../scene/cadStore';
import {
  CAD_COLORS,
  createCadAxes,
  createCadBodyMaterial,
  createCadGrid,
  createSectionPlaneIndicator,
} from './cadMaterials';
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

export interface BoxSelectRect {
  left: number;
  top: number;
  width: number;
  height: number;
  crossing: boolean;
}

/**
 * Calm, professional CAD 3D Viewport Engine (Phase 2 + Phase 3 Features 5, 6, 9, 10).
 * - Matte studio lighting & satin solid PBR bodies with crisp feature edges (zero neon/particles/scan lines).
 * - Selective Zustand subscriptions & numeric `geometryRevision` rebuilds (F2).
 * - Real nested `THREE.Group` hierarchy (F3).
 * - Unified `ToolController` input state machine (F4).
 * - Hover pre-highlight, Shift+drag window/crossing box select (Feature 5).
 * - ViewCube / standard views, zoom to cursor, zoom to fit, orbit pivot (Feature 6).
 * - Section clipping plane with indicator (Feature 9).
 * - Pre-commit gesture action cue (Feature 10).
 */
export class SpatialViewportEngine {
  private container: HTMLElement;
  private onLabels?: (labels: ProjectedLabel[]) => void;
  private onBoxSelect?: (rect: BoxSelectRect | null) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private orbit: OrbitControls;
  private transform: TransformControls;

  private gridHelper: THREE.GridHelper;
  private axesGroup: THREE.Group;
  private objectsRoot: THREE.Group;
  private sectionPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  private sectionIndicator: THREE.Group;
  private activeClippingPlanes: THREE.Plane[] = [];

  private picker = new ViewportPicker();
  private overlays: ViewportOverlays;
  private tools: Record<ToolId, ToolController> = createToolRegistry();
  private toolContext: ToolContext;

  private nodeMap = new Map<string, SceneNodeEntry>();
  private unsubscribers: Array<() => void> = [];
  private pointerNDC = new THREE.Vector2();

  private rafId = 0;
  private disposed = false;
  private gizmoDragging = false;
  private pointerDownClient: { x: number; y: number } | null = null;
  private pointerDragged = false;
  private boxSelecting = false;
  private boxStartClient: { x: number; y: number } | null = null;
  private hoveredObjectId: string | null = null;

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
  private lastWasTwoHand = false;
  private lastSnap: SnapResult | null = null;
  private lastHandHoverWorld: Vec3 | null = null;

  // Telemetry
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

  public syncCounts = { objects: 0, selection: 0, environment: 0, overlays: 0 };

  constructor(
    container: HTMLElement,
    onLabels?: (labels: ProjectedLabel[]) => void,
    onBoxSelect?: (rect: BoxSelectRect | null) => void,
  ) {
    this.container = container;
    this.onLabels = onLabels;
    this.onBoxSelect = onBoxSelect;
    this.lastWidth = Math.max(1, container.clientWidth);
    this.lastHeight = Math.max(1, container.clientHeight);

    const theme = useCadStore.getState().theme;
    const palette = CAD_COLORS[theme];

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(palette.viewportBg);

    this.currentPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.setSize(this.lastWidth, this.lastHeight);
    this.renderer.domElement.id = 'viewport-canvas';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D CAD viewport');
    container.appendChild(this.renderer.domElement);

    const aspect = this.lastWidth / this.lastHeight;
    this.perspCamera = new THREE.PerspectiveCamera(40, aspect, 0.05, 200);
    this.perspCamera.position.set(4.0, 3.0, 4.6);

    const frustum = 5.4;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.05,
      200,
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera = this.perspCamera;

    // Calm 3-point CAD studio lighting
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8b95a1, 1.15));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
    keyLight.position.set(6, 10, 7);
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xdce6f2, 0.5);
    rimLight.position.set(-7, 4, -6);
    this.scene.add(rimLight);

    this.gridHelper = createCadGrid(12, 24, theme);
    this.scene.add(this.gridHelper);
    this.axesGroup = createCadAxes(3.6);
    this.scene.add(this.axesGroup);

    this.sectionIndicator = createSectionPlaneIndicator();
    this.scene.add(this.sectionIndicator);

    this.objectsRoot = new THREE.Group();
    this.objectsRoot.name = 'scene_graph_root';
    this.scene.add(this.objectsRoot);

    this.overlays = new ViewportOverlays(this.scene);

    this.orbit = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.enableZoom = false; // Handled manually for zoom-to-cursor (Feature 6)!
    this.orbit.target.set(0, 0.5, 0);
    this.orbit.maxDistance = 60;
    this.orbit.minDistance = 0.25;
    this.orbit.update();

    this.transform = new TransformControls(this.activeCamera, this.renderer.domElement);
    this.transform.setSize(0.75);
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
    dom.addEventListener('wheel', this.handleWheel, { passive: false });
    dom.addEventListener('dblclick', this.handleDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.syncEnvironment();
    this.syncSectionPlane();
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

  private subscribeSlices(): void {
    const sub = useSceneStore.subscribe;
    const csub = useCadStore.subscribe;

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
    this.unsubscribers.push(
      sub(
        (s) => ({
          cameraProjection: s.cameraProjection,
          showGrid: s.showGrid,
          showAxes: s.showAxes,
        }),
        () => this.syncEnvironment(),
        {
          equalityFn: (a, b) =>
            a.cameraProjection === b.cameraProjection &&
            a.showGrid === b.showGrid &&
            a.showAxes === b.showAxes,
        },
      ),
    );
    this.unsubscribers.push(
      csub(
        (s) => s.theme,
        () => this.syncEnvironment(),
      ),
    );
    this.unsubscribers.push(
      csub(
        (s) => s.sectionView,
        () => this.syncSectionPlane(),
      ),
    );
    this.unsubscribers.push(
      csub(
        (s) => s.pendingView,
        (pv) => {
          if (pv) this.applyStandardView(pv.view);
        },
      ),
    );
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
    this.unsubscribers.push(
      sub(
        (s) => s.pendingBox,
        (pb) => {
          this.syncCounts.overlays++;
          this.overlays.updatePendingBox(pb);
        },
      ),
    );
    this.unsubscribers.push(
      sub(
        (s) => s.activeStrokePoints,
        (pts) => {
          this.syncCounts.overlays++;
          this.overlays.updateStrokePreview(pts);
        },
      ),
    );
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
    this.unsubscribers.push(
      sub(
        (s) => ({ mode: s.meshEditMode, sel: s.selectedSubElement }),
        () => this.syncSubElements(),
        { equalityFn: (a, b) => a.mode === b.mode && a.sel?.index === b.sel?.index },
      ),
    );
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
    const theme = useCadStore.getState().theme;
    const palette = CAD_COLORS[theme];

    this.scene.background = new THREE.Color(palette.viewportBg);
    this.scene.remove(this.gridHelper);
    this.gridHelper.geometry.dispose();
    (Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material]
    ).forEach((m) => m.dispose());
    this.gridHelper = createCadGrid(12, 24, theme);
    this.gridHelper.visible = store.showGrid;
    this.scene.add(this.gridHelper);

    this.axesGroup.visible = store.showAxes;

    const wantOrtho = store.cameraProjection === 'orthographic';
    if (wantOrtho && this.activeCamera !== this.orthoCamera) {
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
      const visibleHeight =
        (this.orthoCamera.top - this.orthoCamera.bottom) / Math.max(0.05, this.orthoCamera.zoom);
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

    this.syncSelectionAndGizmo();
  }

  /** Feature 9: Section view clipping plane + indicator quad. */
  private syncSectionPlane(): void {
    const sv = useCadStore.getState().sectionView;
    if (!sv.enabled) {
      this.activeClippingPlanes = [];
      this.sectionIndicator.visible = false;
    } else {
      const normal =
        sv.axis === 'x'
          ? new THREE.Vector3(-1, 0, 0)
          : sv.axis === 'y'
            ? new THREE.Vector3(0, -1, 0)
            : new THREE.Vector3(0, 0, -1);
      this.sectionPlane.set(normal, sv.offset);
      this.activeClippingPlanes = [this.sectionPlane];

      this.sectionIndicator.visible = true;
      this.sectionIndicator.rotation.set(0, 0, 0);
      if (sv.axis === 'x') {
        this.sectionIndicator.rotation.y = Math.PI / 2;
        this.sectionIndicator.position.set(sv.offset, 0.8, 0);
      } else if (sv.axis === 'y') {
        this.sectionIndicator.rotation.x = Math.PI / 2;
        this.sectionIndicator.position.set(0, sv.offset, 0);
      } else {
        this.sectionIndicator.position.set(0, 0.8, sv.offset);
      }
    }

    for (const entry of this.nodeMap.values()) {
      if (entry.mesh) {
        const mat = entry.mesh.material as THREE.MeshStandardMaterial;
        mat.clippingPlanes = this.activeClippingPlanes;
        mat.needsUpdate = true;
      }
      if (entry.edges) {
        const em = entry.edges.material as THREE.LineBasicMaterial;
        em.clippingPlanes = this.activeClippingPlanes;
        em.needsUpdate = true;
      }
    }
  }

  /** Feature 6: Standard CAD views triggered from ViewCube or number keys. */
  public applyStandardView(view: ViewPreset): void {
    const target = this.orbit.target.clone();
    const dist = Math.max(2.5, this.activeCamera.position.distanceTo(target));
    const dirs: Record<ViewPreset, THREE.Vector3> = {
      top: new THREE.Vector3(0, 1, 0.001),
      bottom: new THREE.Vector3(0, -1, 0.001),
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
      left: new THREE.Vector3(-1, 0, 0),
      iso: new THREE.Vector3(1, 0.78, 1.15).normalize(),
    };
    this.activeCamera.position.copy(target).addScaledVector(dirs[view].normalize(), dist);
    this.activeCamera.lookAt(target);
    this.orbit.update();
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

  private syncObjects(): void {
    if (this.disposed) return;
    this.syncCounts.objects++;
    const ws = useSceneStore.getState().getActiveWorkspace();
    const objects = ws.objects;
    const activeIds = new Set<string>();
    const theme = useCadStore.getState().theme;
    const palette = CAD_COLORS[theme];

    for (const obj of objects) {
      activeIds.add(obj.id);
      const rev = obj.geometryRevision ?? 1;
      let entry = this.nodeMap.get(obj.id);

      if (!entry || entry.kind !== obj.kind) {
        if (entry) this.disposeNode(entry);
        const group = new THREE.Group();
        group.name = obj.name;
        group.userData.objectId = obj.id;
        let mesh: THREE.Mesh | null = null;
        let edges: THREE.LineSegments | null = null;

        if (obj.kind !== 'group') {
          const geo = buildGeometry(obj.kind, obj.params);
          const bodyColor = obj.color || palette.defaultBody;
          const mat = createCadBodyMaterial(bodyColor, obj.opacity, this.activeClippingPlanes);
          mesh = new THREE.Mesh(geo, mat);
          mesh.userData.objectId = obj.id;
          const edgeGeo = new THREE.EdgesGeometry(geo, 38);
          const edgeMat = new THREE.LineBasicMaterial({
            color: new THREE.Color(palette.edgeDefault),
            transparent: true,
            opacity: 0.72,
            clippingPlanes: this.activeClippingPlanes,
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
        entry.edges.geometry = new THREE.EdgesGeometry(nextGeo, 38);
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

    for (const [id, entry] of this.nodeMap.entries()) {
      if (!activeIds.has(id)) {
        this.disposeNode(entry);
        this.nodeMap.delete(id);
      }
    }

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
    if (this.transform.object === entry.group) this.transform.detach();
    while (entry.group.children.length > 0) {
      const child = entry.group.children[0];
      if (child === entry.mesh || child === entry.edges) entry.group.remove(child);
      else this.objectsRoot.add(child);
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
    const palette = CAD_COLORS[useCadStore.getState().theme];

    for (const obj of ws.objects) {
      const entry = this.nodeMap.get(obj.id);
      if (!entry || !entry.mesh || !entry.edges) continue;
      const isSelected = selectedSet.has(obj.id);
      const isHovered = this.hoveredObjectId === obj.id && !isSelected;

      const mat = entry.mesh.material as THREE.MeshStandardMaterial;
      const baseColor = new THREE.Color(obj.color || palette.defaultBody);
      if (isSelected) {
        baseColor.lerp(new THREE.Color(palette.selectionTint), 0.35);
      } else if (isHovered) {
        baseColor.lerp(new THREE.Color(palette.hoverTint), 0.25);
      }
      mat.color.copy(baseColor);
      mat.wireframe = obj.wireframe;
      mat.transparent = obj.opacity < 0.99;
      mat.opacity = Math.max(0.15, obj.opacity);

      const em = entry.edges.material as THREE.LineBasicMaterial;
      em.color.set(
        isSelected ? palette.edgeSelected : isHovered ? palette.edgeHover : palette.edgeDefault,
      );
      em.opacity = isSelected || isHovered ? 0.98 : 0.72;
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
    useCadStore.getState().setHandActionCue('Camera stopped — mouse & keyboard active.');
  }

  /** Feature 6 + New Gestures #1/#2: Continuous clamped camera zoom driven by two-index hands (never scales objects). */
  public applyHandCameraZoom(zoomDelta: number): void {
    const cam = this.activeCamera;
    if (cam instanceof THREE.OrthographicCamera) {
      if (zoomDelta !== 0) {
        cam.zoom = clamp(cam.zoom * (1 + zoomDelta), 0.15, 25);
        cam.updateProjectionMatrix();
      }
      useCadStore.getState().setCameraZoomPct(Math.round(cam.zoom * 100));
      return;
    }
    const target = this.orbit.target.clone();
    const offset = cam.position.clone().sub(target);
    const curDist = Math.max(0.1, offset.length());
    if (zoomDelta !== 0) {
      const nextDist = clamp(curDist * (1 - zoomDelta), 0.45, 45);
      offset.setLength(nextDist);
      cam.position.copy(target).add(offset);
      this.orbit.update();
      // Baseline reference distance = 5.0 m -> 100%
      useCadStore.getState().setCameraZoomPct(Math.round((5.0 / nextDist) * 100));
    } else {
      useCadStore.getState().setCameraZoomPct(Math.round((5.0 / curDist) * 100));
    }
  }

  /** Continuous two-hand camera pan/scale/orbit when NO object is selected. */
  public applyHandCameraTransform(dDist: number, dx: number, dy: number, dAngle: number): void {
    if (Math.abs(dDist) > 0.004) {
      this.applyHandCameraZoom(dDist * 2.2);
    }
    const target = this.orbit.target;
    const cam = this.activeCamera;
    if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
      const right = new THREE.Vector3().subVectors(target, cam.position).cross(cam.up).normalize();
      const up = new THREE.Vector3().copy(cam.up).normalize();
      const shift = right.multiplyScalar(-dx * 3.5).add(up.multiplyScalar(dy * 3.5));
      cam.position.add(shift);
      target.add(shift);
    }
    if (Math.abs(dAngle) > 0.01) {
      const offset = cam.position.clone().sub(target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), -dAngle * 0.8);
      cam.position.copy(target).add(offset);
    }
    this.orbit.update();
  }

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
      if (ev.gesture === 'open_palm') {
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

    // Two-index continuous camera zoom takes priority and never scales objects
    if (snapshot.cameraZoomDelta && Math.abs(snapshot.cameraZoomDelta) > 1e-4) {
      this.lastHandPinching = false;
      this.applyHandCameraZoom(snapshot.cameraZoomDelta);
      useCadStore.getState().setHandActionCue(
        snapshot.cameraZoomDelta > 0 ? 'Two-index → Zoom IN' : 'Two-index → Zoom OUT',
      );
      return;
    }

    const th = snapshot.twoHand;
    if (th && th.active) {
      if (store.selectedIds.length === 0) {
        // Control camera cleanly when nothing is selected (Feature 96 + complete two_hand_* wiring!)
        this.lastHandPinching = false;
        this.lastWasTwoHand = true;
        this.applyHandCameraTransform(th.deltaDistance, th.deltaMidpoint[0], th.deltaMidpoint[1], th.deltaAngleRad);
        useCadStore.getState().setHandActionCue('Two-hand → Camera Zoom / Pan / Orbit');
        return;
      }
      const ws = store.getActiveWorkspace();
      const obj = ws.objects.find((o) => o.id === store.selectedIds[0] && !o.locked);
      if (obj) {
        this.lastHandPinching = false;
        this.lastWasTwoHand = true;
        useCadStore.getState().setHandActionCue(`Two-hand → Scale / Rotate "${obj.name}"`);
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
      this.lastWasTwoHand = false;
      this.lastHandPinching = true;
      return;
    }

    const domHand =
      snapshot.hands.find((h) => h.handedness === cal.dominantHand) ?? snapshot.hands[0];
    const domState = snapshot.handStates[domHand.handedness];
    if (!domHand || !domState) return;

    const cursorPt = domState.pinching ? domHand.pinchPoint : domHand.indexTip;
    const ndc = new THREE.Vector2(
      clamp((cursorPt.x * 2 - 1) * cal.cursorSensitivity, -1, 1),
      clamp((-(cursorPt.y * 2 - 1)) * cal.cursorSensitivity, -1, 1),
    );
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
      (this.overlays.handCursorMesh.material as THREE.MeshBasicMaterial).color.set(
        domState.pinching ? '#1E7E4E' : '#1668C5',
      );
      this.lastSnap = worldHit;
      this.lastHandHoverWorld = worldHit.point;
    }

    // Feature 10: On-screen pre-commit action cue
    const cueAction =
      domState.activeGesture === 'three_finger'
        ? 'Hold 3 fingers → Undo'
        : domState.activeGesture === 'open_palm'
          ? 'Open palm → Cancel / release'
          : store.activeTool === 'measure_distance'
            ? 'Pinch → Place measurement point'
            : store.activeTool === 'draw'
              ? 'Pinch & move → Draw stroke'
              : worldHit?.objectId
                ? `Pinch → Grab / select "${store.getActiveWorkspace().objects.find((o) => o.id === worldHit.objectId)?.name ?? 'body'}"`
                : `Pinch → ${store.activeTool.replace('_', ' ')}`;
    useCadStore.getState().setHandActionCue(cueAction);

    const tool = this.getActiveTool();
    const justPressed = domState.pinching && !this.lastHandPinching;
    const justReleased = !domState.pinching && this.lastHandPinching;
    const toolEvent = { source: 'hand' as const, ndc, rawCursorY: cursorPt.y };

    if (justPressed) tool.onDown(toolEvent, this.toolContext);
    else if (domState.pinching) tool.onMove(toolEvent, this.toolContext);
    else if (justReleased) tool.onUp(toolEvent, this.toolContext);
    else tool.onMove(toolEvent, this.toolContext);

    this.lastHandPinching = domState.pinching;
  }

  public finalizePendingBox(): void {
    finalizePendingBoxInStore();
  }

  public commitActiveStroke(asExtrudedSolid = false): void {
    commitStrokeToStore(asExtrudedSolid);
  }

  private updatePointerNDC(ev: PointerEvent | WheelEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  /** Feature 6: Zoom smoothly toward the pointed cursor location. */
  private handleWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    this.updatePointerNDC(ev);
    const zoomFactor = ev.deltaY < 0 ? 0.88 : 1.14;
    const hit = this.picker.raycastWorkspace(
      this.pointerNDC,
      this.activeCamera,
      this.getPickableMeshes(),
      false,
    );

    if (this.activeCamera instanceof THREE.OrthographicCamera) {
      this.activeCamera.zoom = clamp(this.activeCamera.zoom / zoomFactor, 0.12, 30);
      this.activeCamera.updateProjectionMatrix();
      return;
    }

    const pivot = hit ? new THREE.Vector3(...hit.point) : this.orbit.target.clone();
    const cam = this.activeCamera;
    const offset = cam.position.clone().sub(pivot).multiplyScalar(zoomFactor);
    if (offset.length() >= 0.25 && offset.length() <= 60) {
      cam.position.copy(pivot).add(offset);
      this.orbit.target.lerp(pivot, ev.deltaY < 0 ? 0.16 : 0.04);
      this.orbit.update();
    }
  };

  private isImmediateDragTool(): boolean {
    const tool = useSceneStore.getState().activeTool;
    return tool === 'draw' && useSceneStore.getState().drawSubMode === 'freehand';
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.gizmoDragging) return;
    this.updatePointerNDC(ev);
    this.pointerDownClient = { x: ev.clientX, y: ev.clientY };
    this.pointerDragged = false;

    // Feature 5: Shift + drag starts box selection (window or crossing)
    if (ev.shiftKey && useSceneStore.getState().activeTool === 'select') {
      this.boxSelecting = true;
      this.boxStartClient = { x: ev.clientX, y: ev.clientY };
      this.orbit.enabled = false;
      return;
    }

    if (this.isImmediateDragTool()) {
      this.getActiveTool().onDown(
        { source: 'mouse', ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey },
        this.toolContext,
      );
    }
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    this.updatePointerNDC(ev);

    if (this.boxSelecting && this.boxStartClient) {
      const rect = this.container.getBoundingClientRect();
      const x1 = this.boxStartClient.x - rect.left;
      const y1 = this.boxStartClient.y - rect.top;
      const x2 = ev.clientX - rect.left;
      const y2 = ev.clientY - rect.top;
      this.onBoxSelect?.({
        left: Math.min(x1, x2),
        top: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
        crossing: x2 < x1,
      });
      return;
    }

    if (this.pointerDownClient && !this.pointerDragged) {
      if (Math.hypot(ev.clientX - this.pointerDownClient.x, ev.clientY - this.pointerDownClient.y) >= 4) {
        this.pointerDragged = true;
      }
    }

    // Feature 5: Hover pre-highlight
    const pickedHover = this.picker.pickObjectId(
      this.pointerNDC,
      this.activeCamera,
      this.getPickableMeshes(),
    );
    if (pickedHover !== this.hoveredObjectId) {
      this.hoveredObjectId = pickedHover;
      this.syncSelectionAndGizmo();
    }

    this.getActiveTool().onMove(
      { source: 'mouse', ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey },
      this.toolContext,
    );
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    this.updatePointerNDC(ev);

    if (this.boxSelecting && this.boxStartClient) {
      const rect = this.container.getBoundingClientRect();
      const minX = Math.min(this.boxStartClient.x, ev.clientX) - rect.left;
      const maxX = Math.max(this.boxStartClient.x, ev.clientX) - rect.left;
      const minY = Math.min(this.boxStartClient.y, ev.clientY) - rect.top;
      const maxY = Math.max(this.boxStartClient.y, ev.clientY) - rect.top;

      const selected: string[] = [];
      const corner = new THREE.Vector3();
      for (const [id, entry] of this.nodeMap.entries()) {
        if (!entry.mesh || !entry.group.visible) continue;
        const box = new THREE.Box3().setFromObject(entry.mesh);
        const center = box.getCenter(corner).project(this.activeCamera);
        const sx = (center.x * 0.5 + 0.5) * this.lastWidth;
        const sy = (-center.y * 0.5 + 0.5) * this.lastHeight;
        if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
          selected.push(id);
        }
      }
      if (selected.length > 0) useSceneStore.getState().selectIds(selected);
      this.boxSelecting = false;
      this.boxStartClient = null;
      this.onBoxSelect?.(null);
      this.orbit.enabled = true;
      return;
    }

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
      const evData = { source: 'mouse' as const, ndc: this.pointerNDC.clone(), shiftKey: ev.shiftKey };
      const tool = this.getActiveTool();
      tool.onDown(evData, this.toolContext);
      tool.onUp(evData, this.toolContext);
    }
  };

  private handleDoubleClick = (ev: MouseEvent): void => {
    const store = useSceneStore.getState();
    if (store.activeTool === 'draw' && store.activeStrokePoints.length >= 2) {
      this.commitActiveStroke(store.drawSubMode === 'closed_profile');
      return;
    }
    if (store.activeTool === 'box' && store.pendingBox) {
      this.finalizePendingBox();
      this.orbit.enabled = true;
      return;
    }
    // Feature 6: Double-click sets orbit pivot to the pointed spot!
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const hit = this.picker.raycastWorkspace(ndc, this.activeCamera, this.getPickableMeshes(), false);
    if (hit) {
      this.orbit.target.set(hit.point[0], hit.point[1], hit.point[2]);
      this.orbit.update();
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
      this.orbit.target.set(0, 0.5, 0);
      this.activeCamera.position.set(4.0, 3.0, 4.6);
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
      box.setFromCenterAndSize(
        entry.group.getWorldPosition(new THREE.Vector3()),
        new THREE.Vector3(1, 1, 1),
      );
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const radius = Math.max(0.5, size.length() * 0.5);
    const dir = new THREE.Vector3()
      .subVectors(this.activeCamera.position, this.orbit.target)
      .normalize();
    if (dir.lengthSq() < 0.01) dir.set(1, 0.7, 1).normalize();
    this.orbit.target.copy(center);
    this.activeCamera.position.copy(center).addScaledVector(dir, radius * 3.1);
    if (this.activeCamera instanceof THREE.OrthographicCamera) {
      const frustumH = this.activeCamera.top - this.activeCamera.bottom;
      const targetSpan =
        Math.max(size.y, size.x / Math.max(0.5, this.lastWidth / this.lastHeight)) * 1.6;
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

    const frustum = 5.4;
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
    dom.removeEventListener('wheel', this.handleWheel);
    dom.removeEventListener('dblclick', this.handleDoubleClick);
    this.orbit.dispose();
    this.transform.dispose();
    this.overlays.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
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
