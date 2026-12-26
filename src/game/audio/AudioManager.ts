import Phaser from 'phaser';
import type { PlayerState, RegionId } from '../../core/types/common.js';
import type { BossRuntimeState, EnemyRuntimeState } from '../../core/types/entities.js';
import type { GameEvent } from '../../core/types/events.js';
import type { StorageAdapter } from '../../core/world/SaveManager.js';
import {
  type GameSettings,
  loadGameSettings,
  saveGameSettings,
} from '../storage/BrowserStorage.js';

export type BgmKey = 'bgm_menu' | 'bgm_explore' | 'bgm_boss';
export type SfxKey =
  | 'sfx_slash'
  | 'sfx_heavy'
  | 'sfx_hit'
  | 'sfx_dodge'
  | 'sfx_block'
  | 'sfx_heal'
  | 'sfx_death'
  | 'sfx_telegraph'
  | 'sfx_ability'
  | 'sfx_checkpoint'
  | 'sfx_victory';

const REGION_BGM_TINT: Readonly<Record<RegionId, { detune: number; rate: number }>> = {
  forgotten_village: { detune: -60, rate: 0.97 },
  ashen_chapel: { detune: 0, rate: 1.0 },
  crimson_cathedral: { detune: -110, rate: 1.02 },
  silent_catacombs: { detune: -200, rate: 0.94 },
  ashen_castle: { detune: 40, rate: 1.04 },
};

export class AudioManager {
  private readonly game: Phaser.Game;
  private readonly storage: StorageAdapter;
  private settings: GameSettings;
  private unlocked = false;
  private pausedByFocus = false;
  private currentBgmKey: BgmKey | null = null;
  private currentBgmRegion: RegionId | null = null;
  private currentBgm: Phaser.Sound.BaseSound | null = null;
  private desiredBgm: { key: BgmKey; region?: RegionId } | null = null;
  private readonly lastSfxMs = new Map<SfxKey, number>();

  constructor(game: Phaser.Game, storage: StorageAdapter) {
    this.game = game;
    this.storage = storage;
    this.settings = loadGameSettings(storage);
    this.bindUnlockListeners();
  }

  private bindUnlockListeners(): void {
    const sound = this.game.sound;
    if (sound && !sound.locked) {
      this.unlocked = true;
    }

    const onGesture = (): void => {
      this.tryUnlock();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', onGesture, { passive: true });
      window.addEventListener('keydown', onGesture, { passive: true });
    }

    if (sound) {
      sound.once('unlocked', () => {
        this.unlocked = true;
        if (this.desiredBgm && !this.pausedByFocus) {
          this.playBgm(this.desiredBgm.key, this.desiredBgm.region);
        }
      });
    }
  }

  tryUnlock(): void {
    const sound = this.game.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext;
      unlock?: () => void;
    };
    if (!sound) return;

    try {
      if (sound.context && sound.context.state === 'suspended') {
        void sound.context.resume();
      }
      if (sound.locked && typeof sound.unlock === 'function') {
        sound.unlock();
      }
      if (!sound.locked) {
        this.unlocked = true;
        if (this.desiredBgm && !this.currentBgm && !this.pausedByFocus) {
          this.playBgm(this.desiredBgm.key, this.desiredBgm.region);
        }
      }
    } catch {
      // Headless / restricted audio context fallback
    }
  }

  isUnlocked(): boolean {
    return this.unlocked || (this.game.sound ? !this.game.sound.locked : false);
  }

  getSettings(): GameSettings {
    return { ...this.settings };
  }

  updateSettings(partial: Partial<GameSettings>): GameSettings {
    this.settings = {
      ...this.settings,
      ...partial,
    };
    saveGameSettings(this.storage, this.settings);
    this.applyBgmVolumeAndTint();
    return this.getSettings();
  }

  private getEffectiveBgmVolume(): number {
    return Math.max(0, Math.min(1, this.settings.masterVolume * this.settings.bgmVolume));
  }

  private getEffectiveSfxVolume(): number {
    return Math.max(0, Math.min(1, this.settings.masterVolume * this.settings.sfxVolume));
  }

  private applyBgmVolumeAndTint(): void {
    if (!this.currentBgm) return;
    const vol = this.getEffectiveBgmVolume();
    const soundObj = this.currentBgm as Phaser.Sound.BaseSound & {
      setVolume?: (v: number) => unknown;
      setDetune?: (d: number) => unknown;
      setRate?: (r: number) => unknown;
    };
    if (typeof soundObj.setVolume === 'function') {
      soundObj.setVolume(vol);
    }
    if (this.currentBgmKey === 'bgm_explore' && this.currentBgmRegion) {
      const tint = REGION_BGM_TINT[this.currentBgmRegion];
      if (typeof soundObj.setDetune === 'function') {
        soundObj.setDetune(tint.detune);
      }
      if (typeof soundObj.setRate === 'function') {
        soundObj.setRate(tint.rate);
      }
    } else {
      if (typeof soundObj.setDetune === 'function') {
        soundObj.setDetune(0);
      }
      if (typeof soundObj.setRate === 'function') {
        soundObj.setRate(1);
      }
    }
  }

  playBgm(key: BgmKey, region?: RegionId): void {
    this.desiredBgm = { key, region };

    if (!this.game.sound || !this.game.cache?.audio?.exists(key)) {
      return;
    }
    if (this.game.sound.locked) {
      return;
    }

    if (this.currentBgm && this.currentBgmKey === key) {
      this.currentBgmRegion = region ?? null;
      this.applyBgmVolumeAndTint();
      if (this.currentBgm.isPaused && !this.pausedByFocus) {
        this.currentBgm.resume();
      }
      return;
    }

    if (this.currentBgm) {
      this.currentBgm.stop();
      this.currentBgm.destroy();
      this.currentBgm = null;
    }

    const tint =
      key === 'bgm_explore' && region ? REGION_BGM_TINT[region] : { detune: 0, rate: 1 };

    try {
      const bgm = this.game.sound.add(key, {
        loop: true,
        volume: this.getEffectiveBgmVolume(),
        detune: tint.detune,
        rate: tint.rate,
      });
      this.currentBgm = bgm;
      this.currentBgmKey = key;
      this.currentBgmRegion = region ?? null;
      if (!this.pausedByFocus) {
        bgm.play();
      }
    } catch {
      // Ignore audio errors in environments without audio device
    }
  }

  stopBgm(): void {
    this.desiredBgm = null;
    if (this.currentBgm) {
      this.currentBgm.stop();
      this.currentBgm.destroy();
      this.currentBgm = null;
    }
    this.currentBgmKey = null;
    this.currentBgmRegion = null;
  }

  pauseForFocus(): void {
    this.pausedByFocus = true;
    try {
      if (this.game.sound) {
        this.game.sound.pauseAll();
      }
    } catch {
      // Ignore
    }
  }

  resumeFromFocus(): void {
    this.pausedByFocus = false;
    try {
      if (this.game.sound) {
        this.game.sound.resumeAll();
      }
      if (this.desiredBgm && !this.currentBgm && !this.game.sound?.locked) {
        this.playBgm(this.desiredBgm.key, this.desiredBgm.region);
      }
    } catch {
      // Ignore
    }
  }

  playSfx(key: SfxKey, minCooldownMs = 45): void {
    if (this.pausedByFocus) return;
    if (!this.game.sound || this.game.sound.locked) return;
    if (!this.game.cache?.audio?.exists(key)) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this.lastSfxMs.get(key) ?? 0;
    if (now - prev < minCooldownMs) {
      return;
    }
    this.lastSfxMs.set(key, now);

    const vol = this.getEffectiveSfxVolume();
    if (vol <= 0.001) return;

    try {
      this.game.sound.play(key, { volume: vol });
    } catch {
      // Ignore audio playback errors
    }
  }

  handleCoreTickAudio(
    events: readonly GameEvent[],
    prevPlayerState: PlayerState,
    currPlayerState: PlayerState,
    prevEnemyStates: ReadonlyMap<string, string>,
    enemies: readonly EnemyRuntimeState[],
    prevBossState: string | null,
    boss: BossRuntimeState | null,
  ): void {
    if (currPlayerState !== prevPlayerState) {
      if (currPlayerState === 'LightAttack') {
        this.playSfx('sfx_slash', 60);
      } else if (currPlayerState === 'HeavyAttack') {
        this.playSfx('sfx_heavy', 80);
      } else if (currPlayerState === 'Dodge') {
        this.playSfx('sfx_dodge', 80);
      } else if (currPlayerState === 'AbilityAction') {
        this.playSfx('sfx_ability', 80);
      } else if (currPlayerState === 'Block') {
        this.playSfx('sfx_block', 90);
      }
    }

    for (const enemy of enemies) {
      const prev = prevEnemyStates.get(enemy.id);
      if (enemy.aiState === 'telegraph' && prev !== 'telegraph') {
        this.playSfx('sfx_telegraph', 160);
      }
    }

    if (boss && boss.aiState === 'telegraph' && prevBossState !== 'telegraph') {
      this.playSfx('sfx_telegraph', 180);
    }

    for (const ev of events) {
      switch (ev.type) {
        case 'PLAYER_DAMAGED':
          this.playSfx(ev.payload.blocked ? 'sfx_block' : 'sfx_hit', 70);
          break;
        case 'GUARD_BROKEN':
          this.playSfx('sfx_hit', 70);
          break;
        case 'PLAYER_HEALED':
          this.playSfx('sfx_heal', 120);
          break;
        case 'PLAYER_DIED':
          this.playSfx('sfx_death', 250);
          break;
        case 'CHECKPOINT_ACTIVATED':
          this.playSfx('sfx_checkpoint', 250);
          break;
        case 'ABILITY_UNLOCKED':
        case 'RELIC_COLLECTED':
        case 'SHORTCUT_UNLOCKED':
          this.playSfx('sfx_ability', 200);
          break;
        case 'BOSS_DEFEATED':
        case 'GAME_COMPLETED':
          this.playSfx('sfx_victory', 400);
          break;
        case 'ENEMY_DEFEATED':
          this.playSfx('sfx_hit', 60);
          break;
        default:
          break;
      }
    }
  }
}
