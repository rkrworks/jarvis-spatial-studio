import { useMemo } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal2,
  GitMerge,
  Group,
  Lock,
  Scissors,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import type { CameraDeviceInfo } from '../camera/cameraManager';
import type { MeshEditMode, UnitKind, Vec3 } from '../types/spatial';
import { CAMERA_RESOLUTIONS } from '../types/spatial';
import { GESTURE_LABELS } from '../gestures/gestureEngine';
import { computeObjectMetrics } from '../geometry/measurements';
import { degToRad, radToDeg } from '../geometry/math';
import {
  ALL_UNITS,
  formatAngle,
  formatArea,
  formatLength,
  formatVolume,
  metersToUnit,
  unitLabel,
  unitToMeters,
} from '../geometry/units';
import { useSceneStore } from '../scene/sceneStore';
import { DraftNumberInput } from './DraftNumberInput';

const SWATCH_COLORS = ['#22d3ee', '#38bdf8', '#60a5fa', '#2dd4bf', '#34d399', '#e2e8f0'];

interface InspectorPanelProps {
  gestureReadout: {
    leftGesture: string;
    rightGesture: string;
    leftDwell: number;
    rightDwell: number;
    leftPinchRatio: number | null;
    rightPinchRatio: number | null;
    handsCount: number;
  };
  devices: CameraDeviceInfo[];
  activeDeviceId: string;
  resolutionIdx: number;
  mirror: boolean;
  onChangeDevice: (id: string) => void;
  onChangeResolution: (idx: number) => void;
  onToggleMirror: () => void;
}

export function InspectorPanel({
  gestureReadout,
  devices,
  activeDeviceId,
  resolutionIdx,
  mirror,
  onChangeDevice,
  onChangeResolution,
  onToggleMirror,
}: InspectorPanelProps) {
  const inspectorOpen = useSceneStore((s) => s.inspectorOpen);
  const tab = useSceneStore((s) => s.inspectorTab);
  const setTab = useSceneStore((s) => s.setInspectorTab);
  const workspaces = useSceneStore((s) => s.workspaces);
  const activeWsId = useSceneStore((s) => s.activeWorkspaceId);
  const selectedIds = useSceneStore((s) => s.selectedIds);
  const calibration = useSceneStore((s) => s.calibration);
  const activeTool = useSceneStore((s) => s.activeTool);
  const meshEditMode = useSceneStore((s) => s.meshEditMode);
  const selectedSubElement = useSceneStore((s) => s.selectedSubElement);

  const selectIds = useSceneStore((s) => s.selectIds);
  const toggleSelectId = useSceneStore((s) => s.toggleSelectId);
  const updateObject = useSceneStore((s) => s.updateObject);
  const deleteSelected = useSceneStore((s) => s.deleteSelected);
  const duplicateSelected = useSceneStore((s) => s.duplicateSelected);
  const groupSelected = useSceneStore((s) => s.groupSelected);
  const ungroupSelected = useSceneStore((s) => s.ungroupSelected);
  const alignSelected = useSceneStore((s) => s.alignSelected);
  const distributeSelected = useSceneStore((s) => s.distributeSelected);
  const mirrorSelected = useSceneStore((s) => s.mirrorSelected);
  const subdivideSelected = useSceneStore((s) => s.subdivideSelected);
  const extrudeSelected = useSceneStore((s) => s.extrudeSelected);
  const combineSelected = useSceneStore((s) => s.combineSelected);
  const separateSelected = useSceneStore((s) => s.separateSelected);
  const booleanSelected = useSceneStore((s) => s.booleanSelected);
  const clearScene = useSceneStore((s) => s.clearScene);
  const setUnit = useSceneStore((s) => s.setUnit);
  const setScaleCalibration = useSceneStore((s) => s.setScaleCalibration);
  const deleteMeasurement = useSceneStore((s) => s.deleteMeasurement);
  const clearMeasurements = useSceneStore((s) => s.clearMeasurements);
  const setMeshEditMode = useSceneStore((s) => s.setMeshEditMode);
  const applySubElementMove = useSceneStore((s) => s.applySubElementMove);
  const updateCalibration = useSceneStore((s) => s.updateCalibration);
  const resetCalibration = useSceneStore((s) => s.resetCalibration);

  const ws = workspaces.find((w) => w.id === activeWsId) ?? workspaces[0];
  const primary = ws.objects.find((o) => o.id === selectedIds[0]) ?? null;

  const metrics = useMemo(() => {
    if (!primary || primary.kind === 'group') return null;
    return computeObjectMetrics(primary, ws.objects);
  }, [primary, ws.objects]);

  if (!inspectorOpen) return null;

  const unit = ws.unit;
  const uLabel = unitLabel(unit);

  const updateVec = (field: 'position' | 'rotation' | 'scale', idx: 0 | 1 | 2, displayVal: number) => {
    if (!primary || !Number.isFinite(displayVal)) return;
    const next: Vec3 = [...primary[field]];
    if (field === 'position') {
      next[idx] = unitToMeters(displayVal, unit, ws.calibrationFactor);
    } else if (field === 'rotation') {
      next[idx] = degToRad(displayVal);
    } else {
      next[idx] = Math.max(0.05, displayVal);
    }
    updateObject(primary.id, { [field]: next }, true);
  };

  const updateDim = (key: string, displayVal: number) => {
    if (!primary || !Number.isFinite(displayVal) || displayVal <= 0) return;
    const m = unitToMeters(displayVal, unit, ws.calibrationFactor);
    updateObject(primary.id, { params: { [key]: Math.max(0.02, m) } }, true);
  };

  return (
    <aside className="inspector" aria-label="Scene inspector">
      <div className="inspector__tabs" role="tablist">
        {(['scene', 'properties', 'measure', 'gestures'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`insp-tab ${tab === id ? 'is-active' : ''}`}
            onClick={() => setTab(id)}
          >
            {id === 'scene' ? 'Scene' : id === 'properties' ? 'Props' : id === 'measure' ? 'Measure' : 'Hands'}
          </button>
        ))}
      </div>

      <div className="inspector__body">
        {tab === 'scene' && (
          <div className="insp-section">
            <div className="section-head">
              <h2>Hierarchy ({ws.objects.length})</h2>
              <div className="section-head__actions">
                <button type="button" className="btn-xs" onClick={clearScene} title="Clear all objects">Clear</button>
              </div>
            </div>

            {ws.objects.length === 0 ? (
              <div className="empty-state">
                No objects in this workspace. Choose a primitive tool or enable webcam gestures to create one.
              </div>
            ) : (
              <ul className="tree-list">
                {ws.objects.map((o) => {
                  const sel = selectedIds.includes(o.id);
                  return (
                    <li
                      key={o.id}
                      className={`tree-row ${sel ? 'is-selected' : ''} ${o.parentId ? 'is-child' : ''}`}
                    >
                      <button
                        type="button"
                        className="tree-row__select"
                        onClick={(e) => (e.shiftKey ? toggleSelectId(o.id) : selectIds([o.id]))}
                      >
                        <span className="kind-dot" style={{ background: o.color }} aria-hidden="true" />
                        <span className="tree-row__name">{o.name}</span>
                        <span className="tree-row__kind">{o.kind.replace('_', ' ')}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-xs"
                        onClick={() => updateObject(o.id, { visible: !o.visible }, true, { label: `${o.visible ? 'Hide' : 'Show'} ${o.name}` })}
                        aria-label={o.visible ? `Hide ${o.name}` : `Show ${o.name}`}
                      >
                        {o.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button
                        type="button"
                        className="icon-xs"
                        onClick={() => updateObject(o.id, { locked: !o.locked }, true, { label: `${o.locked ? 'Unlock' : 'Lock'} ${o.name}` })}
                        aria-label={o.locked ? `Unlock ${o.name}` : `Lock ${o.name}`}
                      >
                        {o.locked ? <Lock size={13} /> : <Unlock size={13} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="divider" />

            <h3>Selection operations</h3>
            <div className="action-grid">
              <button type="button" className="btn-sm" onClick={duplicateSelected} disabled={selectedIds.length === 0}>
                <Copy size={13} /> Duplicate
              </button>
              <button type="button" className="btn-sm btn-sm--danger" onClick={deleteSelected} disabled={selectedIds.length === 0}>
                <Trash2 size={13} /> Delete
              </button>
              <button type="button" className="btn-sm" onClick={groupSelected} disabled={selectedIds.length < 2}>
                <Group size={13} /> Group
              </button>
              <button type="button" className="btn-sm" onClick={ungroupSelected} disabled={!primary || primary.kind !== 'group'}>
                <Ungroup size={13} /> Ungroup
              </button>
              <button type="button" className="btn-sm" onClick={combineSelected} disabled={selectedIds.length < 2}>
                <GitMerge size={13} /> Combine
              </button>
              <button type="button" className="btn-sm" onClick={separateSelected} disabled={!primary || primary.kind === 'group'}>
                <Scissors size={13} /> Separate
              </button>
            </div>

            <div className="divider" />

            <h3>Boolean CSG (select 2 meshes)</h3>
            <div className="action-grid action-grid--3">
              <button type="button" className="btn-sm" onClick={() => booleanSelected('union')} disabled={selectedIds.length < 2}>Union</button>
              <button type="button" className="btn-sm" onClick={() => booleanSelected('difference')} disabled={selectedIds.length < 2}>Subtract</button>
              <button type="button" className="btn-sm" onClick={() => booleanSelected('intersection')} disabled={selectedIds.length < 2}>Intersect</button>
            </div>

            <div className="divider" />

            <h3>Align & distribute</h3>
            <div className="action-grid action-grid--3">
              <button type="button" className="btn-sm" onClick={() => alignSelected('x', 'center')} disabled={selectedIds.length < 2}>Align X</button>
              <button type="button" className="btn-sm" onClick={() => alignSelected('y', 'center')} disabled={selectedIds.length < 2}>Align Y</button>
              <button type="button" className="btn-sm" onClick={() => alignSelected('z', 'center')} disabled={selectedIds.length < 2}>Align Z</button>
              <button type="button" className="btn-sm" onClick={() => distributeSelected('x')} disabled={selectedIds.length < 3}>Dist X</button>
              <button type="button" className="btn-sm" onClick={() => distributeSelected('y')} disabled={selectedIds.length < 3}>Dist Y</button>
              <button type="button" className="btn-sm" onClick={() => distributeSelected('z')} disabled={selectedIds.length < 3}>Dist Z</button>
            </div>
          </div>
        )}

        {tab === 'properties' && (
          <div className="insp-section">
            {!primary ? (
              <div className="empty-state">
                Select an object in the 3D viewport or Scene tab to edit transforms, dimensions, and geometry.
              </div>
            ) : (
              <>
                <div className="field-row">
                  <label htmlFor="obj-name" className="field-label">Name</label>
                  <input
                    id="obj-name"
                    className="input-text"
                    value={primary.name}
                    onChange={(e) => updateObject(primary.id, { name: e.target.value }, true, { label: `Rename ${primary.name}`, mergeKey: `rename:${primary.id}` })}
                  />
                </div>

                <div className="meta-row">
                  <span>Type: <strong>{primary.kind.replace('_', ' ')}</strong></span>
                  {selectedIds.length > 1 && <span className="pill-info">{selectedIds.length} selected</span>}
                </div>

                <div className="divider" />

                <h3>Position ({uLabel})</h3>
                <div className="vec3-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                    <label key={axis} className="num-field">
                      <span className={`axis-tag axis-${axis.toLowerCase()}`}>{axis}</span>
                      <DraftNumberInput
                        step={1}
                        decimals={3}
                        value={metersToUnit(primary.position[i], unit, ws.calibrationFactor)}
                        onCommit={(val) => updateVec('position', i as 0 | 1 | 2, val)}
                        ariaLabel={`Position ${axis}`}
                      />
                    </label>
                  ))}
                </div>

                <h3>Rotation (deg)</h3>
                <div className="vec3-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                    <label key={axis} className="num-field">
                      <span className={`axis-tag axis-${axis.toLowerCase()}`}>{axis}</span>
                      <DraftNumberInput
                        step={5}
                        decimals={2}
                        value={radToDeg(primary.rotation[i])}
                        onCommit={(val) => updateVec('rotation', i as 0 | 1 | 2, val)}
                        ariaLabel={`Rotation ${axis}`}
                      />
                    </label>
                  ))}
                </div>

                <h3>Scale</h3>
                <div className="vec3-grid">
                  {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                    <label key={axis} className="num-field">
                      <span className={`axis-tag axis-${axis.toLowerCase()}`}>{axis}</span>
                      <DraftNumberInput
                        step={0.1}
                        min={0.05}
                        decimals={3}
                        value={primary.scale[i]}
                        onCommit={(val) => updateVec('scale', i as 0 | 1 | 2, val)}
                        ariaLabel={`Scale ${axis}`}
                      />
                    </label>
                  ))}
                </div>

                {/* Primitive parametric dimensions */}
                {primary.kind === 'box' && (
                  <>
                    <div className="divider" />
                    <h3>Dimensions ({uLabel})</h3>
                    <div className="vec3-grid">
                      {(['width', 'height', 'depth'] as const).map((k) => (
                        <label key={k} className="num-field">
                          <span className="axis-tag">{k[0].toUpperCase()}</span>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            value={Number(metersToUnit(primary.params[k] ?? 1, unit, ws.calibrationFactor).toFixed(2))}
                            onChange={(e) => updateDim(k, Number(e.target.value))}
                          />
                        </label>
                      ))}
                    </div>
                  </>
                )}

                {(primary.kind === 'sphere' || primary.kind === 'cone' || primary.kind === 'pyramid' || primary.kind === 'torus') && (
                  <>
                    <div className="divider" />
                    <h3>Geometry ({uLabel})</h3>
                    <div className="vec2-grid">
                      <label className="num-field">
                        <span className="axis-tag">R</span>
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={Number(metersToUnit(primary.params.radius ?? 0.5, unit, ws.calibrationFactor).toFixed(2))}
                          onChange={(e) => updateDim('radius', Number(e.target.value))}
                        />
                      </label>
                      {(primary.kind === 'cone' || primary.kind === 'pyramid') && (
                        <label className="num-field">
                          <span className="axis-tag">H</span>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            value={Number(metersToUnit(primary.params.height ?? 1.1, unit, ws.calibrationFactor).toFixed(2))}
                            onChange={(e) => updateDim('height', Number(e.target.value))}
                          />
                        </label>
                      )}
                      {primary.kind === 'torus' && (
                        <label className="num-field">
                          <span className="axis-tag">T</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            value={Number(metersToUnit(primary.params.tube ?? 0.16, unit, ws.calibrationFactor).toFixed(2))}
                            onChange={(e) => updateDim('tube', Number(e.target.value))}
                          />
                        </label>
                      )}
                    </div>
                  </>
                )}

                {primary.kind === 'cylinder' && (
                  <>
                    <div className="divider" />
                    <h3>Cylinder ({uLabel})</h3>
                    <div className="vec3-grid">
                      <label className="num-field">
                        <span className="axis-tag">RT</span>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={Number(metersToUnit(primary.params.radiusTop ?? 0.45, unit, ws.calibrationFactor).toFixed(2))}
                          onChange={(e) => updateDim('radiusTop', Number(e.target.value))}
                        />
                      </label>
                      <label className="num-field">
                        <span className="axis-tag">RB</span>
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={Number(metersToUnit(primary.params.radiusBottom ?? 0.45, unit, ws.calibrationFactor).toFixed(2))}
                          onChange={(e) => updateDim('radiusBottom', Number(e.target.value))}
                        />
                      </label>
                      <label className="num-field">
                        <span className="axis-tag">H</span>
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={Number(metersToUnit(primary.params.height ?? 1.1, unit, ws.calibrationFactor).toFixed(2))}
                          onChange={(e) => updateDim('height', Number(e.target.value))}
                        />
                      </label>
                    </div>
                  </>
                )}

                <div className="divider" />

                <h3>Appearance</h3>
                <div className="swatch-row">
                  {SWATCH_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`swatch ${primary.color.toLowerCase() === hex ? 'is-active' : ''}`}
                      style={{ background: hex }}
                      onClick={() => updateObject(primary.id, { color: hex }, true, { label: `Recolor ${primary.name}` })}
                      aria-label={`Set color ${hex}`}
                    />
                  ))}
                </div>

                <label className="slider-row">
                  <span>Surface opacity</span>
                  <span className="mono">{Math.round(primary.opacity * 100)}%</span>
                </label>
                <input
                  type="range"
                  min="0.05"
                  max="0.9"
                  step="0.05"
                  value={primary.opacity}
                  onChange={(e) => updateObject(primary.id, { opacity: Number(e.target.value) }, true, { label: `Opacity ${primary.name}`, mergeKey: `opacity:${primary.id}` })}
                />

                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={primary.wireframe}
                    onChange={(e) => updateObject(primary.id, { wireframe: e.target.checked }, true, { label: `Wireframe ${primary.name}` })}
                  />
                  <span>Wireframe only</span>
                </label>

                {primary.kind !== 'group' && (
                  <>
                    <div className="divider" />
                    <h3>Mesh operations</h3>
                    <div className="action-grid">
                      <button type="button" className="btn-sm" onClick={() => extrudeSelected(0.25)}>Extrude +</button>
                      <button type="button" className="btn-sm" onClick={subdivideSelected}>Subdivide 4×</button>
                      <button type="button" className="btn-sm" onClick={() => mirrorSelected('x')}>
                        <FlipHorizontal2 size={13} /> Mirror X
                      </button>
                      <button type="button" className="btn-sm" onClick={() => mirrorSelected('z')}>Mirror Z</button>
                    </div>
                  </>
                )}

                {activeTool === 'edit_mesh' && primary.kind !== 'group' && (
                  <>
                    <div className="divider" />
                    <h3>Sub-element edit</h3>
                    <div className="segmented segmented--full">
                      {(['vertex', 'edge', 'face'] as MeshEditMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`seg-btn ${meshEditMode === m ? 'is-active' : ''}`}
                          onClick={() => setMeshEditMode(m)}
                        >
                          {m[0].toUpperCase() + m.slice(1)}
                        </button>
                      ))}
                    </div>
                    {selectedSubElement ? (
                      <div className="subel-box">
                        <div className="mono">
                          Selected {selectedSubElement.mode} #{selectedSubElement.index}
                        </div>
                        <div className="action-grid action-grid--3">
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([-0.15, 0, 0])}>-X</button>
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([0, 0.15, 0])}>+Y</button>
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([0.15, 0, 0])}>+X</button>
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([0, 0, -0.15])}>-Z</button>
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([0, -0.15, 0])}>-Y</button>
                          <button type="button" className="btn-sm" onClick={() => applySubElementMove([0, 0, 0.15])}>+Z</button>
                        </div>
                      </div>
                    ) : (
                      <div className="hint-text">Click a colored marker on the mesh to nudge its vertices.</div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'measure' && (
          <div className="insp-section">
            <h3>Display units</h3>
            <div className="segmented segmented--full">
              {ALL_UNITS.map((u: UnitKind) => (
                <button
                  key={u}
                  type="button"
                  className={`seg-btn ${ws.unit === u ? 'is-active' : ''}`}
                  onClick={() => setUnit(u)}
                >
                  {u}
                </button>
              ))}
            </div>

            <div className="scale-note">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={ws.scaleCalibrated}
                  onChange={(e) => setScaleCalibration(e.target.checked, ws.calibrationFactor)}
                />
                <span>Real-world scale calibrated</span>
              </label>
              {ws.scaleCalibrated ? (
                <label className="num-field">
                  <span className="axis-tag">×</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.01"
                    value={ws.calibrationFactor}
                    onChange={(e) => setScaleCalibration(true, Number(e.target.value))}
                  />
                </label>
              ) : (
                <p className="hint-text">
                  Values marked <strong>*</strong> are uncalibrated scene units (1 unit = 1 nominal m). Webcam tracking alone does not provide real-world metric scale.
                </p>
              )}
            </div>

            {metrics && primary && (
              <>
                <div className="divider" />
                <h3>{primary.name} metrics</h3>
                <dl className="metrics-table">
                  <dt>Width (X)</dt><dd>{formatLength(metrics.width, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                  <dt>Height (Y)</dt><dd>{formatLength(metrics.height, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                  <dt>Depth (Z)</dt><dd>{formatLength(metrics.depth, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                  {metrics.radius !== null && (
                    <><dt>Radius</dt><dd>{formatLength(metrics.radius, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd></>
                  )}
                  {metrics.diameter !== null && (
                    <><dt>Diameter</dt><dd>{formatLength(metrics.diameter, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd></>
                  )}
                  {metrics.perimeter !== null && (
                    <><dt>Perimeter</dt><dd>{formatLength(metrics.perimeter, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd></>
                  )}
                  <dt>Surface area</dt><dd>{formatArea(metrics.surfaceArea, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                  <dt>Volume</dt><dd>{formatVolume(metrics.volume, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}</dd>
                  <dt>Centroid</dt>
                  <dd>
                    {metrics.centroid.map((v) => metersToUnit(v, ws.unit, ws.calibrationFactor).toFixed(1)).join(', ')}
                  </dd>
                  <dt>Triangles</dt><dd>{metrics.triangleCount}</dd>
                </dl>
              </>
            )}

            <div className="divider" />
            <div className="section-head">
              <h3>Measurements ({ws.measurements.length})</h3>
              {ws.measurements.length > 0 && (
                <button type="button" className="btn-xs" onClick={clearMeasurements}>Clear all</button>
              )}
            </div>
            {ws.measurements.length === 0 ? (
              <div className="empty-state">
                Use the Ruler (M) or Angle (A) tool, then click or pinch points in the viewport.
              </div>
            ) : (
              <ul className="tree-list">
                {ws.measurements.map((m) => (
                  <li key={m.id} className="tree-row">
                    <span className="tree-row__select">
                      <span className="tree-row__name">{m.label}</span>
                      <span className="mono accent-val">
                        {m.kind === 'distance'
                          ? formatLength(m.value, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)
                          : formatAngle(m.value)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="icon-xs"
                      onClick={() => deleteMeasurement(m.id)}
                      aria-label={`Remove ${m.label}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'gestures' && (
          <div className="insp-section">
            <h3>Live hand telemetry</h3>
            <div className="hand-cards">
              <div className="hand-card">
                <span className="hand-card__title">Left hand</span>
                <span className="hand-card__gesture">{gestureReadout.leftGesture}</span>
                <div className="dwell-track">
                  <div className="dwell-fill" style={{ width: `${Math.round(gestureReadout.leftDwell * 100)}%` }} />
                </div>
                <span className="mono small-dim">
                  Pinch: {gestureReadout.leftPinchRatio !== null ? gestureReadout.leftPinchRatio.toFixed(2) : '—'}
                </span>
              </div>
              <div className="hand-card">
                <span className="hand-card__title">Right hand</span>
                <span className="hand-card__gesture">{gestureReadout.rightGesture}</span>
                <div className="dwell-track">
                  <div className="dwell-fill" style={{ width: `${Math.round(gestureReadout.rightDwell * 100)}%` }} />
                </div>
                <span className="mono small-dim">
                  Pinch: {gestureReadout.rightPinchRatio !== null ? gestureReadout.rightPinchRatio.toFixed(2) : '—'}
                </span>
              </div>
            </div>

            <div className="divider" />

            <h3>Camera settings</h3>
            <div className="field-row">
              <label htmlFor="cam-device" className="field-label">Device</label>
              <select
                id="cam-device"
                className="select-full"
                value={activeDeviceId}
                onChange={(e) => onChangeDevice(e.target.value)}
              >
                <option value="">Default camera</option>
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                ))}
              </select>
            </div>
            <div className="field-row">
              <label htmlFor="cam-res" className="field-label">Resolution</label>
              <select
                id="cam-res"
                className="select-full"
                value={resolutionIdx}
                onChange={(e) => onChangeResolution(Number(e.target.value))}
              >
                {CAMERA_RESOLUTIONS.map((r, i) => (
                  <option key={r.label} value={i}>{r.label}</option>
                ))}
              </select>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={mirror} onChange={onToggleMirror} />
              <span>Mirror webcam feed</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={calibration.gesturesEnabled}
                onChange={(e) => updateCalibration({ gesturesEnabled: e.target.checked })}
              />
              <span>Enable gesture actions</span>
            </label>

            <div className="divider" />

            <div className="section-head">
              <h3>Calibration</h3>
              <button type="button" className="btn-xs" onClick={resetCalibration}>Reset</button>
            </div>

            <div className="field-row">
              <span className="field-label">Dominant hand</span>
              <div className="segmented segmented--full">
                {(['Left', 'Right'] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    className={`seg-btn ${calibration.dominantHand === h ? 'is-active' : ''}`}
                    onClick={() => updateCalibration({ dominantHand: h })}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            <label className="slider-row">
              <span>Pinch threshold</span>
              <span className="mono">{calibration.pinchEnterRatio.toFixed(2)}</span>
            </label>
            <input
              type="range"
              min="0.22"
              max="0.7"
              step="0.02"
              value={calibration.pinchEnterRatio}
              onChange={(e) => {
                const v = Number(e.target.value);
                updateCalibration({ pinchEnterRatio: v, pinchExitRatio: Math.min(0.85, v + 0.14) });
              }}
            />

            <label className="slider-row">
              <span>Smoothing cutoff</span>
              <span className="mono">{calibration.smoothingMinCutoff.toFixed(1)} Hz</span>
            </label>
            <input
              type="range"
              min="0.4"
              max="4.0"
              step="0.1"
              value={calibration.smoothingMinCutoff}
              onChange={(e) => updateCalibration({ smoothingMinCutoff: Number(e.target.value) })}
            />

            <label className="slider-row">
              <span>Dwell time</span>
              <span className="mono">{calibration.dwellMs} ms</span>
            </label>
            <input
              type="range"
              min="60"
              max="400"
              step="20"
              value={calibration.dwellMs}
              onChange={(e) => updateCalibration({ dwellMs: Number(e.target.value) })}
            />

            <label className="slider-row">
              <span>Cursor sensitivity</span>
              <span className="mono">{calibration.cursorSensitivity.toFixed(1)}×</span>
            </label>
            <input
              type="range"
              min="0.8"
              max="2.2"
              step="0.1"
              value={calibration.cursorSensitivity}
              onChange={(e) => updateCalibration({ cursorSensitivity: Number(e.target.value) })}
            />

            <div className="hint-text">
              Supported: {Object.values(GESTURE_LABELS).slice(1, 7).join(', ')}, swipe, two-hand scale &amp; transform.
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
