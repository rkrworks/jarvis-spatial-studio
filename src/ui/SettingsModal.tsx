import { X } from 'lucide-react';
import { FUTURE_CAPABILITIES } from '../extensions/architecture';
import { useSceneStore } from '../scene/sceneStore';

export function SettingsModal() {
  const settingsOpen = useSceneStore((s) => s.settingsOpen);
  const helpOpen = useSceneStore((s) => s.helpOpen);
  const setSettingsOpen = useSceneStore((s) => s.setSettingsOpen);
  const setHelpOpen = useSceneStore((s) => s.setHelpOpen);

  const showGrid = useSceneStore((s) => s.showGrid);
  const showAxes = useSceneStore((s) => s.showAxes);
  const showParticles = useSceneStore((s) => s.showParticles);
  const showMeasurements = useSceneStore((s) => s.showMeasurements);
  const toggleFlag = useSceneStore((s) => s.toggleFlag);

  const workspaceMode = useSceneStore((s) => s.workspaceMode);
  const cameraProjection = useSceneStore((s) => s.cameraProjection);
  const setWorkspaceMode = useSceneStore((s) => s.setWorkspaceMode);
  const setCameraProjection = useSceneStore((s) => s.setCameraProjection);
  const ws = useSceneStore((s) => s.getActiveWorkspace());
  const setGridConfig = useSceneStore((s) => s.setGridConfig);

  if (settingsOpen) {
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Workspace settings">
        <div className="modal-card">
          <div className="modal-card__head">
            <h2>Workspace Settings &amp; Architecture</h2>
            <button type="button" className="icon-xs" onClick={() => setSettingsOpen(false)} aria-label="Close settings">
              <X size={16} />
            </button>
          </div>
          <div className="modal-card__body">
            <h3>Mode &amp; projection</h3>
            <div className="toggle-grid">
              <div className="segmented segmented--full">
                <button type="button" className={`seg-btn ${workspaceMode === 'creative' ? 'is-active' : ''}`} onClick={() => setWorkspaceMode('creative')}>Creative</button>
                <button type="button" className={`seg-btn ${workspaceMode === 'engineering' ? 'is-active' : ''}`} onClick={() => setWorkspaceMode('engineering')}>Engineering</button>
              </div>
              <div className="segmented segmented--full">
                <button type="button" className={`seg-btn ${cameraProjection === 'perspective' ? 'is-active' : ''}`} onClick={() => setCameraProjection('perspective')}>Perspective</button>
                <button type="button" className={`seg-btn ${cameraProjection === 'orthographic' ? 'is-active' : ''}`} onClick={() => setCameraProjection('orthographic')}>Orthographic</button>
              </div>
            </div>

            <div className="divider" />
            <h3>Viewport overlays</h3>
            <div className="toggle-grid">
              <label className="check-row">
                <input type="checkbox" checked={showGrid} onChange={() => toggleFlag('showGrid')} />
                <span>Floor grid</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={showAxes} onChange={() => toggleFlag('showAxes')} />
                <span>XYZ coordinate axes</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={showParticles} onChange={() => toggleFlag('showParticles')} />
                <span>Ambient dust particles</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={showMeasurements} onChange={() => toggleFlag('showMeasurements')} />
                <span>Measurement guides &amp; labels</span>
              </label>
            </div>

            <div className="divider" />
            <h3>Grid snap step (scene m)</h3>
            <div className="vec2-grid">
              <label className="num-field">
                <span className="axis-tag">Step</span>
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  max="2"
                  value={ws.gridStep}
                  onChange={(e) => setGridConfig(ws.gridSize, ws.gridDivisions, Number(e.target.value))}
                />
              </label>
              <label className="num-field">
                <span className="axis-tag">Size</span>
                <input
                  type="number"
                  step="2"
                  min="4"
                  max="40"
                  value={ws.gridSize}
                  onChange={(e) => setGridConfig(Number(e.target.value), ws.gridDivisions, ws.gridStep)}
                />
              </label>
            </div>

            <div className="divider" />
            <h3>Privacy &amp; local processing</h3>
            <p className="hint-text">
              MediaPipe Hand Landmarker runs 100% locally in WebAssembly/WebGL inside your browser. Webcam frames are never uploaded or sent to any API.
            </p>

            <div className="divider" />
            <h3>Future-ready extension modules</h3>
            <p className="hint-text">
              Typed adapter contracts are prepared in <code>src/extensions/architecture.ts</code>. These capabilities are not yet active in the viewport:
            </p>
            <ul className="roadmap-list">
              {FUTURE_CAPABILITIES.map((cap) => (
                <li key={cap.id}>
                  <strong>{cap.title}</strong>
                  <span>{cap.summary}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  if (helpOpen) {
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Shortcuts and gesture guide">
        <div className="modal-card">
          <div className="modal-card__head">
            <h2>Gestures &amp; Keyboard Shortcuts</h2>
            <button type="button" className="icon-xs" onClick={() => setHelpOpen(false)} aria-label="Close help">
              <X size={16} />
            </button>
          </div>
          <div className="modal-card__body">
            <h3>Hand gestures</h3>
            <dl className="shortcuts-table">
              <dt>Pinch (thumb + index)</dt><dd>Select, grab, place, draw, or confirm box corners</dd>
              <dt>Two-hand spread / close</dt><dd>Scale selected object proportionally</dd>
              <dt>Two-hand move / tilt</dt><dd>Translate and rotate selected object</dd>
              <dt>Open palm</dt><dd>Release grabbed object / finish stroke</dd>
              <dt>Closed fist</dt><dd>Hold or drag selected object</dd>
              <dt>Index point</dt><dd>Hover cursor at objects or measurement points</dd>
              <dt>Two fingers</dt><dd>Precision secondary pose readout</dd>
              <dt>Swipe left / right</dt><dd>Cycle active tool</dd>
              <dt>Three-finger hold</dt><dd>Deliberate undo (520 ms dwell)</dd>
            </dl>
            <div className="divider" />
            <h3>Keyboard fallback</h3>
            <dl className="shortcuts-table">
              <dt>Q / G / R / S</dt><dd>Select / Move / Rotate / Scale gizmo</dd>
              <dt>B / D / E</dt><dd>Box tool / Draw tool / Mesh edit</dd>
              <dt>M / A</dt><dd>Measure distance / Measure angle</dd>
              <dt>F / V / I</dt><dd>Focus selection / Voice command / Toggle inspector</dd>
              <dt>Ctrl+Z / Ctrl+Y</dt><dd>Undo / Redo</dd>
              <dt>Ctrl+D / Delete</dt><dd>Duplicate / Delete selected</dd>
              <dt>Ctrl+S</dt><dd>Save workspace locally</dd>
              <dt>Esc</dt><dd>Cancel active stroke / box / return to Select</dd>
            </dl>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
