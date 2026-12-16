const DB_NAME = 'smart_property_media_v1';
const DB_VERSION = 1;
const STORE_NAME = 'media_blobs';

interface StoredMediaEntry {
  mediaId: string;
  mimeType: string;
  name: string;
  dataUrl: string;
  createdAt: string;
}

// In-memory fallback when IndexedDB is unavailable (e.g., restricted environments)
const memoryMediaMap = new Map<string, StoredMediaEntry>();

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'mediaId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveMediaToIndexedDb(entry: {
  mediaId: string;
  mimeType: string;
  name: string;
  dataUrl: string;
}): Promise<void> {
  const record: StoredMediaEntry = {
    ...entry,
    createdAt: new Date().toISOString(),
  };
  memoryMediaMap.set(entry.mediaId, record);

  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function getMediaFromIndexedDb(mediaId: string): Promise<string | null> {
  const cached = memoryMediaMap.get(mediaId);
  if (cached?.dataUrl) {
    return cached.dataUrl;
  }

  const db = await openMediaDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(mediaId);
      req.onsuccess = () => {
        const result = req.result as StoredMediaEntry | undefined;
        if (result?.dataUrl) {
          memoryMediaMap.set(mediaId, result);
          resolve(result.dataUrl);
        } else {
          resolve(null);
        }
        db.close();
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearMediaIndexedDb(): Promise<void> {
  memoryMediaMap.clear();
  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
