import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type { CadFeatureNode, CadPlaneName } from '../kernel/types';
import { geometryKernel, scaledSolidToMeshData } from '../kernel/geometryKernel';
import { useSceneStore } from './sceneStore';
import type { SketchEntity, SketchToolKind } from '../sketch/sketchEngine';

export type CadTheme = 'light' | 'dark';
export type RibbonTab = 'sketch' | 'solid' | 'inspect';
export type SelectionFilter = 'body' | 'face' | 'edge';
export type ViewPreset = 'top' | 'front' | 'right' | 'back' | 'left' | 'bottom' | 'iso';

export interface SnapFlags {
  endpoint: boolean;
  midpoint: boolean;
  centre: boolean;
  intersection: boolean;
  grid: boolean;
}

export interface SectionViewState {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  offset: number;
}

interface CadStoreState {
  theme: CadTheme;
  ribbonTab: RibbonTab;
  selectionFilter: SelectionFilter;
  snapFlags: SnapFlags;
  sectionView: SectionViewState;
  leftPanelW: number;
  rightPanelW: number;
  leftOpen: boolean;
  rightOpen: boolean;

  // Parametric timeline (Feature 7 + F5 OpenCascade worker!)
  timeline: CadFeatureNode[];
  selectedFeatureId: string | null;
  cadObjectId: string | null;
  kernelBusy: boolean;
  kernelMessage: string;
  kernelPercent: number;

  // 2D Sketch mode (Feature 1)
  sketchActive: boolean;
  sketchPlane: CadPlaneName;
  sketchOffset: number;
  sketchTool: SketchToolKind;
  sketchEntities: SketchEntity[];
  typedLength: string;
  typedAngle: string;

  // View requests (Feature 6)
  pendingView: { view: ViewPreset; nonce: number } | null;

  // Guided hand calibration & pre-commit cue (Feature 10 + 10 new gestures HUD)
  calibrationStep: number;
  handActionCue: string;
  gestureLabOpen: boolean;
  cameraZoomPct: number;
  gestureHudBadge: string | null;

  setTheme: (theme: CadTheme) => void;
  setRibbonTab: (tab: RibbonTab) => void;
  setSelectionFilter: (f: SelectionFilter) => void;
  toggleSnapFlag: (k: keyof SnapFlags) => void;
  setSectionView: (patch: Partial<SectionViewState>) => void;
  setPanelSize: (side: 'left' | 'right', width: number) => void;
  setPanelOpen: (side: 'left' | 'right', open: boolean) => void;

  // Timeline & B-Rep kernel
  addFeature: (node: CadFeatureNode) => Promise<void>;
  updateFeature: (id: string, patch: Partial<CadFeatureNode>) => Promise<void>;
  toggleSuppressFeature: (id: string) => Promise<void>;
  deleteFeature: (id: string) => Promise<void>;
  selectFeature: (id: string | null) => void;
  rebuildTimeline: () => Promise<void>;
  cancelKernel: () => void;

  // Sketch controls
  setSketchActive: (active: boolean) => void;
  setSketchPlane: (plane: CadPlaneName) => void;
  setSketchOffset: (offset: number) => void;
  setSketchTool: (tool: SketchToolKind) => void;
  setSketchEntities: (entities: SketchEntity[]) => void;
  setTypedLength: (s: string) => void;
  setTypedAngle: (s: string) => void;
  extrudeSketchToTimeline: (distance: number, operation: 'new' | 'fuse' | 'cut') => Promise<void>;

  requestView: (view: ViewPreset) => void;
  setCalibrationStep: (step: number) => void;
  setHandActionCue: (cue: string) => void;
  setGestureLabOpen: (open: boolean) => void;
  setCameraZoomPct: (pct: number) => void;
  setGestureHudBadge: (label: string | null) => void;
}

const DEFAULT_TIMELINE: CadFeatureNode[] = [
  {
    id: 'ft_base_plate',
    type: 'box',
    label: 'Base Bracket',
    width: 140,
    depth: 90,
    height: 36,
    operation: 'new',
  },
  {
    id: 'ft_center_bore',
    type: 'cylinder',
    label: 'Center Bore Ø42',
    radius: 21,
    height: 60,
    operation: 'cut',
    offset: [0, 0, -5],
  },
  {
    id: 'ft_edge_fillet',
    type: 'fillet',
    label: 'Fillet R4',
    radius: 4,
  },
];

let featSeq = 1;
export function nextFeatureId(): string {
  return `ft_${Date.now().toString(36)}_${featSeq++}`;
}

export const useCadStore = create<CadStoreState>()(subscribeWithSelector((set, get) => ({
  theme: 'light',
  ribbonTab: 'solid',
  selectionFilter: 'body',
  snapFlags: {
    endpoint: true,
    midpoint: true,
    centre: true,
    intersection: true,
    grid: true,
  },
  sectionView: {
    enabled: false,
    axis: 'x',
    offset: 0,
  },
  leftPanelW: 236,
  rightPanelW: 278,
  leftOpen: typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  rightOpen: typeof window !== 'undefined' ? window.innerWidth >= 900 : true,

  timeline: DEFAULT_TIMELINE,
  selectedFeatureId: 'ft_edge_fillet',
  cadObjectId: null,
  kernelBusy: false,
  kernelMessage: '',
  kernelPercent: 0,

  sketchActive: false,
  sketchPlane: 'XY',
  sketchOffset: 0,
  sketchTool: 'line',
  sketchEntities: [],
  typedLength: '',
  typedAngle: '',

  pendingView: null,
  calibrationStep: 0,
  handActionCue: 'Enable camera to see pre-commit gesture actions.',
  gestureLabOpen: false,
  cameraZoomPct: 100,
  gestureHudBadge: null,

  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    set({ theme });
  },
  setRibbonTab: (ribbonTab) => {
    set({ ribbonTab, sketchActive: ribbonTab === 'sketch' });
    if (ribbonTab === 'inspect') {
      useSceneStore.getState().setInspectorTab('measure');
    }
  },
  setSelectionFilter: (selectionFilter) => set({ selectionFilter }),
  toggleSnapFlag: (k) =>
    set((s) => ({ snapFlags: { ...s.snapFlags, [k]: !s.snapFlags[k] } })),
  setSectionView: (patch) =>
    set((s) => ({ sectionView: { ...s.sectionView, ...patch } })),
  setPanelSize: (side, width) => {
    const clamped = Math.max(180, Math.min(420, Math.round(width)));
    set(side === 'left' ? { leftPanelW: clamped } : { rightPanelW: clamped });
  },
  setPanelOpen: (side, open) =>
    set(side === 'left' ? { leftOpen: open } : { rightOpen: open }),

  addFeature: async (node) => {
    set((s) => ({ timeline: [...s.timeline, node], selectedFeatureId: node.id }));
    await get().rebuildTimeline();
  },

  updateFeature: async (id, patch) => {
    set((s) => ({
      timeline: s.timeline.map((f) => (f.id === id ? ({ ...f, ...patch } as CadFeatureNode) : f)),
    }));
    await get().rebuildTimeline();
  },

  toggleSuppressFeature: async (id) => {
    set((s) => ({
      timeline: s.timeline.map((f) => (f.id === id ? { ...f, suppressed: !f.suppressed } : f)),
    }));
    await get().rebuildTimeline();
  },

  deleteFeature: async (id) => {
    set((s) => ({
      timeline: s.timeline.filter((f) => f.id !== id),
      selectedFeatureId: s.selectedFeatureId === id ? null : s.selectedFeatureId,
    }));
    await get().rebuildTimeline();
  },

  selectFeature: (selectedFeatureId) => set({ selectedFeatureId }),

  rebuildTimeline: async () => {
    const features = get().timeline;
    if (features.length === 0) return;
    set({ kernelBusy: true, kernelMessage: 'Preparing OpenCascade kernel…', kernelPercent: 5 });
    try {
      const solid = await geometryKernel.buildTimeline(features, (msg, percent) => {
        set({ kernelMessage: msg, kernelPercent: percent });
      });
      const meshData = scaledSolidToMeshData(solid, 0.01); // 100 mm = 1 scene m
      const sceneStore = useSceneStore.getState();
      const ws = sceneStore.getActiveWorkspace();
      const existingId = get().cadObjectId;
      const existing = existingId ? ws.objects.find((o) => o.id === existingId) : null;
      if (existing) {
        sceneStore.updateObject(
          existing.id,
          { kind: 'custom_mesh', params: { positions: meshData.positions, indices: meshData.indices } },
          true,
          { label: 'Regenerate parametric solid' },
        );
      } else {
        const created = sceneStore.addObject('custom_mesh', {
          name: 'CAD Body 1',
          color: '#B8C2CC',
          opacity: 1,
          position: [ws.objects.length > 0 ? 2.4 : 0, 0.18, 0],
          params: { positions: meshData.positions, indices: meshData.indices },
        });
        set({ cadObjectId: created.id });
      }
      sceneStore.pushToast(
        `Built B-Rep solid (${solid.faceCount} faces, ${solid.edgeCount} edges).`,
        'ok',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kernel build failed.';
      useSceneStore.getState().pushToast(msg, 'err');
    } finally {
      set({ kernelBusy: false, kernelMessage: '', kernelPercent: 0 });
    }
  },

  cancelKernel: () => {
    geometryKernel.cancelAll();
    set({ kernelBusy: false, kernelMessage: '', kernelPercent: 0 });
    useSceneStore.getState().pushToast('CAD kernel operation cancelled.', 'info');
  },

  setSketchActive: (sketchActive) => set({ sketchActive }),
  setSketchPlane: (sketchPlane) => set({ sketchPlane }),
  setSketchOffset: (sketchOffset) => set({ sketchOffset }),
  setSketchTool: (sketchTool) => set({ sketchTool }),
  setSketchEntities: (sketchEntities) => set({ sketchEntities }),
  setTypedLength: (typedLength) => set({ typedLength }),
  setTypedAngle: (typedAngle) => set({ typedAngle }),

  extrudeSketchToTimeline: async (distance, operation) => {
    const { sketchEntities, sketchPlane, sketchOffset } = get();
    const lines = sketchEntities.filter((e) => e.kind === 'line');
    if (lines.length < 3) {
      useSceneStore.getState().pushToast('Draw a closed profile (3+ lines) first.', 'warn');
      return;
    }
    const profile: Array<[number, number]> = lines.map((l) => l.a);
    const node: CadFeatureNode = {
      id: nextFeatureId(),
      type: 'sketch_extrude',
      label: `Extrude ${distance.toFixed(0)} mm`,
      plane: sketchPlane,
      planeOffset: sketchOffset,
      profile,
      distance,
      operation,
    };
    set({ sketchActive: false, ribbonTab: 'solid', sketchEntities: [] });
    await get().addFeature(node);
  },

  requestView: (view) =>
    set((s) => ({ pendingView: { view, nonce: (s.pendingView?.nonce ?? 0) + 1 } })),
  setCalibrationStep: (calibrationStep) => set({ calibrationStep }),
  setHandActionCue: (handActionCue) => set({ handActionCue }),
  setGestureLabOpen: (gestureLabOpen) => set({ gestureLabOpen }),
  setCameraZoomPct: (cameraZoomPct) => set({ cameraZoomPct }),
  setGestureHudBadge: (gestureHudBadge) => set({ gestureHudBadge }),
})));
