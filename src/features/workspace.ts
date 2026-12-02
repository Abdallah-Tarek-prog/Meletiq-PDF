// Only file links and reading positions are stored here. Unsaved edits use the recovery journal.
import type { TabViewState } from '../view/viewer';

export interface Workspace {
  tabs: { handle: FileSystemFileHandle; view?: TabViewState; pane: number }[];
  selected: [number, number];
  activePane: number;
  split: boolean;
}

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('pdfy-workspace', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('state');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function readWorkspace(): Promise<Workspace | null> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const r = db.transaction('state').objectStore('state').get('last');
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => reject(r.error);
    });
  } finally { db.close(); }
}

export async function writeWorkspace(state: Workspace): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('state', 'readwrite', { durability: 'strict' });
      t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
      t.objectStore('state').put(state, 'last');
    });
  } finally { db.close(); }
}
