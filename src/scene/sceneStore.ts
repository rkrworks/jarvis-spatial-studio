import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  type CalibrationSettings,
  type CameraProjection,
  type DrawPlaneKind,
  type DrawSubMode,
  type MeasurementRecord,
  type MeshEditMode,
  type PendingBoxCreation,
  type PerformanceTelemetry,
  type PrimitiveKind,
  type SceneObjectData,
  type SceneWorkspace,
  type SelectedSubElement,
  type SnapMode,
  type ToastItem,
  type ToolId,
  type UnitKind,
  type Vec3,
  type WorkspaceMode,
} from '../types/spatial';
import { DEFAULT_CALIBRATION } from '../gestures/gestureEngine';
import { defaultParamsForKind, initialYForKind, primitiveDisplayName } from '../geometry/primitives';
import {
  combineObjectsGeometry,
  extrudeObjectByDelta,
  isWatertightSolid,
  mirrorObjectGeometry,
  moveSubElementVertices,
  performBooleanCSG,
  separateObjectGeometry,
  subdivideObjectGeometry,
  type BooleanOp,
} from '../geometry/operations';
import { migrateWorkspace, migrateWorkspaceList } from './migrations';
import { loadWorkspacesFromIDB, saveWorkspacesToIDB } from './indexedDbStorage';
import {
  AddMeasurementCommand,
  AddObjectsCommand,
  HistoryManager,
  RemoveMeasurementsCommand,
  RemoveObjectsCommand,
  ReplaceSceneObjectsCommand,
  SetUnitCommand,
  UpdateObjectCommand,
  type SceneMutationContext,
} from './history';
import { getDescendants, isEffectivelyLocked } from './sceneGraph';

const STORAGE_KEY_WORKSPACES = 'jarvis_spatial_workspaces_v1';
const STORAGE_KEY_ACTIVE = 'jarvis_spatial_active_ws_v1';
/** Bumped to v3 after rolling back strict 2.0 cm metric pinch gate to working 0.42/0.58 ratio pinch. */
const STORAGE_KEY_CALIBRATION = 'jarvis_spatial_calibration_v3';

let idCounter = 1;
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;
}

const DEFAULT_COLORS = ['#22d3ee', '#38bdf8', '#60a5fa', '#2dd4bf', '#93c5fd', '#e2e8f0'];

export const historyManager = new HistoryManager(100);

export function createStarterWorkspace(): SceneWorkspace {
  const now = Date.now();
  return {
    schemaVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
    id: 'ws_default',
    name: 'Core Lab',
    unit: 'cm',
    gridSize: 12,
    gridDivisions: 24,
    gridStep: 0.25,
    scaleCalibrated: false,
    calibrationFactor: 1,
    updatedAt: now,
    objects: [
      {
        id: 'obj_starter_frame',
        name: 'Reference Block',
        kind: 'box',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, Math.PI / 8, 0],
        scale: [1, 1, 1],
        color: '#B8C2CC',
        opacity: 1.0,
        wireframe: false,
        visible: true,
        locked: false,
        params: { width: 1.1, height: 1.1, depth: 1.1 },
        geometryRevision: 1,
        createdAt: now,
      },
      {
        id: 'obj_starter_ring',
        name: 'Collar Ring',
        kind: 'torus',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#A0AAB5',
        opacity: 1.0,
        wireframe: false,
        visible: true,
        locked: false,
        params: { radius: 1.25, tube: 0.08, segments: 42 },
        geometryRevision: 1,
        createdAt: now + 1,
      },
      {
        id: 'obj_starter_core',
        name: 'Axis Shaft',
        kind: 'cylinder',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#C7CFD7',
        opacity: 1.0,
        wireframe: false,
        visible: true,
        locked: false,
        params: { radiusTop: 0.28, radiusBottom: 0.28, height: 1.4, sides: 24 },
        geometryRevision: 1,
        createdAt: now + 2,
      },
    ],
    measurements: [],
  };
}

function loadWorkspaces(): { workspaces: SceneWorkspace[]; activeId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_WORKSPACES);
    const active = localStorage.getItem(STORAGE_KEY_ACTIVE);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const migrated = migrateWorkspaceList(parsed);
      if (migrated.length > 0) {
        const chosen = migrated.some((w) => w.id === active) ? active! : migrated[0].id;
        return { workspaces: migrated, activeId: chosen };
      }
    }
  } catch {
    // Fallback to clean starter
  }
  const starter = createStarterWorkspace();
  return { workspaces: [starter], activeId: starter.id };
}

function loadCalibration(): CalibrationSettings {
  try {
    // Discard v1 and overly strict v2 (2.0 cm metric gate) cached settings.
    localStorage.removeItem('jarvis_spatial_calibration_v1');
    localStorage.removeItem('jarvis_spatial_calibration_v2');
    const raw = localStorage.getItem(STORAGE_KEY_CALIBRATION);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CalibrationSettings>;
      return {
        ...DEFAULT_CALIBRATION,
        ...parsed,
        pinchEnterRatio: Math.min(0.75, Math.max(0.18, parsed.pinchEnterRatio ?? DEFAULT_CALIBRATION.pinchEnterRatio)),
        pinchExitRatio: Math.min(0.90, Math.max(0.28, parsed.pinchExitRatio ?? DEFAULT_CALIBRATION.pinchExitRatio)),
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return { ...DEFAULT_CALIBRATION };
}

function bumpGeometryRevision(prev: SceneObjectData, patch: Partial<SceneObjectData>): number {
  const rev = prev.geometryRevision ?? 1;
  const geomChanged =
    (patch.kind !== undefined && patch.kind !== prev.kind) ||
    patch.params !== undefined;
  return geomChanged ? rev + 1 : rev;
}

interface HistoryMeta {
  canUndo: boolean;
  canRedo: boolean;
  historyRevision: number;
  pastLabels: string[];
  futureLabels: string[];
}

interface SceneStoreState extends HistoryMeta {
  workspaces: SceneWorkspace[];
  activeWorkspaceId: string;
  selectedIds: string[];

  // Tooling & viewport state
  workspaceMode: WorkspaceMode;
  activeTool: ToolId;
  cameraProjection: CameraProjection;
  snapMode: SnapMode;
  showGrid: boolean;
  showAxes: boolean;
  showParticles: boolean;
  showMeasurements: boolean;
  drawSubMode: DrawSubMode;
  drawPlane: DrawPlaneKind;
  drawOffset: number;
  strokeRadius: number;
  meshEditMode: MeshEditMode;
  selectedSubElement: SelectedSubElement | null;
  pendingBox: PendingBoxCreation | null;
  /** Saved original transforms for currently exploded assemblies keyed by groupId -> objectId. */
  explodedAssemblies: Record<string, Record<string, { position: Vec3; rotation: Vec3; scale: Vec3 }>>;
  explodeFactor: number;
  /** Saved visibility snapshot from isolateSelection() so showAllObjects restores intentionally hidden items. */
  isolateSnapshot: Record<string, boolean> | null;
  activeStrokePoints: Vec3[];
  activeStrokePaused: boolean;
  measurementDraftPoints: Vec3[];
  focusCounter: number;

  // Calibration & UI toggles
  calibration: CalibrationSettings;
  inspectorOpen: boolean;
  inspectorTab: 'scene' | 'properties' | 'measure' | 'gestures';
  settingsOpen: boolean;
  helpOpen: boolean;
  voiceOpen: boolean;
  saveStatus: 'saved' | 'dirty' | 'error';
  saveError: string | null;
  lastSavedAt: number | null;
  toasts: ToastItem[];
  telemetry: PerformanceTelemetry;

  // Derived getter helpers
  getActiveWorkspace: () => SceneWorkspace;

  // Transaction helpers (F1)
  beginTransaction: (label: string) => void;
  commitTransaction: () => boolean;
  cancelTransaction: () => void;

  // Workspace actions
  saveToStorage: () => Promise<boolean>;
  hydrateFromIDB: () => Promise<void>;
  createWorkspace: (name: string) => void;
  switchWorkspace: (id: string) => void;
  renameWorkspace: (id: string, name: string) => void;
  deleteWorkspace: (id: string) => void;
  importWorkspace: (ws: SceneWorkspace) => void;
  clearScene: () => void;
  setUnit: (unit: UnitKind) => void;
  setScaleCalibration: (calibrated: boolean, factor: number) => void;
  setGridConfig: (gridSize: number, gridDivisions: number, gridStep: number) => void;

  // Object actions
  addObject: (kind: PrimitiveKind, overrides?: Partial<SceneObjectData>, select?: boolean) => SceneObjectData;
  updateObject: (
    id: string,
    patch: Partial<SceneObjectData>,
    pushHistory?: boolean,
    options?: { label?: string; mergeKey?: string },
  ) => void;
  updateObjectsBatch: (patches: Array<{ id: string; patch: Partial<SceneObjectData> }>) => void;
  deleteSelected: () => { ok: boolean; message: string };
  duplicateSelected: () => { ok: boolean; message: string };
  groupSelected: () => void;
  ungroupSelected: () => void;
  alignSelected: (axis: 'x' | 'y' | 'z', mode: 'min' | 'center' | 'max') => void;
  distributeSelected: (axis: 'x' | 'y' | 'z') => void;
  mirrorSelected: (axis: 'x' | 'y' | 'z') => { ok: boolean; message: string };
  subdivideSelected: () => { ok: boolean; message: string };
  extrudeSelected: (delta: number) => { ok: boolean; message: string };
  combineSelected: () => { ok: boolean; message: string };
  separateSelected: () => { ok: boolean; message: string };
  booleanSelected: (op: BooleanOp) => { ok: boolean; message: string };
  applySubElementMove: (worldDelta: Vec3) => void;

  // Selection
  selectIds: (ids: string[]) => void;
  toggleSelectId: (id: string) => void;
  selectAll: () => void;
  clearSelection: () => void;

  // Undo / redo
  undo: () => void;
  redo: () => void;

  // Measurements
  addMeasurement: (m: Omit<MeasurementRecord, 'id' | 'createdAt'>) => void;
  deleteMeasurement: (id: string) => void;
  clearMeasurements: () => void;
  setMeasurementDraftPoints: (pts: Vec3[]) => void;

  // Drawing
  setDrawSubMode: (m: DrawSubMode) => void;
  setDrawPlane: (p: DrawPlaneKind) => void;
  setDrawOffset: (o: number) => void;
  setStrokeRadius: (r: number) => void;
  setActiveStrokePoints: (pts: Vec3[]) => void;
  setActiveStrokePaused: (paused: boolean) => void;

  // Tool / view setters
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  setActiveTool: (tool: ToolId) => void;
  setCameraProjection: (p: CameraProjection) => void;
  setSnapMode: (s: SnapMode) => void;
  setMeshEditMode: (m: MeshEditMode) => void;
  setSelectedSubElement: (el: SelectedSubElement | null) => void;
  setPendingBox: (pb: PendingBoxCreation | null) => void;
  toggleFlag: (flag: 'showGrid' | 'showAxes' | 'showParticles' | 'showMeasurements') => void;
  toggleGridVisibility: () => boolean;
  toggleLockSelected: () => { ok: boolean; locked?: boolean; message: string };
  explodeAssembly: (groupId?: string, factor?: number) => { ok: boolean; message: string; factor?: number };
  reassembleAssembly: (groupId?: string) => { ok: boolean; message: string };
  isolateSelection: () => { ok: boolean; message: string };
  showAllObjects: () => { ok: boolean; message: string };
  requestFocusSelected: () => void;

  // Calibration & UI
  updateCalibration: (patch: Partial<CalibrationSettings>) => void;
  resetCalibration: () => void;
  setInspectorOpen: (open: boolean) => void;
  setInspectorTab: (tab: 'scene' | 'properties' | 'measure' | 'gestures') => void;
  setSettingsOpen: (open: boolean) => void;
  setHelpOpen: (open: boolean) => void;
  setVoiceOpen: (open: boolean) => void;
  pushToast: (text: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
  setTelemetry: (t: PerformanceTelemetry) => void;
}

const initial = loadWorkspaces();
let toastSeq = 1;

function mutateActiveWs(
  state: SceneStoreState,
  updater: (ws: SceneWorkspace) => SceneWorkspace,
): SceneWorkspace[] {
  return state.workspaces.map((ws) =>
    ws.id === state.activeWorkspaceId ? { ...updater(ws), updatedAt: Date.now() } : ws,
  );
}

function persistWorkspaces(workspaces: SceneWorkspace[], activeId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY_WORKSPACES, JSON.stringify(workspaces));
    localStorage.setItem(STORAGE_KEY_ACTIVE, activeId);
  } catch {
    // Handled explicitly in Phase 1 (B25)
  }
}

function historyMeta(prevRev: number): HistoryMeta {
  return {
    canUndo: historyManager.canUndo,
    canRedo: historyManager.canRedo,
    historyRevision: prevRev + 1,
    pastLabels: historyManager.getPastLabels(),
    futureLabels: historyManager.getFutureLabels(),
  };
}

export const useSceneStore = create<SceneStoreState>()(
  subscribeWithSelector((set, get) => {
    const createCtx = (): SceneMutationContext => ({
      getObjects: () => get().getActiveWorkspace().objects,
      setObjects: (next) =>
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({ ...w, objects: next })),
          saveStatus: 'dirty',
        })),
      getMeasurements: () => get().getActiveWorkspace().measurements,
      setMeasurements: (next) =>
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({ ...w, measurements: next })),
          saveStatus: 'dirty',
        })),
      getSelectedIds: () => get().selectedIds,
      setSelectedIds: (next) => set({ selectedIds: next, selectedSubElement: null }),
      getUnit: () => get().getActiveWorkspace().unit,
      setUnit: (unit) =>
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({ ...w, unit })),
          saveStatus: 'dirty',
        })),
    });

    const syncHistoryMeta = () => {
      set((s) => historyMeta(s.historyRevision));
    };

    return {
      workspaces: initial.workspaces,
      activeWorkspaceId: initial.activeId,
      selectedIds: initial.workspaces.find((w) => w.id === initial.activeId)?.objects[0]?.id
        ? [initial.workspaces.find((w) => w.id === initial.activeId)!.objects[0].id]
        : [],

      canUndo: false,
      canRedo: false,
      historyRevision: 0,
      pastLabels: [],
      futureLabels: [],

      workspaceMode: 'creative',
      activeTool: 'select',
      cameraProjection: 'perspective',
      snapMode: 'grid',
      showGrid: true,
      showAxes: true,
      showParticles: true,
      showMeasurements: true,
      drawSubMode: 'freehand',
      drawPlane: 'xy',
      drawOffset: 0,
      strokeRadius: 0.032,
      meshEditMode: 'vertex',
      selectedSubElement: null,
      pendingBox: null,
      explodedAssemblies: {},
      explodeFactor: 1.6,
      isolateSnapshot: null,
      activeStrokePoints: [],
      activeStrokePaused: false,
      measurementDraftPoints: [],
      focusCounter: 0,

      calibration: loadCalibration(),
      inspectorOpen: typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
      inspectorTab: 'properties',
      settingsOpen: false,
      helpOpen: false,
      voiceOpen: false,
      saveStatus: 'saved',
      saveError: null,
      lastSavedAt: Date.now(),
      toasts: [],
      telemetry: {
        fps: 60,
        frameMs: 16.7,
        trackingFps: 0,
        trackingMs: 0,
        pixelRatio: 1,
        adaptiveQuality: 'high',
        triangleCount: 0,
        objectCount: 0,
        drawCalls: 0,
      },

      getActiveWorkspace: () => {
        const s = get();
        return s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? s.workspaces[0];
      },

      beginTransaction: (label) => {
        historyManager.beginTransaction(label, createCtx());
      },

      commitTransaction: () => {
        const committed = historyManager.commitTransaction(createCtx());
        if (committed) {
          syncHistoryMeta();
        }
        return committed;
      },

      cancelTransaction: () => {
        historyManager.cancelTransaction(createCtx());
        syncHistoryMeta();
      },

      saveToStorage: async () => {
        const s = get();
        const res = await saveWorkspacesToIDB({
          workspaces: s.workspaces,
          activeWorkspaceId: s.activeWorkspaceId,
          updatedAt: Date.now(),
        });
        if (res.ok) {
          set({ saveStatus: 'saved', saveError: null, lastSavedAt: Date.now() });
          return true;
        }
        const msg = res.error || 'Failed to save workspace (storage quota exceeded).';
        set({ saveStatus: 'error', saveError: msg });
        get().pushToast(msg, 'err');
        return false;
      },

      hydrateFromIDB: async () => {
        const payload = await loadWorkspacesFromIDB();
        if (!payload || !Array.isArray(payload.workspaces) || payload.workspaces.length === 0) {
          return;
        }
        const migrated = migrateWorkspaceList(payload.workspaces);
        if (migrated.length === 0) return;
        const activeId = migrated.some((w) => w.id === payload.activeWorkspaceId)
          ? payload.activeWorkspaceId
          : migrated[0].id;
        set({
          workspaces: migrated,
          activeWorkspaceId: activeId,
          selectedIds: migrated.find((w) => w.id === activeId)?.objects[0]?.id
            ? [migrated.find((w) => w.id === activeId)!.objects[0].id]
            : [],
          saveStatus: 'saved',
          saveError: null,
          lastSavedAt: payload.updatedAt,
        });
      },

      createWorkspace: (name) => {
        const clean = name.trim() || `Workspace ${get().workspaces.length + 1}`;
        const ws: SceneWorkspace = {
          schemaVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
          id: genId('ws'),
          name: clean,
          objects: [],
          measurements: [],
          gridSize: 12,
          gridDivisions: 24,
          gridStep: 0.25,
          unit: get().getActiveWorkspace().unit,
          scaleCalibrated: false,
          calibrationFactor: 1,
          updatedAt: Date.now(),
        };
        historyManager.clear();
        set((s) => {
          const next = [...s.workspaces, ws];
          persistWorkspaces(next, ws.id);
          return {
            workspaces: next,
            activeWorkspaceId: ws.id,
            selectedIds: [],
            pendingBox: null,
            activeStrokePoints: [],
            measurementDraftPoints: [],
            saveStatus: 'saved',
            lastSavedAt: Date.now(),
            ...historyMeta(s.historyRevision),
          };
        });
        get().pushToast(`Created workspace "${clean}".`, 'ok');
      },

      switchWorkspace: (id) => {
        const exists = get().workspaces.some((w) => w.id === id);
        if (!exists) return;
        persistWorkspaces(get().workspaces, id);
        historyManager.clear();
        set((s) => ({
          activeWorkspaceId: id,
          selectedIds: [],
          pendingBox: null,
          activeStrokePoints: [],
          measurementDraftPoints: [],
          selectedSubElement: null,
          ...historyMeta(s.historyRevision),
        }));
      },

      renameWorkspace: (id, name) => {
        const clean = name.trim();
        if (!clean) return;
        set((s) => {
          const workspaces = s.workspaces.map((w) =>
            w.id === id ? { ...w, name: clean, updatedAt: Date.now() } : w,
          );
          persistWorkspaces(workspaces, s.activeWorkspaceId);
          return { workspaces, saveStatus: 'saved', lastSavedAt: Date.now() };
        });
      },

      deleteWorkspace: (id) => {
        const s = get();
        if (s.workspaces.length <= 1) {
          get().pushToast('Cannot delete the only workspace.', 'warn');
          return;
        }
        const next = s.workspaces.filter((w) => w.id !== id);
        const activeId = s.activeWorkspaceId === id ? next[0].id : s.activeWorkspaceId;
        persistWorkspaces(next, activeId);
        historyManager.clear();
        set((state) => ({
          workspaces: next,
          activeWorkspaceId: activeId,
          selectedIds: [],
          saveStatus: 'saved',
          lastSavedAt: Date.now(),
          ...historyMeta(state.historyRevision),
        }));
      },

      importWorkspace: (ws) => {
        const migrated = migrateWorkspace(ws);
        const imported: SceneWorkspace = {
          ...migrated,
          id: genId('ws'),
          updatedAt: Date.now(),
        };
        historyManager.clear();
        set((s) => {
          const next = [...s.workspaces, imported];
          persistWorkspaces(next, imported.id);
          return {
            workspaces: next,
            activeWorkspaceId: imported.id,
            selectedIds: [],
            saveStatus: 'saved',
            lastSavedAt: Date.now(),
            ...historyMeta(s.historyRevision),
          };
        });
        get().pushToast(`Imported "${imported.name}".`, 'ok');
      },

      clearScene: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        if (ws.objects.length === 0 && ws.measurements.length === 0) return;
        const ctx = createCtx();
        historyManager.beginTransaction('Clear scene', ctx);
        ctx.setObjects([]);
        ctx.setMeasurements([]);
        ctx.setSelectedIds([]);
        historyManager.commitTransaction(ctx);
        set((state) => ({
          selectedSubElement: null,
          measurementDraftPoints: [],
          activeStrokePoints: [],
          pendingBox: null,
          ...historyMeta(state.historyRevision),
        }));
        get().pushToast('Scene cleared.', 'info');
      },

      setUnit: (unit) => {
        const prev = get().getActiveWorkspace().unit;
        if (prev === unit) return;
        historyManager.execute(new SetUnitCommand(prev, unit), createCtx());
        syncHistoryMeta();
      },

      setScaleCalibration: (scaleCalibrated, calibrationFactor) => {
        const safeFactor =
          Number.isFinite(calibrationFactor) && calibrationFactor > 0 ? calibrationFactor : 1;
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({
            ...w,
            scaleCalibrated,
            calibrationFactor: safeFactor,
          })),
          saveStatus: 'dirty',
        }));
      },

      setGridConfig: (gridSize, gridDivisions, gridStep) => {
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({
            ...w,
            gridSize: Math.max(4, Math.min(40, gridSize)),
            gridDivisions: Math.max(4, Math.min(80, gridDivisions)),
            gridStep: Math.max(0.01, Math.min(2, gridStep)),
          })),
          saveStatus: 'dirty',
        }));
      },

      addObject: (kind, overrides, select = true) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const params = { ...defaultParamsForKind(kind), ...(overrides?.params ?? {}) };
        const existingCount = ws.objects.filter((o) => o.kind === kind).length;
        const color = overrides?.color ?? DEFAULT_COLORS[ws.objects.length % DEFAULT_COLORS.length];
        const obj: SceneObjectData = {
          id: genId('obj'),
          name: overrides?.name ?? `${primitiveDisplayName(kind)} ${existingCount + 1}`,
          kind,
          parentId: overrides?.parentId ?? null,
          position: overrides?.position ?? [0, initialYForKind(kind, params), 0],
          rotation: overrides?.rotation ?? [0, 0, 0],
          scale: overrides?.scale ?? [1, 1, 1],
          color,
          opacity: overrides?.opacity ?? 0.3,
          wireframe: overrides?.wireframe ?? false,
          visible: overrides?.visible ?? true,
          locked: overrides?.locked ?? false,
          params,
          geometryRevision: 1,
          createdAt: Date.now(),
        };
        const nextSel = select ? [obj.id] : s.selectedIds;
        historyManager.execute(
          new AddObjectsCommand(`Create ${obj.name}`, [obj], s.selectedIds, nextSel),
          createCtx(),
        );
        syncHistoryMeta();
        return obj;
      },

      updateObject: (id, patch, pushHistory = false, options) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const prev = ws.objects.find((o) => o.id === id);
        if (!prev) return;

        // B6: Enforce lock on every mutating action except explicitly unlocking.
        const isOnlyUnlocking =
          patch.locked === false &&
          Object.keys(patch).every((k) => k === 'locked');
        if (isEffectivelyLocked(ws.objects, id) && !isOnlyUnlocking) {
          return;
        }

        const next: SceneObjectData = {
          ...prev,
          ...patch,
          params: patch.params ? { ...prev.params, ...patch.params } : prev.params,
          geometryRevision: bumpGeometryRevision(prev, patch),
        };

        if (pushHistory || historyManager.isInTransaction()) {
          historyManager.execute(
            new UpdateObjectCommand(
              options?.label ?? `Update ${prev.name}`,
              prev,
              next,
              options?.mergeKey,
            ),
            createCtx(),
          );
          syncHistoryMeta();
        } else {
          set((state) => ({
            workspaces: mutateActiveWs(state, (w) => ({
              ...w,
              objects: w.objects.map((o) => (o.id === id ? next : o)),
            })),
            saveStatus: 'dirty',
          }));
        }
      },

      updateObjectsBatch: (patches) => {
        const map = new Map(patches.map((p) => [p.id, p.patch]));
        set((s) => ({
          workspaces: mutateActiveWs(s, (w) => ({
            ...w,
            objects: w.objects.map((o) => {
              const p = map.get(o.id);
              if (!p) return o;
              return {
                ...o,
                ...p,
                params: p.params ? { ...o.params, ...p.params } : o.params,
                geometryRevision: bumpGeometryRevision(o, p),
              };
            }),
          })),
          saveStatus: 'dirty',
        }));
      },

      deleteSelected: () => {
        const s = get();
        if (s.selectedIds.length === 0) {
          return { ok: false, message: 'No object selected to delete.' };
        }
        const ws = s.getActiveWorkspace();
        const toDelete = new Set<string>();
        let skippedLocked = 0;
        for (const id of s.selectedIds) {
          if (isEffectivelyLocked(ws.objects, id)) {
            skippedLocked++;
            continue;
          }
          toDelete.add(id);
          for (const desc of getDescendants(ws.objects, id)) {
            if (!isEffectivelyLocked(ws.objects, desc.id)) {
              toDelete.add(desc.id);
            }
          }
        }
        if (toDelete.size === 0) {
          const msg = skippedLocked > 0 ? 'Selected object is locked. Unlock it first.' : 'Nothing to delete.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const targets = ws.objects
          .map((data, index) => ({ index, data }))
          .filter((t) => toDelete.has(t.data.id));

        historyManager.execute(
          new RemoveObjectsCommand(`Delete ${targets.length} object(s)`, targets, s.selectedIds, []),
          createCtx(),
        );
        syncHistoryMeta();
        const msg = `Deleted ${toDelete.size} object${toDelete.size === 1 ? '' : 's'}${skippedLocked > 0 ? ` (${skippedLocked} locked skipped)` : ''}.`;
        get().pushToast(msg, 'info');
        return { ok: true, message: msg };
      },

      duplicateSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const rootTargets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
        if (rootTargets.length === 0) {
          return { ok: false, message: 'Select an object to duplicate.' };
        }
        // B8: Deep-clone group hierarchies with remapped IDs & parentId links!
        const allCopies: SceneObjectData[] = [];
        const newRootIds: string[] = [];

        const cloneSubtree = (node: SceneObjectData, newParentId: string | null, isRoot: boolean) => {
          const newId = genId(node.kind === 'group' ? 'grp' : 'obj');
          const copy: SceneObjectData = {
            ...(JSON.parse(JSON.stringify(node)) as SceneObjectData),
            id: newId,
            name: isRoot ? `${node.name} Copy` : node.name,
            parentId: newParentId,
            position: isRoot
              ? [node.position[0] + 0.5, node.position[1], node.position[2] + 0.5]
              : [...node.position],
            locked: false,
            geometryRevision: 1,
            createdAt: Date.now(),
          };
          allCopies.push(copy);
          if (isRoot) newRootIds.push(newId);
          for (const child of ws.objects) {
            if (child.parentId === node.id) {
              cloneSubtree(child, newId, false);
            }
          }
        };

        for (const root of rootTargets) {
          cloneSubtree(root, root.parentId, true);
        }

        historyManager.execute(
          new AddObjectsCommand(
            `Duplicate ${rootTargets.length} object(s)`,
            allCopies,
            s.selectedIds,
            newRootIds,
          ),
          createCtx(),
        );
        syncHistoryMeta();
        const msg = `Duplicated ${rootTargets.length} object${rootTargets.length === 1 ? '' : 's'}.`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      groupSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
        if (targets.length < 2) {
          get().pushToast('Select at least 2 objects to group.', 'warn');
          return;
        }
        const cx = targets.reduce((acc, o) => acc + o.position[0], 0) / targets.length;
        const cy = targets.reduce((acc, o) => acc + o.position[1], 0) / targets.length;
        const cz = targets.reduce((acc, o) => acc + o.position[2], 0) / targets.length;
        const groupId = genId('grp');
        const groupObj: SceneObjectData = {
          id: groupId,
          name: `Group ${ws.objects.filter((o) => o.kind === 'group').length + 1}`,
          kind: 'group',
          parentId: null,
          position: [cx, cy, cz],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          color: '#94a3b8',
          opacity: 1,
          wireframe: false,
          visible: true,
          locked: false,
          params: {},
          geometryRevision: 1,
          createdAt: Date.now(),
        };
        const targetIds = new Set(targets.map((t) => t.id));
        // Express child positions relative to the new group origin so nested transforms stay exact
        const afterObjects: SceneObjectData[] = [
          ...ws.objects.map((o) =>
            targetIds.has(o.id)
              ? {
                  ...o,
                  parentId: groupId,
                  position: [
                    o.position[0] - cx,
                    o.position[1] - cy,
                    o.position[2] - cz,
                  ] as Vec3,
                }
              : o,
          ),
          groupObj,
        ];
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Group ${targets.length} objects`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            [groupId],
          ),
          createCtx(),
        );
        syncHistoryMeta();
        get().pushToast(`Grouped ${targets.length} objects.`, 'ok');
      },

      ungroupSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const groups = ws.objects.filter((o) => s.selectedIds.includes(o.id) && o.kind === 'group');
        if (groups.length === 0) {
          get().pushToast('Select a group to ungroup.', 'warn');
          return;
        }
        const groupMap = new Map(groups.map((g) => [g.id, g]));
        const groupIds = new Set(groups.map((g) => g.id));
        const released = ws.objects
          .filter((o) => o.parentId && groupIds.has(o.parentId))
          .map((o) => o.id);
        const afterObjects = ws.objects
          .filter((o) => !groupIds.has(o.id))
          .map((o) => {
            if (o.parentId && groupMap.has(o.parentId)) {
              const g = groupMap.get(o.parentId)!;
              return {
                ...o,
                parentId: g.parentId,
                position: [
                  o.position[0] + g.position[0],
                  o.position[1] + g.position[1],
                  o.position[2] + g.position[2],
                ] as Vec3,
              };
            }
            return o;
          });
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            'Ungroup selection',
            ws.objects,
            afterObjects,
            s.selectedIds,
            released,
          ),
          createCtx(),
        );
        syncHistoryMeta();
        get().pushToast('Ungrouped selection.', 'ok');
      },

      alignSelected: (axis, mode) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
        if (targets.length < 2) {
          get().pushToast('Select at least 2 objects to align.', 'warn');
          return;
        }
        const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
        const vals = targets.map((t) => t.position[idx]);
        const targetVal =
          mode === 'min'
            ? Math.min(...vals)
            : mode === 'max'
              ? Math.max(...vals)
              : vals.reduce((a, b) => a + b, 0) / vals.length;

        const targetIds = new Set(targets.map((t) => t.id));
        const afterObjects = ws.objects.map((o) => {
          if (!targetIds.has(o.id)) return o;
          const pos: Vec3 = [...o.position];
          pos[idx] = targetVal;
          return { ...o, position: pos };
        });
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Align ${axis.toUpperCase()}`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        syncHistoryMeta();
        get().pushToast(`Aligned ${targets.length} objects along ${axis.toUpperCase()}.`, 'ok');
      },

      distributeSelected: (axis) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
        if (targets.length < 3) {
          get().pushToast('Select at least 3 objects to distribute evenly.', 'warn');
          return;
        }
        const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
        const sorted = [...targets].sort((a, b) => a.position[idx] - b.position[idx]);
        const first = sorted[0].position[idx];
        const last = sorted[sorted.length - 1].position[idx];
        const step = (last - first) / (sorted.length - 1);
        const updates = new Map<string, number>();
        sorted.forEach((obj, i) => updates.set(obj.id, first + step * i));

        const afterObjects = ws.objects.map((o) => {
          const val = updates.get(o.id);
          if (val === undefined) return o;
          const pos: Vec3 = [...o.position];
          pos[idx] = val;
          return { ...o, position: pos };
        });
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Distribute ${axis.toUpperCase()}`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        syncHistoryMeta();
        get().pushToast(`Distributed ${targets.length} objects along ${axis.toUpperCase()}.`, 'ok');
      },

      mirrorSelected: (axis) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
        if (!obj) {
          const msg = 'Select a mesh object to mirror.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        if (isEffectivelyLocked(ws.objects, obj.id)) {
          const msg = `"${obj.name}" is locked.`;
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const mirrored = mirrorObjectGeometry(obj, axis);
        get().updateObject(
          obj.id,
          {
            kind: 'custom_mesh',
            params: { positions: mirrored.positions, indices: mirrored.indices },
          },
          true,
          { label: `Mirror ${obj.name} (${axis.toUpperCase()})` },
        );
        const msg = `Mirrored "${obj.name}" across ${axis.toUpperCase()}.`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      subdivideSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
        if (!obj) {
          const msg = 'Select a mesh object to subdivide.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        if (isEffectivelyLocked(ws.objects, obj.id)) {
          const msg = `"${obj.name}" is locked.`;
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        try {
          const sub = subdivideObjectGeometry(obj);
          get().updateObject(
            obj.id,
            {
              kind: 'custom_mesh',
              params: { positions: sub.positions, indices: sub.indices },
            },
            true,
            { label: `Subdivide ${obj.name}` },
          );
          const msg = `Subdivided "${obj.name}" (4× triangles).`;
          get().pushToast(msg, 'ok');
          return { ok: true, message: msg };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Subdivision failed.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
      },

      extrudeSelected: (delta) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
        if (!obj) {
          const msg = 'Select an object to extrude.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        if (isEffectivelyLocked(ws.objects, obj.id)) {
          const msg = `"${obj.name}" is locked.`;
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const patch = extrudeObjectByDelta(obj, delta);
        get().updateObject(obj.id, patch, true, { label: `Extrude ${obj.name}` });
        const msg = `Extruded "${obj.name}".`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      combineSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = ws.objects.filter(
          (o) => s.selectedIds.includes(o.id) && o.kind !== 'group' && !isEffectivelyLocked(ws.objects, o.id),
        );
        if (targets.length < 2) {
          const msg = 'Select at least 2 unlocked meshes to combine.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        try {
          const merged = combineObjectsGeometry(targets, ws.objects);
          const idSet = new Set(targets.map((t) => t.id));
          const newObj: SceneObjectData = {
            id: genId('obj'),
            name: `Combined ${ws.objects.filter((o) => o.kind === 'custom_mesh').length + 1}`,
            kind: 'custom_mesh',
            parentId: null,
            position: merged.position,
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            color: targets[0].color,
            opacity: targets[0].opacity,
            wireframe: false,
            visible: true,
            locked: false,
            params: { positions: merged.positions, indices: merged.indices },
            geometryRevision: 1,
            createdAt: Date.now(),
          };
          historyManager.execute(
            new ReplaceSceneObjectsCommand(
              `Combine ${targets.length} meshes`,
              ws.objects,
              [...ws.objects.filter((o) => !idSet.has(o.id)), newObj],
              s.selectedIds,
              [newObj.id],
            ),
            createCtx(),
          );
          syncHistoryMeta();
          const msg = `Combined ${targets.length} meshes.`;
          get().pushToast(msg, 'ok');
          return { ok: true, message: msg };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Combine failed.';
          get().pushToast(msg, 'err');
          return { ok: false, message: msg };
        }
      },

      separateSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
        if (!obj) {
          const msg = 'Select a combined mesh to separate.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        if (isEffectivelyLocked(ws.objects, obj.id)) {
          const msg = `"${obj.name}" is locked.`;
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const parts = separateObjectGeometry(obj, ws.objects);
        if (parts.length <= 1) {
          const msg = 'Mesh is a single connected shell.';
          get().pushToast(msg, 'info');
          return { ok: false, message: msg };
        }
        const created: SceneObjectData[] = parts.map((p, idx) => ({
          id: genId('obj'),
          name: `${obj.name} Part ${idx + 1}`,
          kind: 'custom_mesh',
          parentId: null,
          position: p.position,
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          color: DEFAULT_COLORS[idx % DEFAULT_COLORS.length],
          opacity: obj.opacity,
          wireframe: obj.wireframe,
          visible: true,
          locked: false,
          params: { positions: p.positions, indices: p.indices },
          geometryRevision: 1,
          createdAt: Date.now() + idx,
        }));
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Separate ${obj.name}`,
            ws.objects,
            [...ws.objects.filter((o) => o.id !== obj.id), ...created],
            s.selectedIds,
            created.map((c) => c.id),
          ),
          createCtx(),
        );
        syncHistoryMeta();
        const msg = `Separated into ${created.length} meshes.`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      booleanSelected: (op) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = s.selectedIds
          .map((id) => ws.objects.find((o) => o.id === id && o.kind !== 'group'))
          .filter((o): o is SceneObjectData => Boolean(o));
        if (targets.length !== 2) {
          const msg =
            targets.length < 2
              ? 'Select exactly 2 closed solid bodies (Target, then Tool) for Boolean.'
              : `Select exactly 2 bodies for Boolean (${targets.length} selected).`;
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const [a, b] = targets;
        if (isEffectivelyLocked(ws.objects, a.id) || isEffectivelyLocked(ws.objects, b.id)) {
          const msg = 'Cannot run Boolean on a locked body.';
          get().pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        // B27: Reject non-watertight open meshes with clear error message.
        const checkA = isWatertightSolid(a);
        if (!checkA.ok) {
          get().pushToast(checkA.reason ?? 'Target body is not watertight.', 'err');
          return { ok: false, message: checkA.reason ?? 'Target body is not watertight.' };
        }
        const checkB = isWatertightSolid(b);
        if (!checkB.ok) {
          get().pushToast(checkB.reason ?? 'Tool body is not watertight.', 'err');
          return { ok: false, message: checkB.reason ?? 'Tool body is not watertight.' };
        }
        try {
          const res = performBooleanCSG(a, b, op, ws.objects);
          const resultObj: SceneObjectData = {
            id: genId('obj'),
            name: `${a.name} ${op === 'union' ? '∪' : op === 'difference' ? '−' : '∩'} ${b.name}`,
            kind: 'custom_mesh',
            parentId: null,
            position: res.position,
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            color: a.color,
            opacity: a.opacity,
            wireframe: false,
            visible: true,
            locked: false,
            params: { positions: res.positions, indices: res.indices },
            geometryRevision: 1,
            createdAt: Date.now(),
          };
          historyManager.execute(
            new ReplaceSceneObjectsCommand(
              `CSG ${op}`,
              ws.objects,
              [...ws.objects.filter((o) => o.id !== a.id && o.id !== b.id), resultObj],
              s.selectedIds,
              [resultObj.id],
            ),
            createCtx(),
          );
          syncHistoryMeta();
          const msg = `Applied CSG ${op}: Target "${a.name}", Tool "${b.name}".`;
          get().pushToast(msg, 'ok');
          return { ok: true, message: msg };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Boolean operation failed.';
          get().pushToast(msg, 'err');
          return { ok: false, message: msg };
        }
      },

      applySubElementMove: (worldDelta) => {
        const s = get();
        const el = s.selectedSubElement;
        if (!el) return;
        const ws = s.getActiveWorkspace();
        const obj = ws.objects.find((o) => o.id === el.objectId);
        if (!obj || isEffectivelyLocked(ws.objects, obj.id)) return;
        const moved = moveSubElementVertices(obj, el.vertexIndices, worldDelta, ws.objects);
        get().updateObject(
          obj.id,
          {
            kind: 'custom_mesh',
            params: { positions: moved.positions, indices: moved.indices },
          },
          true,
          { label: `Edit ${el.mode} on ${obj.name}` },
        );
        set({
          selectedSubElement: {
            ...el,
            center: [
              el.center[0] + worldDelta[0],
              el.center[1] + worldDelta[1],
              el.center[2] + worldDelta[2],
            ],
          },
        });
      },

      selectIds: (ids) => set({ selectedIds: ids, selectedSubElement: null }),
      toggleSelectId: (id) =>
        set((s) => ({
          selectedIds: s.selectedIds.includes(id)
            ? s.selectedIds.filter((x) => x !== id)
            : [...s.selectedIds, id],
          selectedSubElement: null,
        })),
      selectAll: () => set((s) => ({ selectedIds: s.getActiveWorkspace().objects.map((o) => o.id) })),
      clearSelection: () => set({ selectedIds: [], selectedSubElement: null }),

      undo: () => {
        const cmd = historyManager.undo(createCtx());
        if (!cmd) {
          get().pushToast('Nothing to undo.', 'info');
          return;
        }
        syncHistoryMeta();
        get().pushToast(`Undid: ${cmd.label}`, 'info');
      },

      redo: () => {
        const cmd = historyManager.redo(createCtx());
        if (!cmd) {
          get().pushToast('Nothing to redo.', 'info');
          return;
        }
        syncHistoryMeta();
        get().pushToast(`Redid: ${cmd.label}`, 'info');
      },

      addMeasurement: (m) => {
        const rec: MeasurementRecord = {
          ...m,
          id: genId('msr'),
          createdAt: Date.now(),
        };
        historyManager.execute(new AddMeasurementCommand(rec), createCtx());
        syncHistoryMeta();
      },

      deleteMeasurement: (id) => {
        const ms = get().getActiveWorkspace().measurements;
        if (!ms.some((m) => m.id === id)) return;
        historyManager.execute(new RemoveMeasurementsCommand('Remove measurement', ms, [id]), createCtx());
        syncHistoryMeta();
      },

      clearMeasurements: () => {
        const ms = get().getActiveWorkspace().measurements;
        if (ms.length === 0) return;
        historyManager.execute(
          new RemoveMeasurementsCommand('Clear measurements', ms, ms.map((m) => m.id)),
          createCtx(),
        );
        set({ measurementDraftPoints: [] });
        syncHistoryMeta();
        get().pushToast('Cleared measurements.', 'info');
      },

      setMeasurementDraftPoints: (measurementDraftPoints) => set({ measurementDraftPoints }),

      setDrawSubMode: (drawSubMode) => set({ drawSubMode }),
      setDrawPlane: (drawPlane) => set({ drawPlane }),
      setDrawOffset: (drawOffset) => set({ drawOffset }),
      setStrokeRadius: (strokeRadius) => set({ strokeRadius }),
      setActiveStrokePoints: (activeStrokePoints) => set({ activeStrokePoints }),
      setActiveStrokePaused: (activeStrokePaused) => set({ activeStrokePaused }),

      setWorkspaceMode: (workspaceMode) => {
        set({
          workspaceMode,
          showGrid: true,
          showAxes: true,
          showParticles: workspaceMode === 'creative',
          snapMode: workspaceMode === 'engineering' ? 'vertex' : 'grid',
        });
      },

      setActiveTool: (activeTool) => {
        set({
          activeTool,
          pendingBox: null,
          measurementDraftPoints: activeTool.startsWith('measure') ? get().measurementDraftPoints : [],
          selectedSubElement: activeTool === 'edit_mesh' ? get().selectedSubElement : null,
        });
        if (activeTool === 'measure_distance' || activeTool === 'measure_angle') {
          set({ inspectorTab: 'measure', inspectorOpen: true });
        }
      },

      setCameraProjection: (cameraProjection) => set({ cameraProjection }),
      setSnapMode: (snapMode) => set({ snapMode }),
      setMeshEditMode: (meshEditMode) => set({ meshEditMode, selectedSubElement: null }),
      setSelectedSubElement: (selectedSubElement) => set({ selectedSubElement }),
      setPendingBox: (pendingBox) => set({ pendingBox }),
      toggleFlag: (flag) => set((s) => ({ [flag]: !s[flag] } as Partial<SceneStoreState>)),

      toggleGridVisibility: () => {
        let next = true;
        set((s) => {
          next = !s.showGrid;
          return { showGrid: next };
        });
        get().pushToast(next ? 'Grid & precision guides ON.' : 'Grid & precision guides OFF.', 'info');
        return next;
      },

      toggleLockSelected: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
        if (targets.length === 0) {
          const msg = 'Select an object to lock or unlock.';
          s.pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const nextLocked = !targets[0].locked;
        const targetSet = new Set(targets.map((t) => t.id));
        const afterObjects = ws.objects.map((o) =>
          targetSet.has(o.id) ? { ...o, locked: nextLocked } : o,
        );
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `${nextLocked ? 'Lock' : 'Unlock'} ${targets.length === 1 ? targets[0].name : `${targets.length} objects`}`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        syncHistoryMeta();
        const msg = nextLocked
          ? `Locked ${targets.length === 1 ? targets[0].name : `${targets.length} objects`}.`
          : `Unlocked ${targets.length === 1 ? targets[0].name : `${targets.length} objects`}.`;
        get().pushToast(msg, 'info');
        return { ok: true, locked: nextLocked, message: msg };
      },

      explodeAssembly: (explicitGroupId, factor = 1.6) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        let group = explicitGroupId
          ? ws.objects.find((o) => o.id === explicitGroupId && o.kind === 'group')
          : ws.objects.find((o) => s.selectedIds.includes(o.id) && o.kind === 'group');
        // Allow triggering when a child of a group is selected
        if (!group && !explicitGroupId && s.selectedIds.length > 0) {
          const sel = ws.objects.find((o) => o.id === s.selectedIds[0]);
          if (sel?.parentId) {
            group = ws.objects.find((o) => o.id === sel.parentId && o.kind === 'group');
          }
        }
        if (!group) {
          const msg = 'Select a group or assembly to explode.';
          s.pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        if (s.explodedAssemblies[group.id]) {
          const msg = `"${group.name}" is already exploded.`;
          s.pushToast(msg, 'info');
          return { ok: false, message: msg, factor: s.explodeFactor };
        }
        const children = ws.objects.filter((o) => o.parentId === group!.id);
        if (children.length === 0) {
          const msg = `"${group.name}" has no components to explode.`;
          s.pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const safeFactor = Math.max(0.25, Math.min(4.0, factor));
        // Compute centroid of direct children in parent-local coordinates
        let cx = 0, cy = 0, cz = 0;
        for (const c of children) {
          cx += c.position[0]; cy += c.position[1]; cz += c.position[2];
        }
        cx /= children.length; cy /= children.length; cz /= children.length;

        const saved: Record<string, { position: Vec3; rotation: Vec3; scale: Vec3 }> = {};
        const moved = new Map<string, Vec3>();
        children.forEach((c, idx) => {
          if (c.locked) return;
          saved[c.id] = { position: [...c.position], rotation: [...c.rotation], scale: [...c.scale] };
          let dx = c.position[0] - cx;
          let dy = c.position[1] - cy;
          let dz = c.position[2] - cz;
          let len = Math.hypot(dx, dy, dz);
          if (len < 1e-4) {
            // Deterministic fallback radial direction for components seated right at the center
            const ang = idx * 2.399963; // golden angle
            dx = Math.cos(ang);
            dy = (idx % 3 === 0 ? 0.55 : idx % 3 === 1 ? 0.15 : -0.35);
            dz = Math.sin(ang);
            len = Math.hypot(dx, dy, dz) || 1;
          }
          const push = Math.max(0.45, len) * safeFactor;
          moved.set(c.id, [
            c.position[0] + (dx / len) * push,
            c.position[1] + (dy / len) * push,
            c.position[2] + (dz / len) * push,
          ]);
        });

        if (Object.keys(saved).length === 0) {
          const msg = `All components inside "${group.name}" are locked.`;
          s.pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }

        const afterObjects = ws.objects.map((o) => {
          const pos = moved.get(o.id);
          return pos ? { ...o, position: pos } : o;
        });
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Explode ${group.name}`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        set((prev) => ({
          explodedAssemblies: { ...prev.explodedAssemblies, [group!.id]: saved },
          explodeFactor: safeFactor,
        }));
        syncHistoryMeta();
        const msg = `Exploded "${group.name}" (${Object.keys(saved).length} parts, ${safeFactor.toFixed(1)}×).`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg, factor: safeFactor };
      },

      reassembleAssembly: (explicitGroupId) => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const explodedIds = Object.keys(s.explodedAssemblies);
        if (explodedIds.length === 0) {
          const msg = 'No assembly is currently exploded.';
          s.pushToast(msg, 'info');
          return { ok: false, message: msg };
        }
        const targetId =
          explicitGroupId && s.explodedAssemblies[explicitGroupId]
            ? explicitGroupId
            : s.selectedIds.find((id) => Boolean(s.explodedAssemblies[id])) ?? explodedIds[0];
        const saved = s.explodedAssemblies[targetId];
        if (!saved) {
          const msg = 'Selected assembly is not exploded.';
          s.pushToast(msg, 'info');
          return { ok: false, message: msg };
        }
        const group = ws.objects.find((o) => o.id === targetId);
        const afterObjects = ws.objects.map((o) => {
          const orig = saved[o.id];
          if (!orig) return o;
          return {
            ...o,
            position: [...orig.position] as Vec3,
            rotation: [...orig.rotation] as Vec3,
            scale: [...orig.scale] as Vec3,
          };
        });
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            `Reassemble ${group?.name ?? 'assembly'}`,
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        set((prev) => {
          const next = { ...prev.explodedAssemblies };
          delete next[targetId];
          return { explodedAssemblies: next };
        });
        syncHistoryMeta();
        const msg = `Reassembled "${group?.name ?? 'assembly'}".`;
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      isolateSelection: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        if (s.selectedIds.length === 0) {
          const msg = 'Select an object or group to isolate.';
          s.pushToast(msg, 'warn');
          return { ok: false, message: msg };
        }
        const keep = new Set<string>(s.selectedIds);
        // Keep descendants & ancestor groups of selected items visible
        let changed = true;
        while (changed) {
          changed = false;
          for (const o of ws.objects) {
            if (o.parentId && keep.has(o.parentId) && !keep.has(o.id)) {
              keep.add(o.id);
              changed = true;
            }
          }
        }
        for (const id of [...keep]) {
          let cur = ws.objects.find((o) => o.id === id);
          while (cur?.parentId) {
            keep.add(cur.parentId);
            cur = ws.objects.find((o) => o.id === cur!.parentId);
          }
        }

        const snapshot: Record<string, boolean> = s.isolateSnapshot ?? {};
        if (!s.isolateSnapshot) {
          for (const o of ws.objects) {
            snapshot[o.id] = o.visible;
          }
        }
        const afterObjects = ws.objects.map((o) => ({
          ...o,
          visible: keep.has(o.id) ? true : false,
        }));
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            'Isolate selection',
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        set({ isolateSnapshot: snapshot });
        syncHistoryMeta();
        const msg = `Isolate mode: showing ${keep.size} item${keep.size === 1 ? '' : 's'}.`;
        get().pushToast(msg, 'info');
        return { ok: true, message: msg };
      },

      showAllObjects: () => {
        const s = get();
        const ws = s.getActiveWorkspace();
        const snap = s.isolateSnapshot;
        const afterObjects = ws.objects.map((o) => ({
          ...o,
          visible: snap ? (snap[o.id] ?? true) : true,
        }));
        historyManager.execute(
          new ReplaceSceneObjectsCommand(
            snap ? 'Exit isolate mode' : 'Show all objects',
            ws.objects,
            afterObjects,
            s.selectedIds,
            s.selectedIds,
          ),
          createCtx(),
        );
        set({ isolateSnapshot: null });
        syncHistoryMeta();
        const msg = snap ? 'Exited isolate mode (restored visibility).' : 'All objects shown.';
        get().pushToast(msg, 'ok');
        return { ok: true, message: msg };
      },

      requestFocusSelected: () => set((s) => ({ focusCounter: s.focusCounter + 1 })),

      updateCalibration: (patch) => {
        set((s) => {
          const next = { ...s.calibration, ...patch };
          try {
            localStorage.setItem(STORAGE_KEY_CALIBRATION, JSON.stringify(next));
          } catch {
            // ignore
          }
          return { calibration: next };
        });
      },

      resetCalibration: () => {
        try {
          localStorage.setItem(STORAGE_KEY_CALIBRATION, JSON.stringify(DEFAULT_CALIBRATION));
        } catch {
          // ignore
        }
        set({ calibration: { ...DEFAULT_CALIBRATION } });
      },

      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setInspectorTab: (inspectorTab) => set({ inspectorTab }),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
      setHelpOpen: (helpOpen) => set({ helpOpen }),
      setVoiceOpen: (voiceOpen) => set({ voiceOpen }),

      pushToast: (text, tone = 'info') => {
        const id = toastSeq++;
        set((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone, text }] }));
        setTimeout(() => {
          get().dismissToast(id);
        }, 3400);
      },

      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
      setTelemetry: (telemetry) => set({ telemetry }),
    };
  }),
);
