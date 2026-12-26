import type { AbilityId, CheckpointId, EndingType, PlayerState, RoomId } from '../../core/types/common.js';
import type { AiObservation } from '../../core/types/snapshot.js';

export interface DebugTelemetry {
  readonly sceneKey: string;
  readonly ready: boolean;
  readonly roomId: RoomId | null;
  readonly playerState: PlayerState | null;
  readonly x: number | null;
  readonly y: number | null;
  readonly hp: number | null;
  readonly maxHp: number | null;
  readonly stamina: number | null;
  readonly healCharges: number | null;
  readonly abilities: readonly AbilityId[];
  readonly deaths: number;
  readonly discoveredRoomsCount: number;
  readonly completed: boolean;
  readonly endingType: EndingType | null;
  readonly tick: number;
  readonly checkpointId: CheckpointId | null;
  readonly bossActive: boolean;
  readonly assetsLoadedCount: number;
  readonly fps: number;
  readonly seed: number | null;
  readonly staminaDepletions: number;
  readonly guardBreaks: number;
}

export interface AshenOathDebugApi {
  readonly getTelemetry: () => DebugTelemetry;
  readonly getAiObservation: () => AiObservation | null;
}

declare global {
  interface Window {
    __ASHEN_OATH_DEBUG__?: AshenOathDebugApi;
  }
}

let telemetryProvider: () => DebugTelemetry = () => ({
  sceneKey: 'BootScene',
  ready: false,
  roomId: null,
  playerState: null,
  x: null,
  y: null,
  hp: null,
  maxHp: null,
  stamina: null,
  healCharges: null,
  abilities: [],
  deaths: 0,
  discoveredRoomsCount: 0,
  completed: false,
  endingType: null,
  tick: 0,
  checkpointId: null,
  bossActive: false,
  assetsLoadedCount: 0,
  fps: 0,
  seed: null,
  staminaDepletions: 0,
  guardBreaks: 0,
});

let observationProvider: () => AiObservation | null = () => null;

export function setDebugProviders(
  getTelemetry: () => DebugTelemetry,
  getAiObservation: () => AiObservation | null,
): void {
  telemetryProvider = getTelemetry;
  observationProvider = getAiObservation;
}

export function installReadOnlyDebugBridge(): void {
  if (typeof window === 'undefined') return;
  const api: AshenOathDebugApi = Object.freeze({
    getTelemetry: () => telemetryProvider(),
    getAiObservation: () => observationProvider(),
  });
  window.__ASHEN_OATH_DEBUG__ = api;
}
