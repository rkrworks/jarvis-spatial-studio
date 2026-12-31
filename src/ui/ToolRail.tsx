import { useState } from 'react';
import {
  Box,
  Circle,
  Compass,
  Cylinder,
  Crosshair,
  Hexagon,
  Layers,
  Maximize2,
  MousePointer2,
  Move,
  PenTool,
  RotateCw,
  Ruler,
  Shapes,
  Square,
  Triangle,
  Torus,
  Cone,
  Wand2,
} from 'lucide-react';
import type { ToolId } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';

const PRIMARY_TOOLS: ReadonlyArray<{ id: ToolId; label: string; keyHint: string; icon: typeof MousePointer2 }> = [
  { id: 'select', label: 'Select', keyHint: 'Q', icon: MousePointer2 },
  { id: 'translate', label: 'Move', keyHint: 'G', icon: Move },
  { id: 'rotate', label: 'Rotate', keyHint: 'R', icon: RotateCw },
  { id: 'scale', label: 'Scale', keyHint: 'S', icon: Maximize2 },
];

const PRIMITIVE_TOOLS: ReadonlyArray<{ id: ToolId; label: string; icon: typeof Box }> = [
  { id: 'box', label: 'Box / Prism', icon: Box },
  { id: 'sphere', label: 'Sphere', icon: Circle },
  { id: 'cylinder', label: 'Cylinder', icon: Cylinder },
  { id: 'cone', label: 'Cone', icon: Cone },
  { id: 'pyramid', label: 'Pyramid', icon: Triangle },
  { id: 'torus', label: 'Torus', icon: Torus },
  { id: 'plane', label: 'Plane', icon: Square },
  { id: 'polygon', label: 'Polygon', icon: Hexagon },
  { id: 'extrude', label: 'Extrusion', icon: Layers },
];

export function ToolRail() {
  const activeTool = useSceneStore((s) => s.activeTool);
  const setActiveTool = useSceneStore((s) => s.setActiveTool);
  const requestFocusSelected = useSceneStore((s) => s.requestFocusSelected);
  const addObject = useSceneStore((s) => s.addObject);
  const pushToast = useSceneStore((s) => s.pushToast);

  const [shapesOpen, setShapesOpen] = useState(false);

  const isPrimitiveTool = PRIMITIVE_TOOLS.some((p) => p.id === activeTool);

  return (
    <aside className="toolrail" aria-label="Modeling tools">
      <div className="toolrail__group">
        {PRIMARY_TOOLS.map((t) => {
          const Icon = t.icon;
          const active = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`rail-btn ${active ? 'is-active' : ''}`}
              onClick={() => {
                setShapesOpen(false);
                setActiveTool(t.id);
              }}
              title={`${t.label} (${t.keyHint})`}
              aria-label={t.label}
              aria-pressed={active}
            >
              <Icon size={16} />
            </button>
          );
        })}
      </div>

      <span className="toolrail__sep" aria-hidden="true" />

      <div className="toolrail__group">
        <button
          type="button"
          className={`rail-btn ${activeTool === 'box' ? 'is-active' : ''}`}
          onClick={() => {
            setShapesOpen(false);
            setActiveTool('box');
          }}
          title="Create box by gesture/drag (B)"
          aria-label="Create box"
          aria-pressed={activeTool === 'box'}
        >
          <Box size={16} />
        </button>

        <div className="popover-anchor">
          <button
            type="button"
            className={`rail-btn ${shapesOpen || (isPrimitiveTool && activeTool !== 'box') ? 'is-active' : ''}`}
            onClick={() => setShapesOpen((v) => !v)}
            title="All 3D primitives"
            aria-label="3D primitives library"
            aria-expanded={shapesOpen}
          >
            <Shapes size={16} />
          </button>

          {shapesOpen && (
            <div className="primitives-popover" role="menu" aria-label="Create primitive">
              <div className="popover-title">Create geometry</div>
              <div className="primitives-grid">
                {PRIMITIVE_TOOLS.map((p) => {
                  const Icon = p.icon;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="prim-btn"
                      onClick={() => {
                        if (p.id === 'box') {
                          setActiveTool('box');
                        } else {
                          const kind = p.id === 'extrude' ? 'extrusion' : (p.id as 'sphere');
                          const created = addObject(kind);
                          pushToast(`Created ${created.name}.`, 'ok');
                          setActiveTool('translate');
                        }
                        setShapesOpen(false);
                      }}
                    >
                      <Icon size={16} />
                      <span>{p.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="popover-hint">
                Or pick a tool to place on grid/surface by click or pinch.
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`rail-btn ${activeTool === 'draw' ? 'is-active' : ''}`}
          onClick={() => {
            setShapesOpen(false);
            setActiveTool('draw');
          }}
          title="Spatial 3D drawing (D)"
          aria-label="Spatial drawing"
          aria-pressed={activeTool === 'draw'}
        >
          <PenTool size={16} />
        </button>

        <button
          type="button"
          className={`rail-btn ${activeTool === 'edit_mesh' ? 'is-active' : ''}`}
          onClick={() => {
            setShapesOpen(false);
            setActiveTool('edit_mesh');
          }}
          title="Edit vertices / edges / faces (E)"
          aria-label="Edit mesh elements"
          aria-pressed={activeTool === 'edit_mesh'}
        >
          <Wand2 size={16} />
        </button>
      </div>

      <span className="toolrail__sep" aria-hidden="true" />

      <div className="toolrail__group">
        <button
          type="button"
          className={`rail-btn ${activeTool === 'measure_distance' ? 'is-active' : ''}`}
          onClick={() => {
            setShapesOpen(false);
            setActiveTool('measure_distance');
          }}
          title="Measure distance (M)"
          aria-label="Measure distance"
          aria-pressed={activeTool === 'measure_distance'}
        >
          <Ruler size={16} />
        </button>

        <button
          type="button"
          className={`rail-btn ${activeTool === 'measure_angle' ? 'is-active' : ''}`}
          onClick={() => {
            setShapesOpen(false);
            setActiveTool('measure_angle');
          }}
          title="Measure angle (A)"
          aria-label="Measure angle"
          aria-pressed={activeTool === 'measure_angle'}
        >
          <Compass size={16} />
        </button>
      </div>

      <div className="toolrail__spacer" />

      <div className="toolrail__group">
        <button
          type="button"
          className="rail-btn"
          onClick={requestFocusSelected}
          title="Focus selection (F)"
          aria-label="Focus selected object"
        >
          <Crosshair size={16} />
        </button>
      </div>
    </aside>
  );
}
