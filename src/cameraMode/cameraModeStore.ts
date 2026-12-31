import { create } from 'zustand';
import type { Pt2 } from './coordinateMap';
import { DEFAULT_DETECTION_CONFIG, type DetectionConfig } from '../vision/quadDetector';
import type { PlaneCalibration } from '../calibration/homography';

export type AppWorkspaceMode = 'cad' | 'live_camera';
export type CameraDisplayLayout = 'camera_first' | 'spatial_studio';
export type CameraSubMode = 'detect' | 'sketch' | 'construct' | 'measure' | 'assemble' | 'calibrate';
export type CameraTool =
  | 'select'
  | 'corner'
  | 'rect'
  | 'square'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'polygon'
  | 'freehand'
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'measure';

export interface CameraDetectionStats {
  rawCount: number;
  filteredCount: number;
  stableCount: number;
  detectMs: number;
  handMs: number;
  fps: number;
  resolution: string;
}

export interface CameraOverlayToggles {
  showBoundaries: boolean;
  showCorners: boolean;
  showEdges: boolean;
  showDimensions: boolean;
  showConfidence: boolean;
  showDebugCandidates: boolean;
  showHands: boolean;
  showGuides: boolean;
}

export interface CameraMeasurementPair {
  p1: Pt2;
  p2: Pt2;
  label: string;
  precisionKind: 'pixel' | 'estimated' | 'calibrated' | 'exact_3d';
}

const STORAGE_KEY_PLANE_CAL = 'jarvis_camera_plane_cal_v1';

export function loadPlaneCalibration(): PlaneCalibration | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY_PLANE_CAL);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlaneCalibration;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.H) && parsed.H.length === 9) {
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

export function savePlaneCalibration(cal: PlaneCalibration | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!cal) localStorage.removeItem(STORAGE_KEY_PLANE_CAL);
    else localStorage.setItem(STORAGE_KEY_PLANE_CAL, JSON.stringify(cal));
  } catch {
    // ignore quota error
  }
}

interface CameraModeState {
  appMode: AppWorkspaceMode;
  displayLayout: CameraDisplayLayout;
  subMode: CameraSubMode;
  activeTool: CameraTool;
  mirror: boolean;
  resolutionIndex: number;
  deviceId: string | undefined;
  detection: DetectionConfig;
  overlays: CameraOverlayToggles;
  selectedQuadId: string | null;
  hoveredQuadId: string | null;
  /** User-edited 4 corners override for the currently selected detected quad (mirrored norm [0..1]). */
  editedCorners: [Pt2, Pt2, Pt2, Pt2] | null;
  /** Live translucent extrusion depth preview (metres) when MAKE 3D is active. */
  previewExtrudeDepth: number | null;
  /** Reference plane calibration (persisted separately under versioned key). */
  planeCalibration: PlaneCalibration | null;
  planeTrackingLost: boolean;
  /** Camera measurements drawn on the video overlay. */
  measurements: CameraMeasurementPair[];
  stats: CameraDetectionStats;

  setAppMode: (mode: AppWorkspaceMode) => void;
  setDisplayLayout: (layout: CameraDisplayLayout) => void;
  setSubMode: (mode: CameraSubMode) => void;
  setActiveTool: (tool: CameraTool) => void;
  setMirror: (mirror: boolean) => void;
  setResolutionIndex: (idx: number) => void;
  setDeviceId: (id: string | undefined) => void;
  updateDetection: (patch: Partial<DetectionConfig>) => void;
  updateOverlays: (patch: Partial<CameraOverlayToggles>) => void;
  setSelectedQuad: (id: string | null, corners?: [Pt2, Pt2, Pt2, Pt2] | null) => void;
  setHoveredQuadId: (id: string | null) => void;
  setEditedCorners: (corners: [Pt2, Pt2, Pt2, Pt2] | null) => void;
  setPreviewExtrudeDepth: (depth: number | null) => void;
  setPlaneCalibration: (cal: PlaneCalibration | null) => void;
  setPlaneTrackingLost: (lost: boolean) => void;
  addMeasurement: (m: CameraMeasurementPair) => void;
  clearMeasurements: () => void;
  setStats: (stats: Partial<CameraDetectionStats>) => void;
}

export const useCameraModeStore = create<CameraModeState>((set) => ({
  appMode: 'cad',
  displayLayout: 'camera_first',
  subMode: 'detect',
  activeTool: 'select',
  mirror: true,
  resolutionIndex: 1, // 640×480 balanced
  deviceId: undefined,
  detection: { ...DEFAULT_DETECTION_CONFIG },
  overlays: {
    showBoundaries: true,
    showCorners: true,
    showEdges: true,
    showDimensions: true,
    showConfidence: false,
    showDebugCandidates: false,
    showHands: true,
    showGuides: true,
  },
  selectedQuadId: null,
  hoveredQuadId: null,
  editedCorners: null,
  previewExtrudeDepth: null,
  planeCalibration: loadPlaneCalibration(),
  planeTrackingLost: false,
  measurements: [],
  stats: {
    rawCount: 0,
    filteredCount: 0,
    stableCount: 0,
    detectMs: 0,
    handMs: 0,
    fps: 0,
    resolution: '640×480',
  },

  setAppMode: (appMode) => set({ appMode }),
  setDisplayLayout: (displayLayout) => set({ displayLayout }),
  setSubMode: (subMode) => set({ subMode }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setMirror: (mirror) => set({ mirror }),
  setResolutionIndex: (resolutionIndex) => set({ resolutionIndex }),
  setDeviceId: (deviceId) => set({ deviceId }),
  updateDetection: (patch) => set((s) => ({ detection: { ...s.detection, ...patch } })),
  updateOverlays: (patch) => set((s) => ({ overlays: { ...s.overlays, ...patch } })),
  setSelectedQuad: (selectedQuadId, corners) =>
    set({ selectedQuadId, editedCorners: corners ? (corners.map((c) => ({ ...c })) as [Pt2, Pt2, Pt2, Pt2]) : null }),
  setHoveredQuadId: (hoveredQuadId) => set({ hoveredQuadId }),
  setEditedCorners: (editedCorners) => set({ editedCorners }),
  setPreviewExtrudeDepth: (previewExtrudeDepth) => set({ previewExtrudeDepth }),
  setPlaneCalibration: (planeCalibration) => {
    savePlaneCalibration(planeCalibration);
    set({ planeCalibration, planeTrackingLost: false });
  },
  setPlaneTrackingLost: (planeTrackingLost) => set({ planeTrackingLost }),
  addMeasurement: (m) => set((s) => ({ measurements: [...s.measurements, m] })),
  clearMeasurements: () => set({ measurements: [] }),
  setStats: (patch) => set((s) => ({ stats: { ...s.stats, ...patch } })),
}));
