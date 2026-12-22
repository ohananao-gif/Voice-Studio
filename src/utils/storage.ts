import {
  AudioTakeRecord,
  CharacterProfile,
  DEFAULT_CHARACTERS,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import { VoiceSampleCacheRecord } from './voiceSampleCache';

const DB_NAME = 'MangaVoiceStudio4LangDB';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const STATE_KEY = 'studio_state_v1';
const SAMPLE_CACHE_KEY = 'voice_sample_cache_v1';
const FALLBACK_LS_KEY = 'mangavoice_4lang_meta_v1';

export interface PersistedWorkspaceState {
  version: number;
  updatedAt: number;
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  interLineGapSec: number;
  audioMap: Record<string, AudioTakeRecord>;
}

function openStudioDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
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

export async function saveWorkspaceState(state: PersistedWorkspaceState): Promise<void> {
  // Always save lightweight metadata snapshot in localStorage as extra safety
  try {
    const metaOnly = {
      version: state.version,
      updatedAt: state.updatedAt,
      rows: state.rows,
      characters: state.characters,
      selectedLangs: state.selectedLangs,
      interLineGapSec: state.interLineGapSec,
    };
    localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(metaOnly));
  } catch {
    // Ignore quota errors on fallback localStorage
  }

  try {
    const db = await openStudioDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(state, STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    });
    db.close();
  } catch (err) {
    console.warn('IndexedDB save failed; text metadata preserved in localStorage.', err);
  }
}

export async function loadWorkspaceState(): Promise<PersistedWorkspaceState | null> {
  try {
    const db = await openStudioDB();
    const record = await new Promise<PersistedWorkspaceState | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => resolve(req.result as PersistedWorkspaceState | undefined);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
    });
    db.close();
    if (record && Array.isArray(record.rows)) {
      return {
        version: record.version ?? 1,
        updatedAt: record.updatedAt ?? Date.now(),
        rows: record.rows,
        characters:
          Array.isArray(record.characters) && record.characters.length > 0
            ? record.characters
            : DEFAULT_CHARACTERS,
        selectedLangs:
          Array.isArray(record.selectedLangs) && record.selectedLangs.length > 0
            ? record.selectedLangs
            : ['ja', 'en', 'ko', 'fr'],
        interLineGapSec:
          typeof record.interLineGapSec === 'number' ? record.interLineGapSec : 0.35,
        audioMap: record.audioMap ?? {},
      };
    }
  } catch (err) {
    console.warn('IndexedDB load failed; trying localStorage fallback.', err);
  }

  try {
    const raw = localStorage.getItem(FALLBACK_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceState>;
    if (!Array.isArray(parsed.rows)) return null;
    return {
      version: parsed.version ?? 1,
      updatedAt: parsed.updatedAt ?? Date.now(),
      rows: parsed.rows,
      characters:
        Array.isArray(parsed.characters) && parsed.characters.length > 0
          ? parsed.characters
          : DEFAULT_CHARACTERS,
      selectedLangs:
        Array.isArray(parsed.selectedLangs) && parsed.selectedLangs.length > 0
          ? parsed.selectedLangs
          : ['ja', 'en', 'ko', 'fr'],
      interLineGapSec:
        typeof parsed.interLineGapSec === 'number' ? parsed.interLineGapSec : 0.35,
      audioMap: {},
    };
  } catch {
    return null;
  }
}

export async function loadVoiceSampleCache(): Promise<Record<string, VoiceSampleCacheRecord>> {
  try {
    const db = await openStudioDB();
    const record = await new Promise<Record<string, VoiceSampleCacheRecord> | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(SAMPLE_CACHE_KEY);
        req.onsuccess = () =>
          resolve(req.result as Record<string, VoiceSampleCacheRecord> | undefined);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB sample cache read failed'));
      }
    );
    db.close();
    if (record && typeof record === 'object') {
      return record;
    }
  } catch (err) {
    console.warn('IndexedDB voice sample cache load failed:', err);
  }
  return {};
}

export async function saveVoiceSampleCache(
  cache: Record<string, VoiceSampleCacheRecord>
): Promise<void> {
  try {
    const db = await openStudioDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(cache, SAMPLE_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB sample cache write failed'));
    });
    db.close();
  } catch (err) {
    console.warn('IndexedDB voice sample cache save failed:', err);
  }
}
