import type { EndingType } from '../../core/types/common.js';

export const SCENE_KEYS = {
  BOOT: 'BootScene',
  PRELOAD: 'PreloadScene',
  MAIN_MENU: 'MainMenuScene',
  GAME: 'GameScene',
  HUD: 'HudScene',
  ENDING: 'EndingScene',
} as const;

export const REGISTRY_KEYS = {
  STORAGE: 'storageAdapter',
  SAVE_MANAGER: 'saveManager',
  AUDIO_MANAGER: 'audioManager',
  ASSETS_LOADED_COUNT: 'assetsLoadedCount',
  ENDING_SUMMARY: 'endingSummary',
} as const;

export interface EndingSummary {
  endingType: EndingType;
  durationTicks: number;
  deaths: number;
  roomsDiscovered: number;
  relicsCollected: number;
  loreRead: number;
  bossesDefeated: number;
  seed: number;
}
