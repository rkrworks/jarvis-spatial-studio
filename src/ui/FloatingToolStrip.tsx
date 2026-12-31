import {
  Box,
  Circle,
  Compass,
  Cylinder,
  Minus,
  MousePointer2,
  Move,
  PenTool,
  RotateCw,
  Ruler,
  Scissors,
  Square,
  Maximize2,
  Layers,
} from 'lucide-react';
import { nextFeatureId, useCadStore } from '../scene/cadStore';
import { useSceneStore } from '../scene/sceneStore';
import type { SketchToolKind } from '../sketch/sketchEngine';

/**
 * Contextual Floating Tool Strip (Phase 2).
 * Groups tools cleanly by active ribbon task (`Sketch`, `Solid`, `Inspect`),
 * each showing icon, name, and keyboard shortcut.
 */
export function FloatingToolStrip() {
  const ribbonTab = useCadStore((s) => s.ribbonTab);
  const sketchTool = useCadStore((s) => s.sketchTool);
  const setSketchTool = useCadStore((s) => s.setSketchTool);
  const addFeature = useCadStore((s) => s.addFeature);
  const sectionView = useCadStore((s) => s.sectionView);
  const setSectionView = useCadStore((s) => s.setSectionView);
  const extrudeSketchToTimeline = useCadStore((s) => s.extrudeSketchToTimeline);

  const activeTool = useSceneStore((s) => s.activeTool);
  const setActiveTool = useSceneStore((s) => s.setActiveTool);

  if (ribbonTab === 'sketch') {
    const tools: Array<{ id: SketchToolKind; label: string; kbd: string; icon: typeof Minus }> = [
      { id: 'line', label: 'Line', kbd: 'L', icon: Minus },
      { id: 'rect', label: 'Rect', kbd: 'R', icon: Square },
      { id: 'circle', label: 'Circle', kbd: 'C', icon: Circle },
      { id: 'arc', label: 'Arc', kbd: 'A', icon: PenTool },
      { id: 'trim', label: 'Trim', kbd: 'T', icon: Scissors },
    ];
    return (
      <div className="floating-tools" role="toolbar" aria-label="Sketch tools">
        {tools.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              className={`tool-chip ${sketchTool === t.id ? 'is-active' : ''}`}
              onClick={() => setSketchTool(t.id)}
            >
              <Icon size={14} />
              <span>{t.label}</span>
              <span className="tool-kbd">{t.kbd}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="cad-btn cad-btn--primary"
          onClick={() => void extrudeSketchToTimeline(25, 'new')}
        >
          Finish &amp; Extrude
        </button>
      </div>
    );
  }

  if (ribbonTab === 'inspect') {
    return (
      <div className="floating-tools" role="toolbar" aria-label="Inspect tools">
        <button type="button" className={`tool-chip ${activeTool === 'measure_distance' ? 'is-active' : ''}`} onClick={() => setActiveTool('measure_distance')}>
          <Ruler size={14} /><span>Distance</span><span className="tool-kbd">M</span>
        </button>
        <button type="button" className={`tool-chip ${activeTool === 'measure_angle' ? 'is-active' : ''}`} onClick={() => setActiveTool('measure_angle')}>
          <Compass size={14} /><span>Angle</span><span className="tool-kbd">A</span>
        </button>
        <button type="button" className={`tool-chip ${sectionView.enabled ? 'is-active' : ''}`} onClick={() => setSectionView({ enabled: !sectionView.enabled })}>
          <Layers size={14} /><span>Section</span><span className="tool-kbd">X</span>
        </button>
      </div>
    );
  }

  // Solid ribbon tools
  return (
    <div className="floating-tools" role="toolbar" aria-label="Solid tools">
      <button type="button" className={`tool-chip ${activeTool === 'select' ? 'is-active' : ''}`} onClick={() => setActiveTool('select')}>
        <MousePointer2 size={14} /><span>Select</span><span className="tool-kbd">Q</span>
      </button>
      <button type="button" className={`tool-chip ${activeTool === 'translate' ? 'is-active' : ''}`} onClick={() => setActiveTool('translate')}>
        <Move size={14} /><span>Move</span><span className="tool-kbd">G</span>
      </button>
      <button type="button" className={`tool-chip ${activeTool === 'rotate' ? 'is-active' : ''}`} onClick={() => setActiveTool('rotate')}>
        <RotateCw size={14} /><span>Rotate</span><span className="tool-kbd">R</span>
      </button>
      <button type="button" className={`tool-chip ${activeTool === 'scale' ? 'is-active' : ''}`} onClick={() => setActiveTool('scale')}>
        <Maximize2 size={14} /><span>Scale</span><span className="tool-kbd">S</span>
      </button>
      <span className="cad-divider-v" aria-hidden="true" />
      <button type="button" className="tool-chip" onClick={() => void addFeature({ id: nextFeatureId(), type: 'box', label: 'Box 60×40×25', width: 60, depth: 40, height: 25, operation: 'fuse' })}>
        <Box size={14} /><span>Box</span>
      </button>
      <button type="button" className="tool-chip" onClick={() => void addFeature({ id: nextFeatureId(), type: 'cylinder', label: 'Cut Ø24', radius: 12, height: 80, operation: 'cut' })}>
        <Cylinder size={14} /><span>Hole</span>
      </button>
      <button type="button" className={`tool-chip ${activeTool === 'draw' ? 'is-active' : ''}`} onClick={() => setActiveTool('draw')}>
        <PenTool size={14} /><span>3D Pen</span><span className="tool-kbd">D</span>
      </button>
    </div>
  );
}
