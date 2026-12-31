import { create } from 'zustand';
import type {
  CalibrationSettings,
  CameraProjection,
  DrawPlaneKind,
  DrawSubMode,
  MeasurementRecord,
  MeshEditMode,
  PendingBoxCreation,
  PerformanceTelemetry,
  PrimitiveKind,
  SceneObjectData,
  SceneWorkspace,
  SelectedSubElement,
  SnapMode,
  ToastItem,
  ToolId,
  UnitKind,
  Vec3,
  WorkspaceMode,
} from '../types/spatial';
import { DEFAULT_CALIBRATION } from '../gestures/gestureEngine';
import { defaultParamsForKind, initialYForKind, primitiveDisplayName } from '../geometry/primitives';
import {
  combineObjectsGeometry,
  extrudeObjectByDelta,
  mirrorObjectGeometry,
  moveSubElementVertices,
  performBooleanCSG,
  separateObjectGeometry,
  subdivideObjectGeometry,
  type BooleanOp,
} from '../geometry/operations';

const STORAGE_KEY_WORKSPACES = 'jarvis_spatial_workspaces_v1';
const STORAGE_KEY_ACTIVE = 'jarvis_spatial_active_ws_v1';
const STORAGE_KEY_CALIBRATION = 'jarvis_spatial_calibration_v1';
const MAX_HISTORY = 60;

let idCounter = 1;
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}`;
}

const DEFAULT_COLORS = ['#22d3ee', '#38bdf8', '#60a5fa', '#2dd4bf', '#93c5fd', '#e2e8f0'];

export function createStarterWorkspace(): SceneWorkspace {
  const now = Date.now();
  return {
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
        name: 'Reference Prism',
        kind: 'box',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, Math.PI / 8, 0],
        scale: [1, 1, 1],
        color: '#22d3ee',
        opacity: 0.28,
        wireframe: false,
        visible: true,
        locked: false,
        params: { width: 1.1, height: 1.1, depth: 1.1 },
        createdAt: now,
      },
      {
        id: 'obj_starter_ring',
        name: 'Rotor Ring',
        kind: 'torus',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#60a5fa',
        opacity: 0.24,
        wireframe: false,
        visible: true,
        locked: false,
        params: { radius: 1.25, tube: 0.08, segments: 42 },
        createdAt: now + 1,
      },
      {
        id: 'obj_starter_core',
        name: 'Axis Cylinder',
        kind: 'cylinder',
        parentId: null,
        position: [0, 0.55, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        color: '#38bdf8',
        opacity: 0.34,
        wireframe: false,
        visible: true,
        locked: false,
        params: { radiusTop: 0.28, radiusBottom: 0.28, height: 1.4, sides: 24 },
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
      const parsed = JSON.parse(raw) as SceneWorkspace[];
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].objects) {
        const chosen = parsed.some((w) => w.id === active) ? active! : parsed[0].id;
        return { workspaces: parsed, activeId: chosen };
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
    const raw = localStorage.getItem(STORAGE_KEY_CALIBRATION);
    if (raw) {
      return { ...DEFAULT_CALIBRATION, ...(JSON.parse(raw) as Partial<CalibrationSettings>) };
    }
  } catch {
    // Ignore invalid storage
  }
  return { ...DEFAULT_CALIBRATION };
}

function cloneObjects(objs: ReadonlyArray<SceneObjectData>): SceneObjectData[] {
  return JSON.parse(JSON.stringify(objs)) as SceneObjectData[];
}

function cloneMeasurements(ms: ReadonlyArray<MeasurementRecord>): MeasurementRecord[] {
  return JSON.parse(JSON.stringify(ms)) as MeasurementRecord[];
}

interface HistorySnapshot {
  objects: SceneObjectData[];
  measurements: MeasurementRecord[];
  selectedIds: string[];
}

interface SceneStoreState {
  workspaces: SceneWorkspace[];
  activeWorkspaceId: string;
  selectedIds: string[];
  historyPast: HistorySnapshot[];
  historyFuture: HistorySnapshot[];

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
  saveStatus: 'saved' | 'dirty';
  lastSavedAt: number | null;
  toasts: ToastItem[];
  telemetry: PerformanceTelemetry;

  // Derived getter helpers
  getActiveWorkspace: () => SceneWorkspace;

  // Workspace actions
  saveToStorage: () => void;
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
  updateObject: (id: string, patch: Partial<SceneObjectData>, pushHistory?: boolean) => void;
  commitHistorySnapshot: () => void;
  updateObjectsBatch: (patches: Array<{ id: string; patch: Partial<SceneObjectData> }>) => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  groupSelected: () => void;
  ungroupSelected: () => void;
  alignSelected: (axis: 'x' | 'y' | 'z', mode: 'min' | 'center' | 'max') => void;
  distributeSelected: (axis: 'x' | 'y' | 'z') => void;
  mirrorSelected: (axis: 'x' | 'y' | 'z') => void;
  subdivideSelected: () => void;
  extrudeSelected: (delta: number) => void;
  combineSelected: () => void;
  separateSelected: () => void;
  booleanSelected: (op: BooleanOp) => void;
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
  return state.workspaces.map((ws) => (ws.id === state.activeWorkspaceId ? { ...updater(ws), updatedAt: Date.now() } : ws));
}

function makeSnapshot(state: SceneStoreState): HistorySnapshot {
  const ws = state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0];
  return {
    objects: cloneObjects(ws.objects),
    measurements: cloneMeasurements(ws.measurements),
    selectedIds: [...state.selectedIds],
  };
}

function persistWorkspaces(workspaces: SceneWorkspace[], activeId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY_WORKSPACES, JSON.stringify(workspaces));
    localStorage.setItem(STORAGE_KEY_ACTIVE, activeId);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export const useSceneStore = create<SceneStoreState>((set, get) => ({
  workspaces: initial.workspaces,
  activeWorkspaceId: initial.activeId,
  selectedIds: initial.workspaces.find((w) => w.id === initial.activeId)?.objects[0]?.id
    ? [initial.workspaces.find((w) => w.id === initial.activeId)!.objects[0].id]
    : [],
  historyPast: [],
  historyFuture: [],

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

  saveToStorage: () => {
    const s = get();
    persistWorkspaces(s.workspaces, s.activeWorkspaceId);
    set({ saveStatus: 'saved', lastSavedAt: Date.now() });
  },

  createWorkspace: (name) => {
    const clean = name.trim() || `Workspace ${get().workspaces.length + 1}`;
    const ws: SceneWorkspace = {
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
    set((s) => {
      const next = [...s.workspaces, ws];
      persistWorkspaces(next, ws.id);
      return {
        workspaces: next,
        activeWorkspaceId: ws.id,
        selectedIds: [],
        historyPast: [],
        historyFuture: [],
        pendingBox: null,
        activeStrokePoints: [],
        measurementDraftPoints: [],
        saveStatus: 'saved',
        lastSavedAt: Date.now(),
      };
    });
    get().pushToast(`Created workspace "${clean}".`, 'ok');
  },

  switchWorkspace: (id) => {
    const exists = get().workspaces.some((w) => w.id === id);
    if (!exists) return;
    persistWorkspaces(get().workspaces, id);
    set({
      activeWorkspaceId: id,
      selectedIds: [],
      historyPast: [],
      historyFuture: [],
      pendingBox: null,
      activeStrokePoints: [],
      measurementDraftPoints: [],
      selectedSubElement: null,
    });
  },

  renameWorkspace: (id, name) => {
    const clean = name.trim();
    if (!clean) return;
    set((s) => {
      const workspaces = s.workspaces.map((w) => (w.id === id ? { ...w, name: clean, updatedAt: Date.now() } : w));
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
    set({
      workspaces: next,
      activeWorkspaceId: activeId,
      selectedIds: [],
      historyPast: [],
      historyFuture: [],
      saveStatus: 'saved',
      lastSavedAt: Date.now(),
    });
  },

  importWorkspace: (ws) => {
    const imported: SceneWorkspace = {
      ...ws,
      id: genId('ws'),
      name: ws.name || 'Imported Scene',
      objects: Array.isArray(ws.objects) ? ws.objects : [],
      measurements: Array.isArray(ws.measurements) ? ws.measurements : [],
      updatedAt: Date.now(),
    };
    set((s) => {
      const next = [...s.workspaces, imported];
      persistWorkspaces(next, imported.id);
      return {
        workspaces: next,
        activeWorkspaceId: imported.id,
        selectedIds: [],
        historyPast: [],
        historyFuture: [],
        saveStatus: 'saved',
        lastSavedAt: Date.now(),
      };
    });
    get().pushToast(`Imported "${imported.name}".`, 'ok');
  },

  clearScene: () => {
    set((s) => ({
      historyPast: [...s.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(s)],
      historyFuture: [],
      workspaces: mutateActiveWs(s, (w) => ({ ...w, objects: [], measurements: [] })),
      selectedIds: [],
      selectedSubElement: null,
      measurementDraftPoints: [],
      activeStrokePoints: [],
      pendingBox: null,
      saveStatus: 'dirty',
    }));
    get().pushToast('Scene cleared.', 'info');
  },

  setUnit: (unit) => {
    set((s) => ({
      workspaces: mutateActiveWs(s, (w) => ({ ...w, unit })),
      saveStatus: 'dirty',
    }));
  },

  setScaleCalibration: (scaleCalibrated, calibrationFactor) => {
    const safeFactor = Number.isFinite(calibrationFactor) && calibrationFactor > 0 ? calibrationFactor : 1;
    set((s) => ({
      workspaces: mutateActiveWs(s, (w) => ({ ...w, scaleCalibrated, calibrationFactor: safeFactor })),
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

  commitHistorySnapshot: () => {
    set((s) => ({
      historyPast: [...s.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(s)],
      historyFuture: [],
    }));
  },

  addObject: (kind, overrides, select = true) => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const params = { ...defaultParamsForKind(kind), ...(overrides?.params ?? {}) };
    const existingCount = ws.objects.filter((o) => o.kind === kind).length;
    const color = overrides?.color ?? DEFAULT_COLORS[(ws.objects.length) % DEFAULT_COLORS.length];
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
      createdAt: Date.now(),
    };
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({ ...w, objects: [...w.objects, obj] })),
      selectedIds: select ? [obj.id] : state.selectedIds,
      saveStatus: 'dirty',
    }));
    return obj;
  },

  updateObject: (id, patch, pushHistory = false) => {
    set((s) => ({
      ...(pushHistory
        ? {
            historyPast: [...s.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(s)],
            historyFuture: [],
          }
        : {}),
      workspaces: mutateActiveWs(s, (w) => ({
        ...w,
        objects: w.objects.map((o) =>
          o.id === id
            ? {
                ...o,
                ...patch,
                params: patch.params ? { ...o.params, ...patch.params } : o.params,
              }
            : o,
        ),
      })),
      saveStatus: 'dirty',
    }));
  },

  updateObjectsBatch: (patches) => {
    const map = new Map(patches.map((p) => [p.id, p.patch]));
    set((s) => ({
      workspaces: mutateActiveWs(s, (w) => ({
        ...w,
        objects: w.objects.map((o) => {
          const p = map.get(o.id);
          if (!p) return o;
          return { ...o, ...p, params: p.params ? { ...o.params, ...p.params } : o.params };
        }),
      })),
      saveStatus: 'dirty',
    }));
  },

  deleteSelected: () => {
    const s = get();
    if (s.selectedIds.length === 0) return;
    const toDelete = new Set(s.selectedIds);
    const ws = s.getActiveWorkspace();
    // Also remove descendants of deleted groups
    let added = true;
    while (added) {
      added = false;
      for (const o of ws.objects) {
        if (o.parentId && toDelete.has(o.parentId) && !toDelete.has(o.id)) {
          toDelete.add(o.id);
          added = true;
        }
      }
    }
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: w.objects.filter((o) => !toDelete.has(o.id)),
      })),
      selectedIds: [],
      selectedSubElement: null,
      saveStatus: 'dirty',
    }));
    get().pushToast(`Deleted ${toDelete.size} object${toDelete.size === 1 ? '' : 's'}.`, 'info');
  },

  duplicateSelected: () => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id));
    if (targets.length === 0) return;
    const copies: SceneObjectData[] = targets.map((o) => ({
      ...JSON.parse(JSON.stringify(o)),
      id: genId('obj'),
      name: `${o.name} Copy`,
      position: [o.position[0] + 0.5, o.position[1], o.position[2] + 0.5],
      createdAt: Date.now(),
    }));
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({ ...w, objects: [...w.objects, ...copies] })),
      selectedIds: copies.map((c) => c.id),
      saveStatus: 'dirty',
    }));
    get().pushToast(`Duplicated ${copies.length} object${copies.length === 1 ? '' : 's'}.`, 'ok');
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
      createdAt: Date.now(),
    };
    const targetIds = new Set(targets.map((t) => t.id));
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: [
          ...w.objects.map((o) => (targetIds.has(o.id) ? { ...o, parentId: groupId } : o)),
          groupObj,
        ],
      })),
      selectedIds: [groupId],
      saveStatus: 'dirty',
    }));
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
    const groupIds = new Set(groups.map((g) => g.id));
    const released = ws.objects.filter((o) => o.parentId && groupIds.has(o.parentId)).map((o) => o.id);
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: w.objects
          .filter((o) => !groupIds.has(o.id))
          .map((o) => (o.parentId && groupIds.has(o.parentId) ? { ...o, parentId: null } : o)),
      })),
      selectedIds: released,
      saveStatus: 'dirty',
    }));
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
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: w.objects.map((o) => {
          if (!targetIds.has(o.id)) return o;
          const pos: Vec3 = [...o.position];
          pos[idx] = targetVal;
          return { ...o, position: pos };
        }),
      })),
      saveStatus: 'dirty',
    }));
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

    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: w.objects.map((o) => {
          const val = updates.get(o.id);
          if (val === undefined) return o;
          const pos: Vec3 = [...o.position];
          pos[idx] = val;
          return { ...o, position: pos };
        }),
      })),
      saveStatus: 'dirty',
    }));
    get().pushToast(`Distributed ${targets.length} objects along ${axis.toUpperCase()}.`, 'ok');
  },

  mirrorSelected: (axis) => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
    if (!obj) {
      get().pushToast('Select a mesh object to mirror.', 'warn');
      return;
    }
    const mirrored = mirrorObjectGeometry(obj, axis);
    get().updateObject(
      obj.id,
      {
        kind: 'custom_mesh',
        params: { positions: mirrored.positions, indices: mirrored.indices },
      },
      true,
    );
    get().pushToast(`Mirrored "${obj.name}" across ${axis.toUpperCase()}.`, 'ok');
  },

  subdivideSelected: () => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
    if (!obj) {
      get().pushToast('Select a mesh object to subdivide.', 'warn');
      return;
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
      );
      get().pushToast(`Subdivided "${obj.name}" (4× triangles).`, 'ok');
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Subdivision failed.', 'warn');
    }
  },

  extrudeSelected: (delta) => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
    if (!obj) {
      get().pushToast('Select an object to extrude.', 'warn');
      return;
    }
    const patch = extrudeObjectByDelta(obj, delta);
    get().updateObject(obj.id, patch, true);
    get().pushToast(`Extruded "${obj.name}".`, 'ok');
  },

  combineSelected: () => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const targets = ws.objects.filter((o) => s.selectedIds.includes(o.id) && o.kind !== 'group');
    if (targets.length < 2) {
      get().pushToast('Select at least 2 meshes to combine.', 'warn');
      return;
    }
    try {
      const merged = combineObjectsGeometry(targets);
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
        createdAt: Date.now(),
      };
      set((state) => ({
        historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
        historyFuture: [],
        workspaces: mutateActiveWs(state, (w) => ({
          ...w,
          objects: [...w.objects.filter((o) => !idSet.has(o.id)), newObj],
        })),
        selectedIds: [newObj.id],
        saveStatus: 'dirty',
      }));
      get().pushToast(`Combined ${targets.length} meshes.`, 'ok');
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Combine failed.', 'err');
    }
  },

  separateSelected: () => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const obj = ws.objects.find((o) => o.id === s.selectedIds[0] && o.kind !== 'group');
    if (!obj) {
      get().pushToast('Select a combined mesh to separate.', 'warn');
      return;
    }
    const parts = separateObjectGeometry(obj);
    if (parts.length <= 1) {
      get().pushToast('Mesh is a single connected shell.', 'info');
      return;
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
      createdAt: Date.now() + idx,
    }));
    set((state) => ({
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
      historyFuture: [],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: [...w.objects.filter((o) => o.id !== obj.id), ...created],
      })),
      selectedIds: created.map((c) => c.id),
      saveStatus: 'dirty',
    }));
    get().pushToast(`Separated into ${created.length} meshes.`, 'ok');
  },

  booleanSelected: (op) => {
    const s = get();
    const ws = s.getActiveWorkspace();
    const targets = s.selectedIds
      .map((id) => ws.objects.find((o) => o.id === id && o.kind !== 'group'))
      .filter((o): o is SceneObjectData => Boolean(o));
    if (targets.length < 2) {
      get().pushToast('Select 2 overlapping meshes (A then B) for CSG Boolean.', 'warn');
      return;
    }
    try {
      const [a, b] = targets;
      const res = performBooleanCSG(a, b, op);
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
        createdAt: Date.now(),
      };
      set((state) => ({
        historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(state)],
        historyFuture: [],
        workspaces: mutateActiveWs(state, (w) => ({
          ...w,
          objects: [...w.objects.filter((o) => o.id !== a.id && o.id !== b.id), resultObj],
        })),
        selectedIds: [resultObj.id],
        saveStatus: 'dirty',
      }));
      get().pushToast(`Applied CSG ${op}.`, 'ok');
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Boolean operation failed.', 'err');
    }
  },

  applySubElementMove: (worldDelta) => {
    const s = get();
    const el = s.selectedSubElement;
    if (!el) return;
    const ws = s.getActiveWorkspace();
    const obj = ws.objects.find((o) => o.id === el.objectId);
    if (!obj) return;
    const moved = moveSubElementVertices(obj, el.vertexIndices, worldDelta);
    get().updateObject(
      obj.id,
      {
        kind: 'custom_mesh',
        params: { positions: moved.positions, indices: moved.indices },
      },
      true,
    );
    set({
      selectedSubElement: {
        ...el,
        center: [el.center[0] + worldDelta[0], el.center[1] + worldDelta[1], el.center[2] + worldDelta[2]],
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
    const s = get();
    if (s.historyPast.length === 0) {
      get().pushToast('Nothing to undo.', 'info');
      return;
    }
    const previous = s.historyPast[s.historyPast.length - 1];
    const current = makeSnapshot(s);
    set((state) => ({
      historyPast: state.historyPast.slice(0, -1),
      historyFuture: [...state.historyFuture.slice(-MAX_HISTORY + 1), current],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: cloneObjects(previous.objects),
        measurements: cloneMeasurements(previous.measurements),
      })),
      selectedIds: previous.selectedIds,
      selectedSubElement: null,
      saveStatus: 'dirty',
    }));
    get().pushToast('Undid last action.', 'info');
  },

  redo: () => {
    const s = get();
    if (s.historyFuture.length === 0) {
      get().pushToast('Nothing to redo.', 'info');
      return;
    }
    const next = s.historyFuture[s.historyFuture.length - 1];
    const current = makeSnapshot(s);
    set((state) => ({
      historyFuture: state.historyFuture.slice(0, -1),
      historyPast: [...state.historyPast.slice(-MAX_HISTORY + 1), current],
      workspaces: mutateActiveWs(state, (w) => ({
        ...w,
        objects: cloneObjects(next.objects),
        measurements: cloneMeasurements(next.measurements),
      })),
      selectedIds: next.selectedIds,
      selectedSubElement: null,
      saveStatus: 'dirty',
    }));
    get().pushToast('Redid action.', 'info');
  },

  addMeasurement: (m) => {
    const rec: MeasurementRecord = {
      ...m,
      id: genId('msr'),
      createdAt: Date.now(),
    };
    set((s) => ({
      historyPast: [...s.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(s)],
      historyFuture: [],
      workspaces: mutateActiveWs(s, (w) => ({ ...w, measurements: [...w.measurements, rec] })),
      saveStatus: 'dirty',
    }));
  },

  deleteMeasurement: (id) => {
    set((s) => ({
      workspaces: mutateActiveWs(s, (w) => ({
        ...w,
        measurements: w.measurements.filter((m) => m.id !== id),
      })),
      saveStatus: 'dirty',
    }));
  },

  clearMeasurements: () => {
    set((s) => ({
      historyPast: [...s.historyPast.slice(-MAX_HISTORY + 1), makeSnapshot(s)],
      historyFuture: [],
      workspaces: mutateActiveWs(s, (w) => ({ ...w, measurements: [] })),
      measurementDraftPoints: [],
      saveStatus: 'dirty',
    }));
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
}));
