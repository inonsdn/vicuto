/**
 * Keeps imported media files inside the browser (Origin Private File System, or IndexedDB
 * where OPFS writing isn't available) so they survive a reload. Nothing leaves the computer.
 */
const DIR = 'cutline-media';
const DB = 'cutline-media';

async function opfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(DIR, { create: true });
    // writing needs createWritable (missing in some older Safari versions)
    const probe = await dir.getFileHandle('.probe', { create: true });
    if (typeof (probe as FileSystemFileHandle & { createWritable?: unknown }).createWritable !== 'function') return null;
    return dir;
  } catch {
    return null;
  }
}

let dirPromise: Promise<FileSystemDirectoryHandle | null> | null = null;
const dir = () => (dirPromise ??= opfsDir());

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const req = fn(tx.objectStore('files'));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error ?? req.error);
    };
  });
}

let persistAsked = false;

export const fileStore = {
  /** Saves a file under the media id. Throws when the browser has no room. */
  async save(id: string, file: File): Promise<void> {
    if (!persistAsked) {
      persistAsked = true;
      navigator.storage?.persist?.().catch(() => {});
    }
    const d = await dir();
    if (d) {
      const h = await d.getFileHandle(id, { create: true });
      const w = await h.createWritable();
      try {
        await w.write(file);
        await w.close();
      } catch (e) {
        await w.abort().catch(() => {});
        await d.removeEntry(id).catch(() => {});
        throw e;
      }
      return;
    }
    await idbDo('readwrite', (s) => s.put(file, id));
  },

  /** Returns the stored file (named `name`), or null. */
  async load(id: string, name: string, type: string): Promise<File | null> {
    try {
      const d = await dir();
      if (d) {
        const h = await d.getFileHandle(id);
        const f = await h.getFile();
        return new File([f], name, { type: type || f.type });
      }
      const b = (await idbDo('readonly', (s) => s.get(id))) as Blob | undefined;
      return b ? new File([b], name, { type: type || b.type }) : null;
    } catch {
      return null;
    }
  },

  async remove(id: string): Promise<void> {
    try {
      const d = await dir();
      if (d) await d.removeEntry(id);
      else await idbDo('readwrite', (s) => s.delete(id));
    } catch {
      /* already gone */
    }
  },

  /** Deletes stored files that no media item uses any more. */
  async prune(keep: Set<string>): Promise<void> {
    try {
      const d = await dir();
      if (d) {
        for await (const name of (d as unknown as { keys(): AsyncIterable<string> }).keys()) {
          if (name !== '.probe' && !keep.has(name)) await d.removeEntry(name).catch(() => {});
        }
      } else {
        const keys = (await idbDo('readonly', (s) => s.getAllKeys())) as string[];
        for (const k of keys) if (!keep.has(k)) await idbDo('readwrite', (s) => s.delete(k));
      }
    } catch {
      /* best effort */
    }
  },
};
