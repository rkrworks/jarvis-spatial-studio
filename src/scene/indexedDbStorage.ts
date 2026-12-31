import type { SceneWorkspace } from '../types/spatial';

const DB_NAME = 'jarvis_spatial_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'workspaces';
const KEY_DATA = 'payload_v2';

export interface StoragePayload {
  workspaces: SceneWorkspace[];
  activeWorkspaceId: string;
  updatedAt: number;
}

export interface SaveResult {
  ok: boolean;
  backend: 'indexeddb' | 'localstorage';
  error?: string;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveWorkspacesToIDB(payload: StoragePayload): Promise<SaveResult> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload, KEY_DATA);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    db.close();
    return { ok: true, backend: 'indexeddb' };
  } catch (idbErr) {
    // Fallback to localStorage only if quota permits, surfacing any error honestly (B25)
    try {
      localStorage.setItem('jarvis_spatial_workspaces_v1', JSON.stringify(payload.workspaces));
      localStorage.setItem('jarvis_spatial_active_ws_v1', payload.activeWorkspaceId);
      return { ok: true, backend: 'localstorage' };
    } catch (lsErr) {
      const msg =
        lsErr instanceof Error
          ? lsErr.message
          : idbErr instanceof Error
            ? idbErr.message
            : 'Storage quota exceeded';
      return { ok: false, backend: 'localstorage', error: msg };
    }
  }
}

export async function loadWorkspacesFromIDB(): Promise<StoragePayload | null> {
  try {
    const db = await openDB();
    const res = await new Promise<StoragePayload | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(KEY_DATA);
      req.onsuccess = () => resolve((req.result as StoragePayload | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}
