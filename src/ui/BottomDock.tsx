import { Camera, Magnet, Pause, Play, Undo2, X, Check } from 'lucide-react';
import type { CameraStatus, DrawPlaneKind, DrawSubMode, SnapMode, TrackingStatus } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';

interface BottomDockProps {
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  cameraMessage: string;
  activeGestureLabel: string;
  gestureAccepted: boolean;
  handsDetected: number;
  pipCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  showPip: boolean;
  onTogglePip: () => void;
  onCommitBox: () => void;
  onCommitStroke: (extrude: boolean) => void;
}

const TOOL_HINTS: Record<string, string> = {
  select: 'Click or pinch an object to select. Drag empty space to orbit. Two-hand pinch scales & rotates.',
  translate: 'Drag XYZ gizmo arrows, or pinch-drag objects with your dominant hand.',
  rotate: 'Drag gizmo rings, or hold both hands to rotate in 3D.',
  scale: 'Drag gizmo cubes, or spread/close both pinched hands to scale proportionally.',
  box: 'Click/pinch Corner 1 → move for width & depth → click/pinch → move up for height → confirm.',
  sphere: 'Click or pinch grid/surface to place sphere.',
  cylinder: 'Click or pinch grid/surface to place cylinder.',
  cone: 'Click or pinch grid/surface to place cone.',
  pyramid: 'Click or pinch grid/surface to place pyramid.',
  torus: 'Click or pinch grid/surface to place torus.',
  plane: 'Click or pinch grid/surface to place plane.',
  polygon: 'Click or pinch grid/surface to place polygon.',
  extrude: 'Click or pinch grid/surface to place extruded profile.',
  draw: 'Index-pinch or drag on the drawing plane. Pause, undo vertex, finish stroke, or extrude profile.',
  measure_distance: 'Pick two snapped points to measure exact point-to-point distance.',
  measure_angle: 'Pick three points (start, vertex, end) to measure angle in degrees.',
  edit_mesh: 'Click a vertex, edge, or face handle on the selected mesh to nudge geometry.',
};

export function BottomDock({
  cameraStatus,
  trackingStatus,
  cameraMessage,
  activeGestureLabel,
  gestureAccepted,
  handsDetected,
  pipCanvasRef,
  showPip,
  onTogglePip,
  onCommitBox,
  onCommitStroke,
}: BottomDockProps) {
  const activeTool = useSceneStore((s) => s.activeTool);
  const snapMode = useSceneStore((s) => s.snapMode);
  const telemetry = useSceneStore((s) => s.telemetry);
  const pendingBox = useSceneStore((s) => s.pendingBox);
  const drawSubMode = useSceneStore((s) => s.drawSubMode);
  const drawPlane = useSceneStore((s) => s.drawPlane);
  const drawOffset = useSceneStore((s) => s.drawOffset);
  const activeStrokePoints = useSceneStore((s) => s.activeStrokePoints);
  const activeStrokePaused = useSceneStore((s) => s.activeStrokePaused);
  const inspectorOpen = useSceneStore((s) => s.inspectorOpen);

  const setSnapMode = useSceneStore((s) => s.setSnapMode);
  const setDrawSubMode = useSceneStore((s) => s.setDrawSubMode);
  const setDrawPlane = useSceneStore((s) => s.setDrawPlane);
  const setDrawOffset = useSceneStore((s) => s.setDrawOffset);
  const setPendingBox = useSceneStore((s) => s.setPendingBox);
  const setActiveStrokePoints = useSceneStore((s) => s.setActiveStrokePoints);
  const setActiveStrokePaused = useSceneStore((s) => s.setActiveStrokePaused);

  const statusTone =
    trackingStatus === 'tracking'
      ? 'ok'
      : cameraStatus === 'denied' || cameraStatus === 'error' || cameraStatus === 'unavailable'
        ? 'err'
        : trackingStatus === 'lost' || trackingStatus === 'loading_model'
          ? 'warn'
          : 'idle';

  return (
    <>
      {/* Contextual spatial drawing bar */}
      {activeTool === 'draw' && (
        <div className={`floating-toolbar ${inspectorOpen ? '' : 'floating-toolbar--wide'}`} role="toolbar" aria-label="Spatial drawing controls">
          <div className="segmented">
            {(['freehand', 'polyline', 'curve', 'closed_profile'] as DrawSubMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`seg-btn ${drawSubMode === m ? 'is-active' : ''}`}
                onClick={() => setDrawSubMode(m)}
              >
                {m === 'closed_profile' ? 'Profile' : m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>

          <div className="segmented">
            {(['xy', 'xz', 'yz'] as DrawPlaneKind[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`seg-btn ${drawPlane === p ? 'is-active' : ''}`}
                onClick={() => setDrawPlane(p)}
              >
                {p.toUpperCase()}
              </button>
            ))}
          </div>

          <label className="depth-ctrl" title="Drawing plane offset">
            <span>Depth</span>
            <input
              type="range"
              min="-3"
              max="3"
              step="0.1"
              value={drawOffset}
              onChange={(e) => setDrawOffset(Number(e.target.value))}
            />
            <span className="mono">{drawOffset.toFixed(1)}</span>
          </label>

          <button
            type="button"
            className="btn-sm"
            onClick={() => setActiveStrokePaused(!activeStrokePaused)}
          >
            {activeStrokePaused ? <Play size={12} /> : <Pause size={12} />}
            {activeStrokePaused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            className="btn-sm"
            disabled={activeStrokePoints.length === 0}
            onClick={() => setActiveStrokePoints(activeStrokePoints.slice(0, -1))}
            title="Undo last stroke point"
          >
            <Undo2 size={12} />
          </button>

          <button
            type="button"
            className="btn-sm btn-sm--accent"
            disabled={activeStrokePoints.length < 2}
            onClick={() => onCommitStroke(false)}
          >
            <Check size={12} /> Finish
          </button>

          <button
            type="button"
            className="btn-sm"
            disabled={activeStrokePoints.length < 3}
            onClick={() => onCommitStroke(true)}
            title="Convert closed sketch to solid 3D extrusion"
          >
            Extrude
          </button>

          <button
            type="button"
            className="btn-sm"
            disabled={activeStrokePoints.length === 0}
            onClick={() => setActiveStrokePoints([])}
            aria-label="Cancel stroke"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Contextual box creation confirm bar */}
      {activeTool === 'box' && pendingBox && (
        <div className={`floating-toolbar ${inspectorOpen ? '' : 'floating-toolbar--wide'}`} role="toolbar" aria-label="Box creation controls">
          <span className="mono hint-inline">
            {pendingBox.stage === 'sizing_base' ? 'Step 2/3: drag base width & depth' : 'Step 3/3: adjust height & confirm'}
          </span>
          <button type="button" className="btn-sm btn-sm--accent" onClick={onCommitBox}>
            <Check size={12} /> Create box
          </button>
          <button type="button" className="btn-sm" onClick={() => setPendingBox(null)}>
            <X size={12} /> Cancel
          </button>
        </div>
      )}

      {/* Compact live webcam hand-skeleton PIP */}
      {showPip && (
        <div className="camera-pip" aria-label="Live webcam hand tracking overlay">
          <div className="camera-pip__head">
            <span className={`status-dot dot-${statusTone}`} aria-hidden="true" />
            <span>
              {trackingStatus === 'tracking'
                ? `${handsDetected} hand${handsDetected === 1 ? '' : 's'} tracked`
                : cameraStatus === 'ready'
                  ? trackingStatus === 'loading_model'
                    ? 'Loading tracker…'
                    : trackingStatus === 'lost'
                      ? 'Tracking lost'
                      : 'Ready for hands'
                  : cameraMessage || 'Camera idle'}
            </span>
            <button type="button" className="icon-xs" onClick={onTogglePip} aria-label="Hide webcam preview">
              <X size={12} />
            </button>
          </div>
          <canvas ref={pipCanvasRef} width={256} height={192} className="camera-pip__canvas" />
          {cameraStatus !== 'ready' && (
            <div className="camera-pip__empty">
              <Camera size={18} />
              <span>{cameraMessage || 'Enable Cam to track both hands locally'}</span>
            </div>
          )}
        </div>
      )}

      {/* Single bottom telemetry status strip */}
      <footer className="statusbar" role="status" aria-live="polite">
        <div className="statusbar__left">
          <button type="button" className="status-chip" onClick={onTogglePip} title="Toggle webcam skeleton PIP">
            <span className={`status-dot dot-${statusTone}`} aria-hidden="true" />
            <span>
              {trackingStatus === 'tracking'
                ? `${handsDetected} hand${handsDetected === 1 ? '' : 's'}`
                : cameraStatus === 'ready'
                  ? 'Cam on'
                  : cameraStatus === 'denied'
                    ? 'Cam denied'
                    : cameraStatus === 'unavailable'
                      ? 'No cam'
                      : 'Mouse/KB'}
            </span>
          </button>

          <span className={`gesture-pill ${gestureAccepted ? 'is-accepted' : ''}`}>
            {activeGestureLabel}
          </span>

          <span className="statusbar__hint">{TOOL_HINTS[activeTool] ?? ''}</span>
        </div>

        <div className="statusbar__right">
          <div className="snap-wrap" title="Snap mode">
            <Magnet size={12} />
            <label htmlFor="snap-select" className="sr-only">Snap mode</label>
            <select
              id="snap-select"
              className="snap-select"
              value={snapMode}
              onChange={(e) => setSnapMode(e.target.value as SnapMode)}
            >
              <option value="none">Free</option>
              <option value="grid">Grid</option>
              <option value="vertex">Vertex</option>
              <option value="edge">Edge</option>
              <option value="face">Face</option>
            </select>
          </div>

          <span className="mono metric-pill" title="Viewport render FPS & triangles">
            {telemetry.fps} FPS · {telemetry.triangleCount} tri
          </span>
          {telemetry.trackingFps > 0 && (
            <span className="mono metric-pill hide-sm" title="Hand tracking inference time">
              CV {telemetry.trackingMs.toFixed(0)}ms
            </span>
          )}
        </div>
      </footer>
    </>
  );
}
