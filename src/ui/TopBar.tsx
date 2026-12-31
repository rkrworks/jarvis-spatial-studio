import { useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronDown,
  Download,
  HelpCircle,
  Mic,
  PanelRight,
  Plus,
  Redo2,
  Save,
  Settings,
  Undo2,
  Upload,
} from 'lucide-react';
import type { CameraStatus } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';
import { exportSceneToGLB, exportSceneToOBJ, exportWorkspaceJSON } from '../geometry/exporters';
import { validateWorkspacePayload } from '../scene/migrations';

interface TopBarProps {
  cameraStatus: CameraStatus;
  onToggleCamera: () => void;
}

export function TopBar({ cameraStatus, onToggleCamera }: TopBarProps) {
  const workspaces = useSceneStore((s) => s.workspaces);
  const activeId = useSceneStore((s) => s.activeWorkspaceId);
  const workspaceMode = useSceneStore((s) => s.workspaceMode);
  const cameraProjection = useSceneStore((s) => s.cameraProjection);
  const canUndo = useSceneStore((s) => s.canUndo);
  const canRedo = useSceneStore((s) => s.canRedo);
  const saveStatus = useSceneStore((s) => s.saveStatus);
  const inspectorOpen = useSceneStore((s) => s.inspectorOpen);
  const voiceOpen = useSceneStore((s) => s.voiceOpen);

  const switchWorkspace = useSceneStore((s) => s.switchWorkspace);
  const createWorkspace = useSceneStore((s) => s.createWorkspace);
  const setWorkspaceMode = useSceneStore((s) => s.setWorkspaceMode);
  const setCameraProjection = useSceneStore((s) => s.setCameraProjection);
  const undo = useSceneStore((s) => s.undo);
  const redo = useSceneStore((s) => s.redo);
  const saveToStorage = useSceneStore((s) => s.saveToStorage);
  const importWorkspace = useSceneStore((s) => s.importWorkspace);
  const setInspectorOpen = useSceneStore((s) => s.setInspectorOpen);
  const setSettingsOpen = useSceneStore((s) => s.setSettingsOpen);
  const setHelpOpen = useSceneStore((s) => s.setHelpOpen);
  const setVoiceOpen = useSceneStore((s) => s.setVoiceOpen);
  const pushToast = useSceneStore((s) => s.pushToast);

  const [exportOpen, setExportOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const activeWs = workspaces.find((w) => w.id === activeId) ?? workspaces[0];

  const handleSave = async () => {
    const ok = await saveToStorage();
    if (ok) pushToast(`Saved "${activeWs.name}" locally.`, 'ok');
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      // B24: Strict full-schema validation before importing.
      const res = validateWorkspacePayload(parsed);
      if (!res.ok) {
        throw new Error(res.error);
      }
      importWorkspace(res.workspace);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to import file.', 'err');
    }
  };

  const handleGLB = async () => {
    setExportOpen(false);
    try {
      await exportSceneToGLB(activeWs);
      pushToast('Exported GLB model.', 'ok');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'GLB export failed.', 'err');
    }
  };

  const handleOBJ = () => {
    setExportOpen(false);
    exportSceneToOBJ(activeWs);
    pushToast('Exported OBJ model.', 'ok');
  };

  const handleJSON = () => {
    setExportOpen(false);
    exportWorkspaceJSON(activeWs);
    pushToast('Exported workspace JSON.', 'ok');
  };

  const camLive = cameraStatus === 'ready';
  const camBusy = cameraStatus === 'requesting';

  return (
    <header className="topbar" role="banner">
      <div className="topbar__left">
        <div className="brand" aria-label="JARVIS Spatial Studio">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3.5L19.5 7.8V16.2L12 20.5L4.5 16.2V7.8L12 3.5Z" stroke="#22d3ee" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M12 12L19.5 7.8M12 12V20.5M12 12L4.5 7.8" stroke="#60a5fa" strokeWidth="1.25" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="1.6" fill="#edf2f7" />
          </svg>
          <span className="brand__name">JARVIS</span>
        </div>

        <span className="topbar__sep" aria-hidden="true" />

        <div className="ws-select-wrap">
          <label htmlFor="ws-switcher" className="sr-only">Active workspace</label>
          <select
            id="ws-switcher"
            className="select-compact"
            value={activeId}
            onChange={(e) => {
              if (e.target.value === '__new__') {
                createWorkspace(`Scene ${workspaces.length + 1}`);
              } else {
                switchWorkspace(e.target.value);
              }
            }}
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>{ws.name}</option>
            ))}
            <option value="__new__">+ New workspace…</option>
          </select>
          <button
            type="button"
            className="btn btn--icon btn--ghost"
            onClick={() => createWorkspace(`Scene ${workspaces.length + 1}`)}
            title="New workspace"
            aria-label="Create new workspace"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="topbar__center">
        <div className="segmented" role="group" aria-label="Workspace mode">
          <button
            type="button"
            className={`seg-btn ${workspaceMode === 'creative' ? 'is-active' : ''}`}
            onClick={() => setWorkspaceMode('creative')}
            aria-pressed={workspaceMode === 'creative'}
          >
            Creative
          </button>
          <button
            type="button"
            className={`seg-btn ${workspaceMode === 'engineering' ? 'is-active' : ''}`}
            onClick={() => setWorkspaceMode('engineering')}
            aria-pressed={workspaceMode === 'engineering'}
          >
            Engineering
          </button>
        </div>

        <div className="segmented topbar__hide-sm" role="group" aria-label="Camera projection">
          <button
            type="button"
            className={`seg-btn ${cameraProjection === 'perspective' ? 'is-active' : ''}`}
            onClick={() => setCameraProjection('perspective')}
            aria-pressed={cameraProjection === 'perspective'}
          >
            Persp
          </button>
          <button
            type="button"
            className={`seg-btn ${cameraProjection === 'orthographic' ? 'is-active' : ''}`}
            onClick={() => setCameraProjection('orthographic')}
            aria-pressed={cameraProjection === 'orthographic'}
          >
            Ortho
          </button>
        </div>
      </div>

      <div className="topbar__right">
        <div className="btn-pair topbar__hide-xs">
          <button
            type="button"
            className="btn btn--icon"
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="btn btn--icon"
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
        </div>

        <button
          type="button"
          className={`btn btn--compact ${voiceOpen ? 'btn--active' : ''}`}
          onClick={() => setVoiceOpen(!voiceOpen)}
          title="Voice & AI commands (V)"
          aria-pressed={voiceOpen}
          aria-label="Voice commands"
        >
          <Mic size={14} />
          <span className="topbar__label-md">Command</span>
        </button>

        <button
          type="button"
          className={`btn btn--compact ${camLive ? 'btn--active' : 'btn--primary'}`}
          onClick={onToggleCamera}
          disabled={camBusy}
          aria-pressed={camLive}
        >
          {camLive ? <CameraOff size={14} /> : <Camera size={14} />}
          <span>{camBusy ? 'Starting…' : camLive ? 'Stop Cam' : 'Enable Cam'}</span>
        </button>

        <button
          type="button"
          className={`btn btn--icon ${saveStatus === 'dirty' ? 'btn--warn-dot' : ''}`}
          onClick={handleSave}
          title={saveStatus === 'dirty' ? 'Save changes (Ctrl+S)' : 'Saved locally'}
          aria-label="Save workspace"
        >
          <Save size={14} />
        </button>

        <div className="dropdown-anchor">
          <button
            type="button"
            className="btn btn--compact topbar__hide-xs"
            onClick={() => setExportOpen((v) => !v)}
            aria-expanded={exportOpen}
            aria-haspopup="menu"
          >
            <Download size={14} />
            <span className="topbar__label-lg">Export</span>
            <ChevronDown size={12} />
          </button>
          {exportOpen && (
            <div className="dropdown-menu" role="menu">
              <button type="button" role="menuitem" onClick={handleGLB}>Export GLB (.glb)</button>
              <button type="button" role="menuitem" onClick={handleOBJ}>Export OBJ (.obj)</button>
              <button type="button" role="menuitem" onClick={handleJSON}>Export JSON (.jarvis.json)</button>
              <div className="dropdown-divider" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportOpen(false);
                  fileRef.current?.click();
                }}
              >
                <Upload size={13} /> Import JSON…
              </button>
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportFile(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          className="btn btn--icon"
          onClick={() => setSettingsOpen(true)}
          title="Settings & Architecture"
          aria-label="Settings"
        >
          <Settings size={14} />
        </button>

        <button
          type="button"
          className="btn btn--icon topbar__hide-xs"
          onClick={() => setHelpOpen(true)}
          title="Shortcuts & gesture guide"
          aria-label="Help and shortcuts"
        >
          <HelpCircle size={14} />
        </button>

        <button
          type="button"
          className={`btn btn--icon ${inspectorOpen ? 'btn--active' : ''}`}
          onClick={() => setInspectorOpen(!inspectorOpen)}
          title="Toggle inspector panel (I)"
          aria-pressed={inspectorOpen}
          aria-label="Toggle inspector"
        >
          <PanelRight size={14} />
        </button>
      </div>
    </header>
  );
}
