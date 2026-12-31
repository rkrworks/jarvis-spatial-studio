export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export type UnitKind = 'mm' | 'cm' | 'm' | 'in';

export type Handedness = 'Left' | 'Right';

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface TrackedHand {
  handedness: Handedness;
  score: number;
  /** Normalized image-space landmarks (21 points, x/y in [0,1]). */
  landmarks: Landmark3D[];
  /** Metric-ish world landmarks relative to hand center (21 points). */
  worldLandmarks: Landmark3D[];
  /** Palm center in normalized image coordinates. */
  palmCenter: Landmark3D;
  /** Index fingertip in normalized image coordinates. */
  indexTip: Landmark3D;
  /** Thumb tip in normalized image coordinates. */
  thumbTip: Landmark3D;
  /** Normalized pinch distance (thumbTip to indexTip / palmScale). */
  pinchRatio: number;
  /** Pinch midpoint in normalized coordinates. */
  pinchPoint: Landmark3D;
  /** Extension state per finger [thumb, index, middle, ring, pinky], 0 curled -> 1 extended. */
  fingerExtensions: [number, number, number, number, number];
  /** Hand orientation angle (radians) in image XY plane (wrist -> middle MCP). */
  rollAngle: number;
  /** Apparent hand size in normalized coordinates (wrist to middle MCP). */
  palmScale: number;
  /** Timestamp (ms) when last detected directly by the detector. */
  lastSeenMs: number;
  /** True when coasting briefly during temporary occlusion. */
  occluded: boolean;
}

export type GestureName =
  | 'none'
  | 'pinch'
  | 'open_palm'
  | 'fist'
  | 'point'
  | 'two_finger'
  | 'three_finger'
  | 'swipe_left'
  | 'swipe_right'
  | 'swipe_up'
  | 'swipe_down'
  | 'two_hand_scale'
  | 'two_hand_transform';

export interface GestureEvent {
  id: number;
  gesture: GestureName;
  hand: Handedness | 'Both';
  timestampMs: number;
  accepted: boolean;
  reason?: string;
}

export interface HandGestureState {
  handedness: Handedness;
  rawGesture: GestureName;
  activeGesture: GestureName;
  /** Progress toward dwell confirmation in [0, 1]. */
  dwellProgress: number;
  pinching: boolean;
  acceptedFlashMs: number;
}

export interface TwoHandRelation {
  distance: number;
  midpoint: Vec3;
  angleRad: number;
  deltaDistance: number;
  deltaMidpoint: Vec3;
  deltaAngleRad: number;
  active: boolean;
}

export interface GestureSnapshot {
  hands: TrackedHand[];
  handStates: Partial<Record<Handedness, HandGestureState>>;
  dominantGesture: GestureName;
  twoHand: TwoHandRelation | null;
  lastEvent: GestureEvent | null;
}

export interface CalibrationSettings {
  pinchEnterRatio: number;
  pinchExitRatio: number;
  curlThreshold: number;
  extendThreshold: number;
  smoothingMinCutoff: number;
  smoothingBeta: number;
  dwellMs: number;
  cooldownMs: number;
  swipeVelocityThreshold: number;
  dominantHand: Handedness;
  cursorSensitivity: number;
  /** True to allow gesture triggers; false pauses gesture actions while keeping skeleton visible. */
  gesturesEnabled: boolean;
  /** Dwell required for deliberate undo/redo three-finger hold (ms). */
  threeFingerDwellMs: number;
}

export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'ready'
  | 'denied'
  | 'unavailable'
  | 'error';

export type TrackingStatus =
  | 'idle'
  | 'loading_model'
  | 'ready'
  | 'tracking'
  | 'lost'
  | 'error';

export interface CameraResolution {
  label: string;
  width: number;
  height: number;
}

export const CAMERA_RESOLUTIONS: readonly CameraResolution[] = [
  { label: '320×240 (Fast)', width: 320, height: 240 },
  { label: '640×480 (Balanced)', width: 640, height: 480 },
  { label: '960×540 (Sharp)', width: 960, height: 540 },
  { label: '1280×720 (HD)', width: 1280, height: 720 },
];

export type WorkspaceMode = 'creative' | 'engineering';

export type CameraProjection = 'perspective' | 'orthographic';

export type ToolId =
  | 'select'
  | 'translate'
  | 'rotate'
  | 'scale'
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'pyramid'
  | 'torus'
  | 'plane'
  | 'polygon'
  | 'extrude'
  | 'draw'
  | 'measure_distance'
  | 'measure_angle'
  | 'edit_mesh';

export type DrawSubMode = 'freehand' | 'polyline' | 'curve' | 'closed_profile';

export type DrawPlaneKind = 'xz' | 'xy' | 'yz';

export type MeshEditMode = 'vertex' | 'edge' | 'face';

export type SnapMode = 'none' | 'grid' | 'vertex' | 'edge' | 'face';

export type PrimitiveKind =
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'pyramid'
  | 'torus'
  | 'plane'
  | 'polygon'
  | 'extrusion'
  | 'sketch'
  | 'custom_mesh'
  | 'group';

export interface PrimitiveParams {
  // Box
  width?: number;
  height?: number;
  depth?: number;
  // Sphere / Cylinder / Cone / Pyramid / Torus / Polygon
  radius?: number;
  radiusTop?: number;
  radiusBottom?: number;
  tube?: number;
  sides?: number;
  segments?: number;
  // Plane
  planeWidth?: number;
  planeDepth?: number;
  // Extrusion / Sketch
  profile?: Vec2[];
  extrudeDepth?: number;
  bevelEnabled?: boolean;
  strokePoints?: Vec3[];
  strokeRadius?: number;
  closed?: boolean;
  curveMode?: DrawSubMode;
  drawPlane?: DrawPlaneKind;
  drawOffset?: number;
  // Custom baked mesh (used after CSG booleans, subdivide, mirror, combine, vertex edits)
  positions?: number[];
  indices?: number[];
}

export interface SceneObjectData {
  id: string;
  name: string;
  kind: PrimitiveKind;
  parentId: string | null;
  position: Vec3;
  rotation: Vec3; // Euler XYZ in radians
  scale: Vec3;
  color: string;
  opacity: number;
  wireframe: boolean;
  visible: boolean;
  locked: boolean;
  params: PrimitiveParams;
  /** Monotonic revision incremented only when geometry-affecting fields (`kind`, `params`) change. */
  geometryRevision?: number;
  createdAt: number;
}

export interface MeasurementRecord {
  id: string;
  kind: 'distance' | 'angle' | 'object_info';
  label: string;
  /** World-space anchor points: 2 for distance, 3 for angle (p2 is vertex). */
  points: Vec3[];
  /** Optional linked object IDs so anchors track object transforms if simple single-vertex snap. */
  attachedObjectIds?: Array<string | null>;
  /** Local-space anchors when attached to objects. */
  localPoints?: Array<Vec3 | null>;
  value: number; // meters or degrees
  createdAt: number;
}

export interface SnapResult {
  point: Vec3;
  mode: SnapMode;
  objectId: string | null;
  label: string;
}

export interface ObjectMetrics {
  width: number;
  height: number;
  depth: number;
  radius: number | null;
  diameter: number | null;
  perimeter: number | null;
  surfaceArea: number;
  volume: number;
  centroid: Vec3;
  boundingMin: Vec3;
  boundingMax: Vec3;
  vertexCount: number;
  triangleCount: number;
}

export const CURRENT_WORKSPACE_SCHEMA_VERSION = 2;

export interface SceneWorkspace {
  /** Schema version for forward migrations (v1 legacy -> v2 with geometryRevision + scene graph). */
  schemaVersion?: number;
  id: string;
  name: string;
  objects: SceneObjectData[];
  measurements: MeasurementRecord[];
  gridSize: number;
  gridDivisions: number;
  gridStep: number;
  unit: UnitKind;
  /** Ratio multiplier when user explicitly calibrates real-world scale (1 = raw scene meters). */
  scaleCalibrated: boolean;
  calibrationFactor: number;
  updatedAt: number;
}

export interface PerformanceTelemetry {
  fps: number;
  frameMs: number;
  trackingFps: number;
  trackingMs: number;
  pixelRatio: number;
  adaptiveQuality: 'high' | 'balanced' | 'performance';
  triangleCount: number;
  objectCount: number;
  drawCalls: number;
}

export interface SafeAppCommand {
  type:
    | 'create_primitive'
    | 'set_dimension'
    | 'set_position'
    | 'rotate_object'
    | 'scale_object'
    | 'duplicate_selected'
    | 'delete_selected'
    | 'mirror_selected'
    | 'subdivide_selected'
    | 'measure_mode'
    | 'show_volume'
    | 'set_tool'
    | 'set_unit'
    | 'set_mode'
    | 'undo'
    | 'redo'
    | 'focus_selected'
    | 'select_all'
    | 'clear_measurements'
    | 'save_scene';
  primitive?: PrimitiveKind;
  dimension?: 'width' | 'height' | 'depth' | 'radius' | 'diameter';
  value?: number;
  unit?: UnitKind;
  axis?: 'x' | 'y' | 'z';
  degrees?: number;
  vector?: Vec3;
  tool?: ToolId;
  mode?: WorkspaceMode;
  relative?: boolean;
  name?: string;
}

export interface CommandExecutionResult {
  ok: boolean;
  message: string;
  command?: SafeAppCommand;
}

export interface PendingBoxCreation {
  stage: 'await_corner1' | 'sizing_base' | 'sizing_height';
  corner1: Vec3;
  corner2: Vec3;
  height: number;
  previewObjectId?: string;
}

export interface SelectedSubElement {
  mode: MeshEditMode;
  objectId: string;
  index: number;
  /** Vertex indices affected when editing vertex, edge, or face. */
  vertexIndices: number[];
  center: Vec3;
}

export interface ToastItem {
  id: number;
  tone: 'info' | 'ok' | 'warn' | 'err';
  text: string;
}
