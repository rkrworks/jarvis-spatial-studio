import { useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronDown,
  Download,
  FilePlus2,
  HelpCircle,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Search,
  Settings,
  Sun,
  Undo2,
  Upload,
} from 'lucide-react';
import type { CameraStatus } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';
import { useCadStore, type RibbonTab } from '../scene/cadStore';
import { useCameraModeStore } from '../cameraMode/cameraModeStore';
import { exportSceneToGLB, exportSceneToOBJ, exportWorkspaceJSON } from '../geometry/exporters';
import { exportWorkspaceSTL, parseSTL } from '../geometry/stlIO';
import { geometryKernel, scaledSolidToMeshData } from '../kernel/geometryKernel';
import { validateWorkspacePayload } from '../scene/migrations';

interface CadTopBarProps {
  cameraStatus: CameraStatus;
  onToggleCamera: () => void;
}

export function CadTopBar({ cameraStatus, onToggleCamera }: CadTopBarProps) {
  const [fileOpen, setFileOpen] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const stlInputRef = useRef<HTMLInputElement | null>(null);
  const stepInputRef = useRef<HTMLInputElement | null>(null);

  const workspaces = useSceneStore((s) => s.workspaces);
  const activeId = useSceneStore((s) => s.activeWorkspaceId);
  const canUndo = useSceneStore((s) => s.canUndo);
  const canRedo = useSceneStore((s) => s.canRedo);
  const saveStatus = useSceneStore((s) => s.saveStatus);
  const undo = useSceneStore((s) => s.undo);
  const redo = useSceneStore((s) => s.redo);
  const saveToStorage = useSceneStore((s) => s.saveToStorage);
  const createWorkspace = useSceneStore((s) => s.createWorkspace);
  const importWorkspace = useSceneStore((s) => s.importWorkspace);
  const addObject = useSceneStore((s) => s.addObject);
  const setVoiceOpen = useSceneStore((s) => s.setVoiceOpen);
  const setSettingsOpen = useSceneStore((s) => s.setSettingsOpen);
  const setHelpOpen = useSceneStore((s) => s.setHelpOpen);
  const pushToast = useSceneStore((s) => s.pushToast);

  const theme = useCadStore((s) => s.theme);
  const ribbonTab = useCadStore((s) => s.ribbonTab);
  const leftOpen = useCadStore((s) => s.leftOpen);
  const rightOpen = useCadStore((s) => s.rightOpen);
  const timeline = useCadStore((s) => s.timeline);
  const setTheme = useCadStore((s) => s.setTheme);
  const setRibbonTab = useCadStore((s) => s.setRibbonTab);
  const setPanelOpen = useCadStore((s) => s.setPanelOpen);
  const rebuildTimeline = useCadStore((s) => s.rebuildTimeline);

  const activeWs = workspaces.find((w) => w.id === activeId) ?? workspaces[0];
  const camLive = cameraStatus === 'ready';
  const camBusy = cameraStatus === 'requesting';

  const handleSave = async () => {
    setFileOpen(false);
    const ok = await saveToStorage();
    if (ok) pushToast(`Saved "${activeWs.name}".`, 'ok');
  };

  const handleExportSTEP = async () => {
    setFileOpen(false);
    try {
      const bytes = await geometryKernel.exportSTEP(timeline);
      const blob = new Blob([bytes], { type: 'application/step' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeWs.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'model'}.step`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      pushToast('Exported STEP (.step).', 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'STEP export failed.', 'err');
    }
  };

  const handleImportJSON = async (file: File) => {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const res = validateWorkspacePayload(parsed);
      if (!res.ok) throw new Error(res.error);
      importWorkspace(res.workspace);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'JSON import failed.', 'err');
    }
  };

  const handleImportSTL = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const mesh = parseSTL(buf, 0.01);
      const obj = addObject('custom_mesh', {
        name: file.name.replace(/\.stl$/i, ''),
        color: '#B8C2CC',
        opacity: 1,
        position: mesh.position,
        params: { positions: mesh.positions, indices: mesh.indices },
      });
      pushToast(`Imported STL "${obj.name}".`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'STL import failed.', 'err');
    }
  };

  const handleImportSTEP = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const solid = await geometryKernel.importSTEP(buf);
      const mesh = scaledSolidToMeshData(solid, 0.01);
      const obj = addObject('custom_mesh', {
        name: file.name.replace(/\.(step|stp)$/i, ''),
        color: '#B8C2CC',
        opacity: 1,
        position: [0, 0.3, 0],
        params: { positions: mesh.positions, indices: mesh.indices },
      });
      pushToast(`Imported STEP "${obj.name}" (${solid.faceCount} faces).`, 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'STEP import failed.', 'err');
    }
  };

  return (
    <header className="cad-topbar" role="banner">
      <div className="cad-topbar__left">
        <button
          type="button"
          className={`cad-btn cad-btn--icon cad-btn--ghost ${leftOpen ? 'cad-btn--active' : ''}`}
          onClick={() => setPanelOpen('left', !leftOpen)}
          title="Toggle Model Tree"
          aria-label="Toggle model tree"
          aria-pressed={leftOpen}
        >
          <PanelLeft size={15} />
        </button>

        <div className="cad-dropdown-wrap">
          <button
            type="button"
            className="cad-btn"
            onClick={() => setFileOpen((v) => !v)}
            aria-expanded={fileOpen}
            aria-haspopup="menu"
          >
            <span>File</span>
            <ChevronDown size={12} />
          </button>

          {fileOpen && (
            <div className="cad-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFileOpen(false);
                  createWorkspace(`Design ${workspaces.length + 1}`);
                }}
              >
                <FilePlus2 size={13} /> New workspace
              </button>
              <button type="button" role="menuitem" onClick={() => void handleSave()}>
                <Save size={13} /> Save ({saveStatus === 'error' ? 'Error' : saveStatus === 'dirty' ? 'Unsaved' : 'Saved'})
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFileOpen(false);
                  void rebuildTimeline();
                }}
              >
                Rebuild parametric body (OpenCascade)
              </button>
              <div className="cad-menu__sep" />
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); exportWorkspaceSTL(activeWs); pushToast('Exported STL (.stl).', 'ok'); }}>
                <Download size={13} /> Export STL (.stl)
              </button>
              <button type="button" role="menuitem" onClick={() => void handleExportSTEP()}>
                <Download size={13} /> Export STEP (.step)
              </button>
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); exportSceneToOBJ(activeWs); pushToast('Exported OBJ (.obj).', 'ok'); }}>
                <Download size={13} /> Export OBJ (.obj)
              </button>
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); void exportSceneToGLB(activeWs).then(() => pushToast('Exported GLB (.glb).', 'ok')); }}>
                <Download size={13} /> Export GLB (.glb)
              </button>
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); exportWorkspaceJSON(activeWs); pushToast('Exported JSON.', 'ok'); }}>
                <Download size={13} /> Export JSON (.jarvis.json)
              </button>
              <div className="cad-menu__sep" />
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); stlInputRef.current?.click(); }}>
                <Upload size={13} /> Import STL…
              </button>
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); stepInputRef.current?.click(); }}>
                <Upload size={13} /> Import STEP…
              </button>
              <button type="button" role="menuitem" onClick={() => { setFileOpen(false); jsonInputRef.current?.click(); }}>
                <Upload size={13} /> Import JSON…
              </button>
            </div>
          )}
        </div>

        <input ref={jsonInputRef} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportJSON(f); e.target.value = ''; }} />
        <input ref={stlInputRef} type="file" accept=".stl" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportSTL(f); e.target.value = ''; }} />
        <input ref={stepInputRef} type="file" accept=".step,.stp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportSTEP(f); e.target.value = ''; }} />

        <span className="cad-divider-v" aria-hidden="true" />
        <span className="cad-brand">JARVIS CAD</span>
      </div>

      <nav className="cad-topbar__center" aria-label="Workspace tasks">
        <div className="ribbon-tabs" role="tablist">
          {(['sketch', 'solid', 'inspect'] as RibbonTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={ribbonTab === tab}
              className={`ribbon-tab ${ribbonTab === tab ? 'is-active' : ''}`}
              onClick={() => setRibbonTab(tab)}
            >
              {tab[0].toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>
      </nav>

      <div className="cad-topbar__right">
        <button type="button" className="cad-btn cad-btn--icon" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Undo2 size={14} />
        </button>
        <button type="button" className="cad-btn cad-btn--icon" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
          <Redo2 size={14} />
        </button>

        <button
          type="button"
          className="cad-btn"
          onClick={() => setVoiceOpen(true)}
          title="Command search & voice (V)"
          aria-label="Command search and voice"
        >
          <Search size={13} />
          <span>Search</span>
        </button>

        <button
          type="button"
          className="cad-btn cad-btn--active"
          onClick={() => useCameraModeStore.getState().setAppMode('live_camera')}
          title="Enter full-screen Live Camera spatial design mode"
          aria-label="Enter Live Camera Mode"
        >
          <Camera size={13} />
          <span>Live Camera</span>
        </button>

        <button
          type="button"
          className="cad-btn"
          onClick={() => useCadStore.getState().setGestureLabOpen(true)}
          title="Open Gesture Lab (pinch debug, calibration, 32 gestures, tutorial)"
          aria-label="Open gesture lab"
        >
          <span>Gestures</span>
        </button>

        <button
          type="button"
          className={`cad-btn ${camLive ? 'cad-btn--active' : ''}`}
          onClick={onToggleCamera}
          disabled={camBusy}
          aria-pressed={camLive}
        >
          {camLive ? <CameraOff size={13} /> : <Camera size={13} />}
          <span>{camBusy ? 'Starting…' : camLive ? 'Stop Cam' : 'Camera'}</span>
        </button>

        <button
          type="button"
          className="cad-btn cad-btn--icon"
          onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
          aria-label="Toggle theme"
        >
          {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
        </button>

        <button type="button" className="cad-btn cad-btn--icon" onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
          <Settings size={14} />
        </button>
        <button type="button" className="cad-btn cad-btn--icon" onClick={() => setHelpOpen(true)} title="Shortcuts & gesture guide" aria-label="Help">
          <HelpCircle size={14} />
        </button>
        <button
          type="button"
          className={`cad-btn cad-btn--icon cad-btn--ghost ${rightOpen ? 'cad-btn--active' : ''}`}
          onClick={() => setPanelOpen('right', !rightOpen)}
          title="Toggle Properties panel"
          aria-label="Toggle properties"
          aria-pressed={rightOpen}
        >
          <PanelRight size={15} />
        </button>
      </div>
    </header>
  );
}
