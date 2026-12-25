/**
 * 주찬양 자막 송출기 - 오프라인 영구 저장소 (IndexedDB + JSON 백업/복원)
 * 대용량 PPT 슬라이드 이미지와 교회 곡 보관함을 5MB 제한 없이 안전하게 저장합니다.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'ChurchLyricsLiveDB_v1';
  const DB_VERSION = 1;
  const STORE_KV = 'state_store';
  const STORE_CUSTOM_SONGS = 'custom_songs';

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV);
          }
          if (!db.objectStoreNames.contains(STORE_CUSTOM_SONGS)) {
            db.createObjectStore(STORE_CUSTOM_SONGS, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function kvGet(key, fallbackValue) {
    const db = await openDB();
    if (!db) {
      try {
        const raw = localStorage.getItem('cll_' + key);
        return raw ? JSON.parse(raw) : fallbackValue;
      } catch (_) {
        return fallbackValue;
      }
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, 'readonly');
        const req = tx.objectStore(STORE_KV).get(key);
        req.onsuccess = () => resolve(req.result !== undefined ? req.result : fallbackValue);
        req.onerror = () => resolve(fallbackValue);
        tx.onabort = () => resolve(fallbackValue);
      } catch (_) {
        resolve(fallbackValue);
      }
    });
  }

  async function kvSet(key, value) {
    const db = await openDB();
    if (!db) {
      try {
        localStorage.setItem('cll_' + key, JSON.stringify(value));
        return true;
      } catch (_) {
        return false;
      }
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, 'readwrite');
        tx.objectStore(STORE_KV).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function getAllCustomSongs() {
    const db = await openDB();
    if (!db) {
      try {
        return JSON.parse(localStorage.getItem('cll_custom_songs') || '[]');
      } catch (_) {
        return [];
      }
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CUSTOM_SONGS, 'readonly');
        const req = tx.objectStore(STORE_CUSTOM_SONGS).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  async function saveCustomSong(song) {
    const db = await openDB();
    if (!db) {
      const list = await getAllCustomSongs();
      const idx = list.findIndex((x) => x.id === song.id);
      if (idx >= 0) list[idx] = song;
      else list.unshift(song);
      try {
        localStorage.setItem('cll_custom_songs', JSON.stringify(list));
        return true;
      } catch (_) {
        return false;
      }
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CUSTOM_SONGS, 'readwrite');
        tx.objectStore(STORE_CUSTOM_SONGS).put(song);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function deleteCustomSong(songId) {
    const db = await openDB();
    if (!db) {
      const list = (await getAllCustomSongs()).filter((x) => x.id !== songId);
      try {
        localStorage.setItem('cll_custom_songs', JSON.stringify(list));
        return true;
      } catch (_) {
        return false;
      }
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CUSTOM_SONGS, 'readwrite');
        tx.objectStore(STORE_CUSTOM_SONGS).delete(songId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  function downloadJsonFile(dataObj, filename) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 200);
  }

  function formatDateStamp() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}${m}${day}`;
  }

  global.ChurchStorage = {
    kvGet,
    kvSet,
    getAllCustomSongs,
    saveCustomSong,
    deleteCustomSong,
    downloadJsonFile,
    formatDateStamp
  };
})(window);
