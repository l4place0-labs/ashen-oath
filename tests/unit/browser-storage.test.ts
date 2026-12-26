import { test } from 'vitest';
import assert from 'node:assert/strict';
import { GameCore, SaveManager, SAVE_PRIMARY_KEY, SAVE_BACKUP_KEY } from '../../src/core/index.js';
import { BrowserStorageAdapter } from '../../src/game/storage/BrowserStorage.js';

function withStorage(run: (blocked: Set<string>) => void) {
  const values = new Map<string, string>();
  const blocked = new Set<string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      if (blocked.has(key)) throw new Error('quota');
      values.set(key, value);
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { localStorage }, configurable: true });
  try {
    run(blocked);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

const snapshot = new GameCore({ masterSeed: 777, paramVariantId: 'default' }).getSnapshot();

function savedAt(manager: SaveManager) {
  const save = manager.load();
  return save.status === 'ok' ? save.envelope.savedAtIso : save.status;
}

test('a first failed write is visible only to the current session', () => {
  withStorage(blocked => {
    blocked.add(SAVE_PRIMARY_KEY);
    const manager = new SaveManager(new BrowserStorageAdapter());
    assert.throws(() => manager.save(snapshot), /only available in memory/);
    assert.equal(manager.load().status, 'ok');
    assert.equal(new SaveManager(new BrowserStorageAdapter()).load().status, 'empty');
  });
});

test('a readable old value cannot hide a pending save, and a retry commits it', () => {
  withStorage(blocked => {
    const manager = new SaveManager(new BrowserStorageAdapter());
    manager.save(snapshot, '2026-12-25T01:00:00Z');
    blocked.add(SAVE_PRIMARY_KEY);
    blocked.add(SAVE_BACKUP_KEY);
    assert.throws(() => manager.save(snapshot, '2026-12-25T02:00:00Z'));
    assert.equal(savedAt(manager), '2026-12-25T02:00:00Z');
    assert.equal(savedAt(new SaveManager(new BrowserStorageAdapter())), '2026-12-25T01:00:00Z');
    blocked.delete(SAVE_PRIMARY_KEY);
    manager.save(snapshot, '2026-12-25T03:00:00Z');
    assert.equal(savedAt(new SaveManager(new BrowserStorageAdapter())), '2026-12-25T03:00:00Z');
  });
});
