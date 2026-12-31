import { useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  Group,
  Lock,
  Search,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import { useSceneStore } from '../scene/sceneStore';
import { useCadStore, type SelectionFilter } from '../scene/cadStore';

export function ModelTreePanel() {
  const [query, setQuery] = useState('');
  const width = useCadStore((s) => s.leftPanelW);
  const open = useCadStore((s) => s.leftOpen);
  const selectionFilter = useCadStore((s) => s.selectionFilter);
  const setSelectionFilter = useCadStore((s) => s.setSelectionFilter);

  const workspaces = useSceneStore((s) => s.workspaces);
  const activeWsId = useSceneStore((s) => s.activeWorkspaceId);
  const selectedIds = useSceneStore((s) => s.selectedIds);
  const selectIds = useSceneStore((s) => s.selectIds);
  const toggleSelectId = useSceneStore((s) => s.toggleSelectId);
  const updateObject = useSceneStore((s) => s.updateObject);
  const duplicateSelected = useSceneStore((s) => s.duplicateSelected);
  const deleteSelected = useSceneStore((s) => s.deleteSelected);
  const groupSelected = useSceneStore((s) => s.groupSelected);
  const ungroupSelected = useSceneStore((s) => s.ungroupSelected);
  const setActiveTool = useSceneStore((s) => s.setActiveTool);
  const setMeshEditMode = useSceneStore((s) => s.setMeshEditMode);

  if (!open) return null;

  const ws = workspaces.find((w) => w.id === activeWsId) ?? workspaces[0];
  const filtered = ws.objects.filter((o) =>
    o.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const handleFilter = (f: SelectionFilter) => {
    setSelectionFilter(f);
    if (f === 'body') {
      setActiveTool('select');
    } else {
      setMeshEditMode(f);
      setActiveTool('edit_mesh');
    }
  };

  return (
    <aside className="cad-panel cad-panel--left" style={{ width }} aria-label="Model tree">
      <div className="cad-panel__head">
        <span>Model tree ({ws.objects.length})</span>
      </div>

      <div className="cad-panel__scroll">
        {/* Selection Filter (Feature 5) */}
        <div className="seg-row" role="group" aria-label="Selection filter">
          {(['body', 'face', 'edge'] as SelectionFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`seg-item ${selectionFilter === f ? 'is-active' : ''}`}
              onClick={() => handleFilter(f)}
              aria-pressed={selectionFilter === f}
            >
              {f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative' }}>
          <Search
            size={12}
            style={{ position: 'absolute', left: 7, top: 7, color: 'var(--text-muted)', pointerEvents: 'none' }}
          />
          <input
            type="text"
            className="cad-input"
            style={{ paddingLeft: 24 }}
            placeholder="Filter bodies…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter model tree"
          />
        </div>

        {filtered.length === 0 ? (
          <div className="empty-box">
            {ws.objects.length === 0
              ? 'No bodies yet. Switch to Solid or Sketch to create geometry.'
              : 'No matching bodies.'}
          </div>
        ) : (
          <ul className="cad-tree">
            {filtered.map((o) => {
              const sel = selectedIds.includes(o.id);
              return (
                <li
                  key={o.id}
                  className={`cad-tree-row ${sel ? 'is-selected' : ''} ${o.parentId ? 'is-child' : ''}`}
                >
                  <button
                    type="button"
                    className="cad-tree-row__btn"
                    onClick={(e) => (e.shiftKey ? toggleSelectId(o.id) : selectIds([o.id]))}
                  >
                    <span className="cad-tree-row__name">{o.name}</span>
                    <span className="cad-tree-row__kind">{o.kind.replace('_', ' ')}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => updateObject(o.id, { visible: !o.visible }, true, { label: `${o.visible ? 'Hide' : 'Show'} ${o.name}` })}
                    aria-label={o.visible ? `Hide ${o.name}` : `Show ${o.name}`}
                  >
                    {o.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => updateObject(o.id, { locked: !o.locked }, true, { label: `${o.locked ? 'Unlock' : 'Lock'} ${o.name}` })}
                    aria-label={o.locked ? `Unlock ${o.name}` : `Lock ${o.name}`}
                  >
                    {o.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="action-grid">
          <button type="button" className="cad-btn cad-btn--sm" onClick={() => duplicateSelected()} disabled={selectedIds.length === 0}>
            <Copy size={12} /> Copy
          </button>
          <button type="button" className="cad-btn cad-btn--sm cad-btn--danger" onClick={() => deleteSelected()} disabled={selectedIds.length === 0}>
            <Trash2 size={12} /> Delete
          </button>
          <button type="button" className="cad-btn cad-btn--sm" onClick={groupSelected} disabled={selectedIds.length < 2}>
            <Group size={12} /> Group
          </button>
          <button type="button" className="cad-btn cad-btn--sm" onClick={ungroupSelected} disabled={selectedIds.length === 0}>
            <Ungroup size={12} /> Ungroup
          </button>
        </div>
      </div>
    </aside>
  );
}
