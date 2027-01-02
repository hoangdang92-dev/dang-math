/**
 * Lightweight IndexedDB key-value store for DangMath.
 * Removes the ~5MB localStorage ceiling (especially important for question banks & binary images)
 * while seamlessly migrating any legacy localStorage keys on first load.
 */

const DB_NAME = 'dangmath_db_v1';
const STORE_NAME = 'kv';
const DB_VERSION = 1;

export const STORAGE_KEYS = {
  bank: 'id6_app_bank_v1',
  staging: 'id6_app_staging_v1',
  matrix: 'id6_app_matrix_v2',
  project: 'id6_latex_project_v10',
  apiKey: 'gemini_id6_api_key',
  model: 'gemini_id6_model',
  theme: 'id6_app_theme',
  bankFolderHandle: 'dangmath_bank_folder_handle_v1',
  bankFolderName: 'dangmath_bank_folder_name_v1',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result === undefined ? null : (req.result as T));
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[storage] IndexedDB read failed, falling back to localStorage:', err);
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[storage] IndexedDB write failed:', err);
    try {
      const json = JSON.stringify(value);
      if (json && json.length < 3_000_000) {
        localStorage.setItem(key, json);
      } else {
        console.warn(`[storage] Skipped localStorage fallback for "${key}" (${Math.round((json?.length || 0) / 1024)} KB > 3MB).`);
      }
    } catch (lsErr) {
      console.warn('[storage] localStorage fallback skipped:', lsErr);
    }
  }
}

/**
 * Load a persisted JSON key from IndexedDB, migrating automatically from legacy localStorage if present.
 */
export async function loadPersisted<T>(key: string): Promise<T | null> {
  const fromIdb = await idbGet<T>(key);
  if (fromIdb !== null) return fromIdb;

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    await idbSet(key, parsed);
    return parsed;
  } catch (err) {
    console.warn(`[storage] Failed to migrate key "${key}" from localStorage:`, err);
    return null;
  }
}
