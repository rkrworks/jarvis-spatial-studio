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
  /** Normalized pinch distance (thumbTip to indexTip / palmWidth, aspect-corrected). */
  pinchRatio: number;
  /** True 3D thumb-to-index distance in metres (worldLandmarks, 1€ filtered). */
  pinchWorldDistM?: number;
  /** Video aspect ratio (width / height) used for isotropic screen checks. */
  aspect?: number;
  /** True if key landmarks fall near/outside camera frame edges. */
  outOfFrame?: boolean;
  /** True when hand pose is a closed fist (guard prevents accidental pinch starts). */
  isFist?: boolean;
  /** Full per-finger pinch diagnostics (index, middle, ring, little). */
  pinches?: import('../tracking/pinchDetector').PinchStateMap;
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

export type GestureContext =
  | 'idle'
  | 'selecting'
  | 'dragging'
  | 'sketching'
  | 'measuring'
  | 'section_view'
  | 'assembly_explode';

export type GestureName =
  | 'none'
  | 'pinch'
  | 'double_pinch'
  | 'pinch_middle'
  | 'pinch_ring'
  | 'pinch_little'
  | 'open_palm'
  | 'fist'
  | 'fist_twist'
  | 'point'
  | 'two_finger'
  | 'three_finger'
  | 'four_finger'
  | 'thumbs_up'
  | 'thumbs_down'
  | 'l_shape'
  | 'ok_sign'
  | 'pinky_up'
  | 'rock_sign'
  | 'call_sign'
  | 'swipe_left'
  | 'swipe_right'
  | 'swipe_up'
  | 'swipe_down'
  | 'circle_draw'
  | 'push_in'
  | 'pull_out'
  | 'two_hand_scale'
  | 'two_hand_rotate'
  | 'two_hand_pan'
  | 'two_hand_transform'
  | 'both_palms_open'
  | 'both_fists_apart'
  | 'both_l_frame'
  | 'palms_together'
  | 'cross_index_delete'
  // 10 new spatial modelling & camera gestures
  | 'camera_zoom_in'
  | 'camera_zoom_out'
  | 'explode_assembly'
  | 'reassemble_assembly'
  | 'duplicate_flick'
  | 'isolate_selection'
  | 'show_all_objects'
  | 'section_view_toggle'
  | 'lock_selection'
  | 'toggle_precision_grid';

export interface GestureEvent {
  id: number;
  gesture: GestureName;
  /** Resolved action string (respects user remapping). */
  action?: string;
  hand: Handedness | 'Both';
  timestampMs: number;
  accepted: boolean;
  pendingConfirm?: boolean;
  reason?: string;
}

export interface HandGestureState {
  handedness: Handedness;
  rawGesture: GestureName;
  activeGesture: GestureName;
  /** Top candidate gesture waiting for hold confirmation (for pre-commit progress ring). */
  candidateGesture?: GestureName;
  /** Resolved action label for pre-commit HUD badge. */
  pendingActionLabel?: string;
  /** Progress toward dwell confirmation in [0, 1]. */
  dwellProgress: number;
  pinching: boolean;
  /** Live per-pose confidence scores [0..1] from unified classifier. */
  scores?: Record<string, number>;
  /** Margin between winning pose and runner-up. */
  winnerMargin?: number;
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

export interface PendingGestureConfirm {
  gesture: GestureName;
  action: string;
  label: string;
  expiresAtMs: number;
}

export interface GestureSnapshot {
  hands: TrackedHand[];
  handStates: Partial<Record<Handedness, HandGestureState>>;
  dominantGesture: GestureName;
  context?: GestureContext;
  twoHand: TwoHandRelation | null;
  /** Continuous baseline-relative camera zoom velocity delta (>0 zoom in, <0 zoom out). */
  cameraZoomDelta?: number;
  /** Optional preview state for section plane or explosion factor before commit. */
  previewCue?: { kind: 'zoom' | 'explode' | 'section' | 'isolate' | 'grid' | 'lock'; label: string } | null;
  lastEvent: GestureEvent | null;
  pendingConfirm?: PendingGestureConfirm | null;
}

export interface PerHandPinchCalibration {
  enterM: number;
  exitM: number;
  touchingMedianM?: number;
  oneCmMedianM?: number;
  calibratedAt?: number;
}

export interface CalibrationSettings {
  /** Primary metric 3D enter threshold (metres). Default 0.020 m (2.0 cm). */
  pinchEnterM: number;
  /** Primary metric 3D release threshold (metres). Default 0.030 m (3.0 cm). */
  pinchExitM: number;
  /** Secondary aspect-corrected screen distance / palm width enter threshold. */
  pinchScreenRatioEnter: number;
  /** Secondary aspect-corrected screen distance / palm width exit threshold. */
  pinchScreenRatioExit: number;
  /** Per-hand calibrated pinch overrides (recorded 2s touching + 2s 1cm apart). */
  perHandPinch: Partial<Record<Handedness, PerHandPinchCalibration>>;
  /** Legacy compatibility fields kept clamped tightly for older UI helpers. */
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
  /** Dwell required for deliberate hold actions (ms). */
  threeFingerDwellMs: number;
  /** Pose classifier enter/exit/margin thresholds. */
  poseEnterScore: number;
  poseExitScore: number;
  poseMargin: number;
  /** User action remaps: gestureId -> custom action key. */
  gestureRemap: Record<string, string>;
  /** Gesture IDs turned off by the user. */
  disabledGestures: string[];
  /** Show live pinch debug overlay on camera PiP / viewport. */
  showPinchDebug: boolean;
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
