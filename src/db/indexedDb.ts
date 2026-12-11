import { VideoItem, ChannelMeta } from '../types';

const DB_NAME = 'YT_Offline_Catalog_DB';
const DB_VERSION = 1;
const VIDEOS_STORE = 'videos';
const CHANNELS_STORE = 'channels';

let dbInstance: IDBDatabase | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }

  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB не підтримується цим браузером'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      reject(new Error('Помилка відкриття локальної бази даних IndexedDB'));
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Videos Store
      if (!db.objectStoreNames.contains(VIDEOS_STORE)) {
        const videoStore = db.createObjectStore(VIDEOS_STORE, { keyPath: 'id' });
        videoStore.createIndex('channelId', 'channelId', { unique: false });
        videoStore.createIndex('publishedAt', 'publishedAt', { unique: false });
        videoStore.createIndex('views', 'views', { unique: false });
        videoStore.createIndex('speaker', 'speaker', { unique: false });
        videoStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      // Channels Store
      if (!db.objectStoreNames.contains(CHANNELS_STORE)) {
        const chanStore = db.createObjectStore(CHANNELS_STORE, { keyPath: 'channelId' });
        chanStore.createIndex('channelTitle', 'channelTitle', { unique: false });
      }
    };
  });
}

/**
 * Get all videos from IndexedDB
 */
export async function getAllVideosFromDb(): Promise<VideoItem[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([VIDEOS_STORE], 'readonly');
    const store = tx.objectStore(VIDEOS_STORE);
    const request = store.getAll();

    request.onsuccess = () => {
      resolve(request.result || []);
    };

    request.onerror = () => {
      reject(new Error('Помилка читання відео з IndexedDB'));
    };
  });
}

/**
 * Save or bulk update videos in IndexedDB.
 * Preserves user's custom notes and speaker data if the video already existed!
 */
export async function saveVideosToDb(
  incomingVideos: VideoItem[],
  channelMeta?: ChannelMeta
): Promise<VideoItem[]> {
  const db = await openDatabase();

  // First fetch existing videos map to preserve speaker and custom notes
  const existingVideos = await getAllVideosFromDb();
  const existingMap = new Map<string, VideoItem>();
  for (const v of existingVideos) {
    existingMap.set(v.id, v);
  }

  const mergedVideos: VideoItem[] = incomingVideos.map((incoming) => {
    const existing = existingMap.get(incoming.id);
    if (existing) {
      return {
        ...incoming,
        // Preserve user's speaker and notes if already entered
        speaker: existing.speaker?.trim() ? existing.speaker : (incoming.speaker || ''),
        customNotes: existing.customNotes?.trim() ? existing.customNotes : (incoming.customNotes || ''),
        category: existing.category || incoming.category || '',
        createdAt: existing.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      ...incoming,
      speaker: incoming.speaker || '',
      customNotes: incoming.customNotes || '',
      category: incoming.category || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  return new Promise((resolve, reject) => {
    const tx = db.transaction([VIDEOS_STORE, CHANNELS_STORE], 'readwrite');
    const videoStore = tx.objectStore(VIDEOS_STORE);
    const channelStore = tx.objectStore(CHANNELS_STORE);

    for (const video of mergedVideos) {
      videoStore.put(video);
    }

    if (channelMeta) {
      channelStore.put({
        ...channelMeta,
        lastSyncedAt: new Date().toISOString(),
      });
    }

    tx.oncomplete = () => {
      resolve(mergedVideos);
    };

    tx.onerror = () => {
      reject(new Error('Помилка запису в локальну базу даних'));
    };
  });
}

/**
 * Update custom note and speaker for a specific video
 */
export async function updateVideoMetadata(
  videoId: string,
  updates: { speaker?: string; customNotes?: string; category?: string }
): Promise<VideoItem> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([VIDEOS_STORE], 'readwrite');
    const store = tx.objectStore(VIDEOS_STORE);
    const getReq = store.get(videoId);

    getReq.onsuccess = () => {
      const video = getReq.result as VideoItem;
      if (!video) {
        reject(new Error('Відео не знайдено в локальній базі'));
        return;
      }

      const updated: VideoItem = {
        ...video,
        ...(updates.speaker !== undefined && { speaker: updates.speaker }),
        ...(updates.customNotes !== undefined && { customNotes: updates.customNotes }),
        ...(updates.category !== undefined && { category: updates.category }),
        updatedAt: new Date().toISOString(),
      };

      const putReq = store.put(updated);
      putReq.onsuccess = () => resolve(updated);
      putReq.onerror = () => reject(new Error('Помилка оновлення примітки відео'));
    };

    getReq.onerror = () => reject(new Error('Помилка отримання відео'));
  });
}

/**
 * Delete a single video from IndexedDB
 */
export async function deleteVideoFromDb(videoId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([VIDEOS_STORE], 'readwrite');
    const store = tx.objectStore(VIDEOS_STORE);
    const req = store.delete(videoId);

    req.onsuccess = () => {
      resolve();
    };

    req.onerror = (e) => {
      console.error('Delete request error:', e);
      reject(new Error('Помилка видалення відео'));
    };

    tx.onerror = (e) => {
      console.error('Delete transaction error:', e);
      reject(new Error('Помилка транзакції видалення відео'));
    };
  });
}

/**
 * Clear all records from IndexedDB
 */
export async function clearAllDb(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([VIDEOS_STORE, CHANNELS_STORE], 'readwrite');
    tx.objectStore(VIDEOS_STORE).clear();
    tx.objectStore(CHANNELS_STORE).clear();

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error('Помилка очищення бази даних'));
  });
}

/**
 * Get saved channels
 */
export async function getChannelsFromDb(): Promise<ChannelMeta[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([CHANNELS_STORE], 'readonly');
    const store = tx.objectStore(CHANNELS_STORE);
    const req = store.getAll();

    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(new Error('Помилка отримання списку каналів'));
  });
}
