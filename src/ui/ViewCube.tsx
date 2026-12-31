import { Maximize2 } from 'lucide-react';
import { useCadStore } from '../scene/cadStore';
import { useSceneStore } from '../scene/sceneStore';

/**
 * Interactive ViewCube & Standard CAD Views (Feature 6).
 * Also mapped to number keys 1 (Top), 2 (Front), 3 (Right), 4 (Iso), and F (Fit).
 */
export function ViewCube() {
  const requestView = useCadStore((s) => s.requestView);
  const requestFocusSelected = useSceneStore((s) => s.requestFocusSelected);
  const proj = useSceneStore((s) => s.cameraProjection);
  const setCameraProjection = useSceneStore((s) => s.setCameraProjection);

  return (
    <div className="viewcube-wrap" aria-label="ViewCube navigation">
      <div className="viewcube-grid">
        <button type="button" className="vc-btn vc-btn--empty" tabIndex={-1} aria-hidden="true" />
        <button type="button" className="vc-btn" onClick={() => requestView('top')} title="Top view (1)">TOP</button>
        <button type="button" className="vc-btn" onClick={() => requestView('iso')} title="Isometric view (4)">ISO</button>

        <button type="button" className="vc-btn" onClick={() => requestView('left')} title="Left view">L</button>
        <button type="button" className="vc-btn" onClick={() => requestView('front')} title="Front view (2)">FRT</button>
        <button type="button" className="vc-btn" onClick={() => requestView('right')} title="Right view (3)">R</button>

        <button type="button" className="vc-btn" onClick={() => requestView('back')} title="Back view">BCK</button>
        <button type="button" className="vc-btn" onClick={() => requestView('bottom')} title="Bottom view">BTM</button>
        <button type="button" className="vc-btn vc-btn--empty" tabIndex={-1} aria-hidden="true" />
      </div>

      <div className="vc-actions">
        <button type="button" className="cad-btn cad-btn--sm" onClick={requestFocusSelected} title="Zoom to fit (F)">
          <Maximize2 size={11} /> Fit
        </button>
        <button
          type="button"
          className="cad-btn cad-btn--sm"
          onClick={() => setCameraProjection(proj === 'perspective' ? 'orthographic' : 'perspective')}
          title="Toggle Perspective / Orthographic"
        >
          {proj === 'perspective' ? 'Persp' : 'Ortho'}
        </button>
      </div>
    </div>
  );
}
