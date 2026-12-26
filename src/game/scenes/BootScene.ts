import Phaser from 'phaser';
import { SaveManager } from '../../core/world/SaveManager.js';
import { AudioManager } from '../audio/AudioManager.js';
import { BrowserStorageAdapter } from '../storage/BrowserStorage.js';
import { installReadOnlyDebugBridge } from '../utils/debugBridge.js';
import { REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

export class BootScene extends Phaser.Scene {
  private listenersBound = false;

  constructor() {
    super({ key: SCENE_KEYS.BOOT });
  }

  create(): void {
    installReadOnlyDebugBridge();

    const storage = new BrowserStorageAdapter();
    const saveManager = new SaveManager(storage);
    const audioManager = new AudioManager(this.game, storage);

    this.game.registry.set(REGISTRY_KEYS.STORAGE, storage);
    this.game.registry.set(REGISTRY_KEYS.SAVE_MANAGER, saveManager);
    this.game.registry.set(REGISTRY_KEYS.AUDIO_MANAGER, audioManager);
    this.game.registry.set(REGISTRY_KEYS.ASSETS_LOADED_COUNT, 0);

    if (!this.listenersBound) {
      this.listenersBound = true;

      if (typeof window !== 'undefined') {
        window.addEventListener('blur', () => {
          audioManager.pauseForFocus();
          this.game.events.emit('focus-pause', 'Window lost focus — Paused');
        });

        window.addEventListener('focus', () => {
          audioManager.resumeFromFocus();
        });

        window.addEventListener('keydown', (ev: KeyboardEvent) => {
          if (ev.key === 'F11') {
            ev.preventDefault();
            try {
              if (this.scale.isFullscreen) {
                this.scale.stopFullscreen();
                audioManager.updateSettings({ fullscreenPreferred: false });
              } else {
                this.scale.startFullscreen();
                audioManager.updateSettings({ fullscreenPreferred: true });
              }
            } catch {
              // Ignore in headless environments
            }
          }
        });
      }

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) {
            audioManager.pauseForFocus();
            this.game.events.emit('focus-pause', 'Tab hidden — Paused');
          } else {
            audioManager.resumeFromFocus();
          }
        });
      }
    }

    this.scene.start(SCENE_KEYS.PRELOAD);
  }
}
