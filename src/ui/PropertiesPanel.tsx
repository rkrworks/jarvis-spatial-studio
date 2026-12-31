import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useSceneStore } from '../scene/sceneStore';
import { nextFeatureId, useCadStore } from '../scene/cadStore';
import { computeObjectMetrics } from '../geometry/measurements';
import { degToRad, radToDeg } from '../geometry/math';
import {
  formatAngle,
  formatArea,
  formatLength,
  formatVolume,
  metersToUnit,
  unitLabel,
  unitToMeters,
} from '../geometry/units';
import { DraftNumberInput } from './DraftNumberInput';
import type { Vec3 } from '../types/spatial';

const CALIBRATION_STEPS = [
  { title: '1. Show open palm', desc: 'Hold one open palm steadily in view so the tracker measures your hand scale.' },
  { title: '2. Pinch thumb & index', desc: 'Pinch gently and adjust the threshold slider until the pill turns active.' },
  { title: '3. Hold three fingers', desc: 'Hold three fingers for ~0.5 s to verify deliberate undo without false triggers.' },
];

export function PropertiesPanel() {
  const width = useCadStore((s) => s.rightPanelW);
  const open = useCadStore((s) => s.rightOpen);
  const ribbonTab = useCadStore((s) => s.ribbonTab);
  const sectionView = useCadStore((s) => s.sectionView);
  const setSectionView = useCadStore((s) => s.setSectionView);
  const timeline = useCadStore((s) => s.timeline);
  const selectedFeatureId = useCadStore((s) => s.selectedFeatureId);
  const updateFeature = useCadStore((s) => s.updateFeature);
  const addFeature = useCadStore((s) => s.addFeature);
  const deleteFeature = useCadStore((s) => s.deleteFeature);
  const sketchTool = useCadStore((s) => s.sketchTool);
  const sketchPlane = useCadStore((s) => s.sketchPlane);
  const sketchOffset = useCadStore((s) => s.sketchOffset);
  const setSketchPlane = useCadStore((s) => s.setSketchPlane);
  const setSketchOffset = useCadStore((s) => s.setSketchOffset);
  const typedLength = useCadStore((s) => s.typedLength);
  const typedAngle = useCadStore((s) => s.typedAngle);
  const setTypedLength = useCadStore((s) => s.setTypedLength);
  const setTypedAngle = useCadStore((s) => s.setTypedAngle);
  const extrudeSketchToTimeline = useCadStore((s) => s.extrudeSketchToTimeline);
  const calibrationStep = useCadStore((s) => s.calibrationStep);
  const setCalibrationStep = useCadStore((s) => s.setCalibrationStep);
  const handActionCue = useCadStore((s) => s.handActionCue);

  const [filletRadius, setFilletRadius] = useState(4);
  const [chamferDist, setChamferDist] = useState(3);
  const [extrudeDist, setExtrudeDist] = useState(25);

  const workspaces = useSceneStore((s) => s.workspaces);
  const activeWsId = useSceneStore((s) => s.activeWorkspaceId);
  const selectedIds = useSceneStore((s) => s.selectedIds);
  const calibration = useSceneStore((s) => s.calibration);
  const updateObject = useSceneStore((s) => s.updateObject);
  const updateCalibration = useSceneStore((s) => s.updateCalibration);
  const deleteMeasurement = useSceneStore((s) => s.deleteMeasurement);
  const clearMeasurements = useSceneStore((s) => s.clearMeasurements);
  const booleanSelected = useSceneStore((s) => s.booleanSelected);
  const mirrorSelected = useSceneStore((s) => s.mirrorSelected);
  const subdivideSelected = useSceneStore((s) => s.subdivideSelected);

  const ws = workspaces.find((w) => w.id === activeWsId) ?? workspaces[0];
  const primary = ws.objects.find((o) => o.id === selectedIds[0]) ?? null;
  const activeFeature = timeline.find((f) => f.id === selectedFeatureId) ?? null;

  const metrics = useMemo(() => {
    if (!primary || primary.kind === 'group') return null;
    return computeObjectMetrics(primary, ws.objects);
  }, [primary, ws.objects]);

  if (!open) return null;

  const unit = ws.unit;
  const uLabel = unitLabel(unit);

  const updateVec = (field: 'position' | 'rotation' | 'scale', idx: 0 | 1 | 2, displayVal: number) => {
    if (!primary || !Number.isFinite(displayVal)) return;
    const next: Vec3 = [...primary[field]];
    if (field === 'position') next[idx] = unitToMeters(displayVal, unit, ws.calibrationFactor);
    else if (field === 'rotation') next[idx] = degToRad(displayVal);
    else next[idx] = Math.max(0.05, displayVal);
    updateObject(primary.id, { [field]: next }, true, { label: `Edit ${field}` });
  };

  return (
    <aside className="cad-panel cad-panel--right" style={{ width }} aria-label="Properties">
      <div className="cad-panel__head">
        <span>Properties · {ribbonTab}</span>
      </div>

      <div className="cad-panel__scroll">
        {/* Contextual Sketch properties (Feature 1 & 2) */}
        {ribbonTab === 'sketch' && (
          <div className="prop-group">
            <h3 className="prop-title">Active Sketch ({sketchTool})</h3>
            <div className="seg-row">
              {(['XY', 'XZ', 'YZ'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`seg-item ${sketchPlane === p ? 'is-active' : ''}`}
                  onClick={() => setSketchPlane(p)}
                >
                  {p}
                </button>
              ))}
            </div>
            <label className="num-field">
              <span className="axis-tag">Off</span>
              <DraftNumberInput value={sketchOffset} decimals={3} step={1} onCommit={setSketchOffset} ariaLabel="Sketch plane offset" />
            </label>
            <div className="vec2-grid">
              <label className="num-field">
                <span className="axis-tag">L</span>
                <input type="text" placeholder="Length" value={typedLength} onChange={(e) => setTypedLength(e.target.value)} aria-label="Typed sketch length" />
              </label>
              <label className="num-field">
                <span className="axis-tag">∠</span>
                <input type="text" placeholder="Angle°" value={typedAngle} onChange={(e) => setTypedAngle(e.target.value)} aria-label="Typed sketch angle" />
              </label>
            </div>
            <label className="num-field">
              <span className="axis-tag">Ext</span>
              <DraftNumberInput value={extrudeDist} min={1} max={500} decimals={3} step={5} onCommit={setExtrudeDist} ariaLabel="Extrude distance (mm)" />
            </label>
            <div className="action-grid">
              <button type="button" className="cad-btn cad-btn--primary" onClick={() => void extrudeSketchToTimeline(extrudeDist, 'fuse')}>
                Extrude +
              </button>
              <button type="button" className="cad-btn" onClick={() => void extrudeSketchToTimeline(extrudeDist, 'cut')}>
                Cut −
              </button>
            </div>
          </div>
        )}

        {/* Selected Body Properties */}
        {primary ? (
          <div className="prop-group">
            <h3 className="prop-title">Selection</h3>
            <input
              type="text"
              className="cad-input"
              value={primary.name}
              onChange={(e) => updateObject(primary.id, { name: e.target.value }, true, { label: `Rename ${primary.name}`, mergeKey: `rename:${primary.id}` })}
              aria-label="Object name"
            />
            <span className="hint-text">
              Position ({uLabel}) · Enter/blur commits, Esc cancels
            </span>
            <div className="vec3-grid">
              {(['X', 'Y', 'Z'] as const).map((a, i) => (
                <label key={a} className="num-field">
                  <span className="axis-tag">{a}</span>
                  <DraftNumberInput
                    value={metersToUnit(primary.position[i], unit, ws.calibrationFactor)}
                    decimals={3}
                    step={1}
                    onCommit={(v) => updateVec('position', i as 0 | 1 | 2, v)}
                    ariaLabel={`Position ${a}`}
                  />
                </label>
              ))}
            </div>
            <span className="hint-text">Rotation (deg)</span>
            <div className="vec3-grid">
              {(['X', 'Y', 'Z'] as const).map((a, i) => (
                <label key={a} className="num-field">
                  <span className="axis-tag">{a}</span>
                  <DraftNumberInput
                    value={radToDeg(primary.rotation[i])}
                    decimals={2}
                    step={5}
                    onCommit={(v) => updateVec('rotation', i as 0 | 1 | 2, v)}
                    ariaLabel={`Rotation ${a}`}
                  />
                </label>
              ))}
            </div>
            <span className="hint-text">Scale</span>
            <div className="vec3-grid">
              {(['X', 'Y', 'Z'] as const).map((a, i) => (
                <label key={a} className="num-field">
                  <span className="axis-tag">{a}</span>
                  <DraftNumberInput
                    value={primary.scale[i]}
                    min={0.05}
                    decimals={3}
                    step={0.1}
                    onCommit={(v) => updateVec('scale', i as 0 | 1 | 2, v)}
                    ariaLabel={`Scale ${a}`}
                  />
                </label>
              ))}
            </div>
            <div className="action-grid action-grid--3">
              <button type="button" className="cad-btn cad-btn--sm" onClick={() => mirrorSelected('x')}>Mirror X</button>
              <button type="button" className="cad-btn cad-btn--sm" onClick={() => subdivideSelected()}>Subdiv 4×</button>
              <button type="button" className="cad-btn cad-btn--sm" onClick={() => updateObject(primary.id, { wireframe: !primary.wireframe }, true)}>
                {primary.wireframe ? 'Shaded' : 'Wire'}
              </button>
            </div>
            {selectedIds.length === 2 && (
              <div className="action-grid action-grid--3">
                <button type="button" className="cad-btn cad-btn--sm" onClick={() => booleanSelected('union')}>Union</button>
                <button type="button" className="cad-btn cad-btn--sm" onClick={() => booleanSelected('difference')}>Cut</button>
                <button type="button" className="cad-btn cad-btn--sm" onClick={() => booleanSelected('intersection')}>Intersect</button>
              </div>
            )}
          </div>
        ) : (
          <div className="empty-box">
            No body selected. Click a solid in the viewport or Model tree. Shift+drag to box-select.
          </div>
        )}

        {/* Solid CAD Feature Operations (Features 3, 4, 7 via OpenCascade worker) */}
        {ribbonTab === 'solid' && (
          <div className="prop-group">
            <h3 className="prop-title">B-Rep Solid Operations</h3>
            <div className="vec2-grid">
              <label className="num-field">
                <span className="axis-tag">R</span>
                <DraftNumberInput value={filletRadius} min={0.2} max={50} decimals={3} step={0.5} onCommit={setFilletRadius} ariaLabel="Fillet radius (mm)" />
              </label>
              <button
                type="button"
                className="cad-btn"
                onClick={() => void addFeature({ id: nextFeatureId(), type: 'fillet', label: `Fillet R${filletRadius}`, radius: filletRadius })}
              >
                Add Fillet
              </button>
            </div>
            <div className="vec2-grid">
              <label className="num-field">
                <span className="axis-tag">C</span>
                <DraftNumberInput value={chamferDist} min={0.2} max={50} decimals={3} step={0.5} onCommit={setChamferDist} ariaLabel="Chamfer distance (mm)" />
              </label>
              <button
                type="button"
                className="cad-btn"
                onClick={() => void addFeature({ id: nextFeatureId(), type: 'chamfer', label: `Chamfer ${chamferDist}`, distance: chamferDist })}
              >
                Add Chamfer
              </button>
            </div>
          </div>
        )}

        {/* Selected Timeline Feature Editor (Feature 7) */}
        {activeFeature && (
          <div className="prop-group">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="prop-title">Feature: {activeFeature.label}</h3>
              <button type="button" className="icon-btn" onClick={() => void deleteFeature(activeFeature.id)} aria-label="Delete timeline feature">
                <Trash2 size={12} />
              </button>
            </div>
            {activeFeature.type === 'box' && (
              <div className="vec3-grid">
                <label className="num-field">
                  <span className="axis-tag">W</span>
                  <DraftNumberInput value={activeFeature.width} min={1} decimals={3} step={5} onCommit={(v) => void updateFeature(activeFeature.id, { width: v })} ariaLabel="Box width mm" />
                </label>
                <label className="num-field">
                  <span className="axis-tag">D</span>
                  <DraftNumberInput value={activeFeature.depth} min={1} decimals={3} step={5} onCommit={(v) => void updateFeature(activeFeature.id, { depth: v })} ariaLabel="Box depth mm" />
                </label>
                <label className="num-field">
                  <span className="axis-tag">H</span>
                  <DraftNumberInput value={activeFeature.height} min={1} decimals={3} step={5} onCommit={(v) => void updateFeature(activeFeature.id, { height: v })} ariaLabel="Box height mm" />
                </label>
              </div>
            )}
            {activeFeature.type === 'cylinder' && (
              <div className="vec2-grid">
                <label className="num-field">
                  <span className="axis-tag">R</span>
                  <DraftNumberInput value={activeFeature.radius} min={0.5} decimals={3} step={1} onCommit={(v) => void updateFeature(activeFeature.id, { radius: v })} ariaLabel="Cylinder radius mm" />
                </label>
                <label className="num-field">
                  <span className="axis-tag">H</span>
                  <DraftNumberInput value={activeFeature.height} min={1} decimals={3} step={5} onCommit={(v) => void updateFeature(activeFeature.id, { height: v })} ariaLabel="Cylinder height mm" />
                </label>
              </div>
            )}
            {activeFeature.type === 'fillet' && (
              <label className="num-field">
                <span className="axis-tag">R</span>
                <DraftNumberInput value={activeFeature.radius} min={0.2} max={50} decimals={3} step={0.5} onCommit={(v) => void updateFeature(activeFeature.id, { radius: v, label: `Fillet R${v}` })} ariaLabel="Edit fillet radius mm" />
              </label>
            )}
            {activeFeature.type === 'chamfer' && (
              <label className="num-field">
                <span className="axis-tag">C</span>
                <DraftNumberInput value={activeFeature.distance} min={0.2} max={50} decimals={3} step={0.5} onCommit={(v) => void updateFeature(activeFeature.id, { distance: v, label: `Chamfer ${v}` })} ariaLabel="Edit chamfer distance mm" />
              </label>
            )}
          </div>
        )}

        {/* Section View (Feature 9) */}
        <div className="prop-group">
          <h3 className="prop-title">Section View</h3>
          <label className="check-row">
            <input
              type="checkbox"
              checked={sectionView.enabled}
              onChange={(e) => setSectionView({ enabled: e.target.checked })}
            />
            <span>Enable cutting plane</span>
          </label>
          {sectionView.enabled && (
            <>
              <div className="seg-row">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <button
                    key={axis}
                    type="button"
                    className={`seg-item ${sectionView.axis === axis ? 'is-active' : ''}`}
                    onClick={() => setSectionView({ axis })}
                  >
                    {axis.toUpperCase()}
                  </button>
                ))}
              </div>
              <label className="slider-row">
                <span>Offset</span>
                <span className="tabular">{sectionView.offset.toFixed(2)} m</span>
              </label>
              <input
                type="range"
                min="-3"
                max="3"
                step="0.05"
                value={sectionView.offset}
                onChange={(e) => setSectionView({ offset: Number(e.target.value) })}
              />
            </>
          )}
        </div>

        {/* Metrics & Measurements */}
        {ribbonTab === 'inspect' && (
          <div className="prop-group">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="prop-title">Inspect &amp; Measure</h3>
              {ws.measurements.length > 0 && (
                <button type="button" className="cad-btn cad-btn--sm" onClick={clearMeasurements}>Clear</button>
              )}
            </div>
            {metrics && primary && (
              <dl className="metrics-grid">
                <dt>Width (X)</dt><dd>{formatLength(metrics.width, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                <dt>Height (Y)</dt><dd>{formatLength(metrics.height, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                <dt>Depth (Z)</dt><dd>{formatLength(metrics.depth, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                <dt>Surface area</dt><dd>{formatArea(metrics.surfaceArea, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                <dt>Volume</dt><dd>{formatVolume(metrics.volume, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                <dt>Triangles</dt><dd>{metrics.triangleCount}</dd>
              </dl>
            )}
            {ws.measurements.length > 0 && (
              <ul className="cad-tree">
                {ws.measurements.map((m) => (
                  <li key={m.id} className="cad-tree-row">
                    <span className="cad-tree-row__btn">
                      <span className="cad-tree-row__name">{m.label}</span>
                      <span className="mono">{m.kind === 'distance' ? formatLength(m.value, ws.unit, ws.calibrationFactor, ws.scaleCalibrated) : formatAngle(m.value)}</span>
                    </span>
                    <button type="button" className="icon-btn" onClick={() => deleteMeasurement(m.id)} aria-label={`Delete ${m.label}`}>
                      <Trash2 size={11} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Guided Hand Control Calibration (rolled back to responsive ratio pinch) */}
        <div className="prop-group">
          <h3 className="prop-title">Hand Guidance</h3>
          <p className="hint-text">{handActionCue}</p>
          <div style={{ fontSize: 11, fontWeight: 600 }}>{CALIBRATION_STEPS[calibrationStep]?.title}</div>
          <p className="hint-text">{CALIBRATION_STEPS[calibrationStep]?.desc}</p>
          <label className="slider-row">
            <span>Pinch threshold (ratio)</span>
            <span className="tabular">{calibration.pinchEnterRatio.toFixed(2)}</span>
          </label>
          <input
            type="range"
            min="0.22"
            max="0.70"
            step="0.02"
            value={calibration.pinchEnterRatio}
            onChange={(e) => {
              const v = Number(e.target.value);
              updateCalibration({
                pinchEnterRatio: v,
                pinchExitRatio: Math.min(0.85, v + 0.14),
                pinchScreenRatioEnter: v,
                pinchScreenRatioExit: Math.min(0.85, v + 0.14),
              });
            }}
          />
          <label className="check-row" style={{ marginTop: 4 }}>
            <input
              type="checkbox"
              checked={calibration.showPinchDebug}
              onChange={(e) => updateCalibration({ showPinchDebug: e.target.checked })}
            />
            <span>Show pinch debug overlay</span>
          </label>
          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <button
              type="button"
              className="cad-btn cad-btn--sm"
              style={{ flex: 1 }}
              onClick={() => useCadStore.getState().setGestureLabOpen(true)}
            >
              Open Gesture Lab
            </button>
            <button
              type="button"
              className="cad-btn cad-btn--sm"
              onClick={() => setCalibrationStep((calibrationStep + 1) % CALIBRATION_STEPS.length)}
            >
              {calibrationStep < CALIBRATION_STEPS.length - 1 ? 'Next' : 'Reset'}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
