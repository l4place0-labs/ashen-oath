import type { CheckpointId, RoomId } from '../types/common.js';
import type { GameSnapshot } from '../types/snapshot.js';
import { CHECKPOINT_INDEX, ROOM_DATA } from './worldData.js';

export const SAVE_PRIMARY_KEY = 'ashen_oath_save_v1';
export const SAVE_BACKUP_KEY = 'ashen_oath_save_v1_bak';
export const SAVE_SCHEMA_VERSION = 1;

export interface StorageAdapter {
  getItem(key: string): string | null;
  /** Return false when a write is available only for this session. */
  setItem(key: string, value: string): void | boolean;
  removeItem(key: string): void;
}

export interface SaveEnvelope {
  schemaVersion: 1;
  savedAtIso: string;
  checksum: string;
  payload: GameSnapshot;
}

export type SaveLoadResult =
  | {
      status: 'ok';
      source: 'primary' | 'backup';
      recovered: boolean;
      envelope: SaveEnvelope;
    }
  | {
      status: 'empty';
      recovered: false;
    }
  | {
      status: 'corrupted';
      recovered: false;
      reason: string;
    };

export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function isValidRoomId(roomId: unknown): roomId is RoomId {
  return typeof roomId === 'string' && Object.prototype.hasOwnProperty.call(ROOM_DATA, roomId);
}

function isValidCheckpointId(cpId: unknown): cpId is CheckpointId {
  return typeof cpId === 'string' && Object.prototype.hasOwnProperty.call(CHECKPOINT_INDEX, cpId);
}

function validateEnvelope(raw: string): { valid: true; envelope: SaveEnvelope } | { valid: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { valid: false, reason: 'invalid_json' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, reason: 'not_an_object' };
  }

  const obj = parsed as Partial<SaveEnvelope>;
  if (obj.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return { valid: false, reason: 'unsupported_schema_version' };
  }
  if (typeof obj.checksum !== 'string' || typeof obj.savedAtIso !== 'string' || !obj.payload) {
    return { valid: false, reason: 'missing_envelope_fields' };
  }

  const payload = obj.payload as Partial<GameSnapshot>;
  if (payload.version !== 1) {
    return { valid: false, reason: 'invalid_payload_version' };
  }

  const expectedChecksum = fnv1aHex(JSON.stringify(obj.payload));
  if (expectedChecksum !== obj.checksum) {
    return { valid: false, reason: 'checksum_mismatch' };
  }

  if (!isValidRoomId(payload.currentRoomId)) {
    return { valid: false, reason: 'invalid_room_id' };
  }
  if (!isValidCheckpointId(payload.lastCheckpointId)) {
    return { valid: false, reason: 'invalid_checkpoint_id' };
  }
  if (
    !payload.player ||
    !Number.isFinite(payload.player.hp) ||
    !Number.isFinite(payload.player.maxHp) ||
    payload.player.maxHp <= 0 ||
    payload.player.hp < 0
  ) {
    return { valid: false, reason: 'invalid_player_vitals' };
  }
  if (typeof payload.tick !== 'number' || !Number.isFinite(payload.tick) || payload.tick < 0) {
    return { valid: false, reason: 'invalid_tick' };
  }

  return { valid: true, envelope: obj as SaveEnvelope };
}

export class SaveManager {
  constructor(private readonly storage: StorageAdapter) {}

  save(snapshot: GameSnapshot, savedAtIso = new Date(0).toISOString()): SaveEnvelope {
    const payloadClone = JSON.parse(JSON.stringify(snapshot)) as GameSnapshot;
    const checksum = fnv1aHex(JSON.stringify(payloadClone));
    const envelope: SaveEnvelope = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      savedAtIso,
      checksum,
      payload: payloadClone,
    };
    const serialized = JSON.stringify(envelope);

    // Rotate previous valid primary to backup before writing new primary.
    const existingPrimary = this.storage.getItem(SAVE_PRIMARY_KEY);
    if (existingPrimary) {
      const check = validateEnvelope(existingPrimary);
      if (check.valid) {
        this.storage.setItem(SAVE_BACKUP_KEY, existingPrimary);
      }
    }
    if (this.storage.setItem(SAVE_PRIMARY_KEY, serialized) === false) {
      // The pause menu reports success only when the primary write succeeded.
      throw new Error('Save is only available in memory.');
    }
    // Ensure backup exists even on the very first save.
    if (!this.storage.getItem(SAVE_BACKUP_KEY)) {
      this.storage.setItem(SAVE_BACKUP_KEY, serialized);
    }

    return envelope;
  }

  load(): SaveLoadResult {
    const rawPrimary = this.storage.getItem(SAVE_PRIMARY_KEY);
    const rawBackup = this.storage.getItem(SAVE_BACKUP_KEY);

    if (!rawPrimary && !rawBackup) {
      return { status: 'empty', recovered: false };
    }

    let primaryFailureReason = 'missing_primary';
    if (rawPrimary) {
      const primaryCheck = validateEnvelope(rawPrimary);
      if (primaryCheck.valid) {
        return {
          status: 'ok',
          source: 'primary',
          recovered: false,
          envelope: primaryCheck.envelope,
        };
      }
      primaryFailureReason = primaryCheck.reason;
    }

    if (rawBackup) {
      const backupCheck = validateEnvelope(rawBackup);
      if (backupCheck.valid) {
        // Restore primary from valid backup automatically.
        this.storage.setItem(SAVE_PRIMARY_KEY, rawBackup);
        return {
          status: 'ok',
          source: 'backup',
          recovered: true,
          envelope: backupCheck.envelope,
        };
      }
      return {
        status: 'corrupted',
        recovered: false,
        reason: `primary:${primaryFailureReason};backup:${backupCheck.reason}`,
      };
    }

    return {
      status: 'corrupted',
      recovered: false,
      reason: `primary:${primaryFailureReason}`,
    };
  }

  hasSave(): boolean {
    const result = this.load();
    return result.status === 'ok';
  }

  clear(): void {
    this.storage.removeItem(SAVE_PRIMARY_KEY);
    this.storage.removeItem(SAVE_BACKUP_KEY);
  }
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}
