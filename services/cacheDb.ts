import { Activity, Wellness } from '../types';

const DB_NAME = 'wattson_cache_db';
const DB_VERSION = 1;
const STORE_NAME = 'athlete_cache';

export interface CachedAthleteHistory {
  athleteKey: string;
  activities: Activity[];
  wellness: Wellness[];
  lastFullSyncAt: number;
  updatedAt: number;
}

const openCacheDb = (): Promise<IDBDatabase | null> => {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'athleteKey' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

export const buildAthleteCacheKey = (athleteId?: string, apiKey?: string): string => {
  if (apiKey === 'demo') return 'demo';
  return athleteId && athleteId !== '0' ? `athlete_${athleteId}` : 'default';
};

export const loadCachedAthleteHistory = async (athleteKey: string): Promise<CachedAthleteHistory | null> => {
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(athleteKey);
      req.onsuccess = () => resolve((req.result as CachedAthleteHistory) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
};

export const saveCachedAthleteHistory = async (payload: CachedAthleteHistory): Promise<void> => {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
};

export const clearCachedAthleteHistory = async (athleteKey?: string): Promise<void> => {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (athleteKey) {
        store.delete(athleteKey);
      } else {
        store.clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      db.close();
    }
  });
};
