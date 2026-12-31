import { Eye, EyeOff } from 'lucide-react';
import { useCadStore } from '../scene/cadStore';
import { useSceneStore } from '../scene/sceneStore';
import { ALL_UNITS } from '../geometry/units';
import type { CameraStatus, TrackingStatus, UnitKind } from '../types/spatial';

interface TimelineBarProps {
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  handsCount: number;
}

/**
 * Bottom CAD Timeline + Snaps + Units + Camera Status Bar (Phase 2 + Feature 7).
 */
export function TimelineBar({ cameraStatus, trackingStatus, handsCount }: TimelineBarProps) {
  const timeline = useCadStore((s) => s.timeline);
  const selectedFeatureId = useCadStore((s) => s.selectedFeatureId);
  const selectFeature = useCadStore((s) => s.selectFeature);
  const toggleSuppressFeature = useCadStore((s) => s.toggleSuppressFeature);
  const snapFlags = useCadStore((s) => s.snapFlags);
  const toggleSnapFlag = useCadStore((s) => s.toggleSnapFlag);

  const ws = useSceneStore((s) => s.getActiveWorkspace());
  const setUnit = useSceneStore((s) => s.setUnit);
  const telemetry = useSceneStore((s) => s.telemetry);
  const saveStatus = useSceneStore((s) => s.saveStatus);

  const dotTone =
    trackingStatus === 'tracking'
      ? 'ok'
      : cameraStatus === 'denied' || cameraStatus === 'error' || cameraStatus === 'unavailable'
        ? 'err'
        : saveStatus === 'error'
          ? 'err'
          : trackingStatus === 'loading_model'
            ? 'warn'
            : 'idle';

  return (
    <footer className="cad-bottombar" role="contentinfo">
      <div className="timeline-strip" aria-label="Parametric feature timeline">
        {timeline.map((f, idx) => (
          <div key={f.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
            <button
              type="button"
              className={`tl-chip ${selectedFeatureId === f.id ? 'is-active' : ''} ${f.suppressed ? 'is-suppressed' : ''}`}
              onClick={() => selectFeature(f.id)}
              title={`Edit ${f.label}`}
            >
              <span className="mono">{idx + 1}.</span>
              <span>{f.label}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void toggleSuppressFeature(f.id)}
              title={f.suppressed ? `Unsuppress ${f.label}` : `Suppress ${f.label}`}
              aria-label={f.suppressed ? `Unsuppress ${f.label}` : `Suppress ${f.label}`}
            >
              {f.suppressed ? <EyeOff size={11} /> : <Eye size={11} />}
            </button>
          </div>
        ))}
      </div>

      <div className="bottom-meta">
        <div style={{ display: 'inline-flex', gap: 3 }} aria-label="Snap modes">
          {(['endpoint', 'midpoint', 'centre', 'intersection'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`cad-btn cad-btn--sm ${snapFlags[k] ? 'cad-btn--active' : ''}`}
              onClick={() => toggleSnapFlag(k)}
              title={`Toggle ${k} snap`}
            >
              {k.slice(0, 3)}
            </button>
          ))}
        </div>

        <select
          className="cad-select"
          style={{ width: 58, height: 24, fontSize: 11 }}
          value={ws.unit}
          onChange={(e) => setUnit(e.target.value as UnitKind)}
          aria-label="Workspace units"
        >
          {ALL_UNITS.map((u) => (
            <option key={u} value={u}>{u}</option>
          ))}
        </select>

        <span className="tabular">{telemetry.fps} FPS</span>

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span className={`status-dot dot-${dotTone}`} aria-hidden="true" />
          <span>
            {saveStatus === 'error'
              ? 'Save error'
              : trackingStatus === 'tracking'
                ? `${handsCount} hand${handsCount === 1 ? '' : 's'}`
                : cameraStatus === 'ready'
                  ? 'Cam on'
                  : 'Cam off'}
          </span>
        </span>
      </div>
    </footer>
  );
}
