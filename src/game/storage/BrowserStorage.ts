import type { StorageAdapter } from '../../core/world/SaveManager.js';

export const SETTINGS_STORAGE_KEY = 'ashen_oath_settings_v1';

export interface GameSettings {
  masterVolume: number;
  bgmVolume: number;
  sfxVolume: number;
  fullscreenPreferred: boolean;
}

export const DEFAULT_GAME_SETTINGS: Readonly<GameSettings> = Object.freeze({
  masterVolume: 0.8,
  bgmVolume: 0.65,
  sfxVolume: 0.85,
  fullscreenPreferred: false,
});

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

export class BrowserStorageAdapter implements StorageAdapter {
  private readonly memoryFallback = new Map<string, string>();
  private readonly pending = new Set<string>();

  getItem(key: string): string | null {
    if (this.pending.has(key)) return this.memoryFallback.get(key) ?? null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch {
      // Fallback to in-memory store when storage access is restricted
    }
    return this.memoryFallback.get(key) ?? null;
  }

  setItem(key: string, value: string): boolean {
    this.memoryFallback.set(key, value);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
        this.pending.delete(key);
        return true;
      }
    } catch {
      // Quota failures can leave a readable but stale value on disk.
    }
    this.pending.add(key);
    return false;
  }

  removeItem(key: string): void {
    this.memoryFallback.delete(key);
    this.pending.delete(key);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage exceptions cleanly
    }
  }
}

export function loadGameSettings(storage: StorageAdapter): GameSettings {
  const raw = storage.getItem(SETTINGS_STORAGE_KEY);
  if (!raw) {
    return { ...DEFAULT_GAME_SETTINGS };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      masterVolume: clamp01(parsed.masterVolume, DEFAULT_GAME_SETTINGS.masterVolume),
      bgmVolume: clamp01(parsed.bgmVolume, DEFAULT_GAME_SETTINGS.bgmVolume),
      sfxVolume: clamp01(parsed.sfxVolume, DEFAULT_GAME_SETTINGS.sfxVolume),
      fullscreenPreferred: Boolean(parsed.fullscreenPreferred),
    };
  } catch {
    return { ...DEFAULT_GAME_SETTINGS };
  }
}

export function saveGameSettings(storage: StorageAdapter, settings: GameSettings): void {
  const sanitized: GameSettings = {
    masterVolume: clamp01(settings.masterVolume, DEFAULT_GAME_SETTINGS.masterVolume),
    bgmVolume: clamp01(settings.bgmVolume, DEFAULT_GAME_SETTINGS.bgmVolume),
    sfxVolume: clamp01(settings.sfxVolume, DEFAULT_GAME_SETTINGS.sfxVolume),
    fullscreenPreferred: Boolean(settings.fullscreenPreferred),
  };
  storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
}
