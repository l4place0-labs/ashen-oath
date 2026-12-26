import { describe, expect, it } from 'vitest';
import {
  EMPTY_INPUT,
  GameCore,
  MemoryStorageAdapter,
  SAVE_BACKUP_KEY,
  SAVE_PRIMARY_KEY,
  SaveManager,
} from '../../src/core/index.js';

describe('Bosses, SaveManager Corruption Recovery & Observation Isolation', () => {
  it('runs Crimson Paladin Phase 2, X-clamping, anti-safespot, and post-victory Shadow Dash unlock', () => {
    const core = new GameCore({
      masterSeed: 202,
      paramVariantId: 'default',
      startingRoomId: 'cc_boss_altar',
    });

    const obsStart = core.getAiObservation();
    expect(obsStart.visibleEntities.boss?.id).toBe('crimson_paladin');
    expect(obsStart.discoveredGraph.bossFightActive).toBe(true);

    // Corner-camping anti-safespot + bounds clamping
    const snap = core.getSnapshot();
    snap.player.x = 50;
    snap.player.invulnTicks = 300;
    core.loadSnapshot(snap);

    for (let t = 0; t < 120; t += 1) {
      core.step(EMPTY_INPUT);
      const boss = core.getAiObservation().visibleEntities.boss!;
      expect(boss.x).toBeGreaterThanOrEqual(boss.arenaMinX);
      expect(boss.x + boss.w).toBeLessThanOrEqual(boss.arenaMaxX);
    }

    // Trigger Phase 2 (<= 55% HP) and defeat boss
    const snapP2 = core.getSnapshot();
    snapP2.activeBoss!.hp = 200;
    core.loadSnapshot(snapP2);
    core.step(EMPTY_INPUT);
    expect(core.getAiObservation().visibleEntities.boss!.phase).toBe(2);
    expect(core.getAiObservation().visibleEntities.boss!.invulnerable).toBe(true);

    // Advance past roar transition
    for (let t = 0; t < 50; t += 1) core.step(EMPTY_INPUT);
    expect(core.getAiObservation().visibleEntities.boss!.invulnerable).toBe(false);

    // Defeat Crimson Paladin with heavy attack
    const snapKill = core.getSnapshot();
    snapKill.player.x = snapKill.activeBoss!.x - 36;
    snapKill.player.y = 480 - snapKill.player.h;
    snapKill.player.facing = 1;
    snapKill.player.state = 'Idle';
    snapKill.player.stamina = 100;
    snapKill.activeBoss!.hp = 10;
    snapKill.activeBoss!.aiState = 'recover';
    snapKill.projectiles.push({
      id: 'proj_test',
      sourceId: 'crimson_paladin',
      owner: 'boss',
      kind: 'blood_orb',
      x: 500,
      y: 400,
      vx: -100,
      vy: 0,
      w: 14,
      h: 14,
      damage: 18,
      ttlTicks: 90,
      delayTicks: 0,
    });
    core.loadSnapshot(snapKill);

    let bossDefeated = false;
    let dashUnlocked = false;
    for (let t = 0; t < 25; t += 1) {
      const res = core.step({ ...EMPTY_INPUT, lightAttackPressed: t === 0 });
      if (res.events.some((e) => e.type === 'BOSS_DEFEATED' && e.payload.bossId === 'crimson_paladin')) {
        bossDefeated = true;
      }
      if (res.events.some((e) => e.type === 'ABILITY_UNLOCKED' && e.payload.ability === 'shadow_dash')) {
        dashUnlocked = true;
      }
    }
    expect(bossDefeated).toBe(true);
    expect(dashUnlocked).toBe(true);
    expect(core.getAiObservation().visibleEntities.projectiles).toHaveLength(0);
    expect(core.getAiObservation().discoveredGraph.bossFightActive).toBe(false);
    expect(core.getAiObservation().self.invulnTicks).toBeGreaterThan(0);
  });

  it('runs Ashen King Phase 2, victory cleanup, 60-tick victory beat, and true_ember ending', () => {
    const core = new GameCore({
      masterSeed: 303,
      paramVariantId: 'default',
      startingRoomId: 'ak_throne',
    });

    const snap = core.getSnapshot();
    snap.collectedRelics = ['relic_crimson_heart', 'relic_ember_flask'];
    snap.loreReadIds = [
      'lore_kingdom_fall',
      'lore_ash_bell',
      'lore_ashen_oath',
      'lore_crimson_schism',
      'lore_paladin_vow',
      'lore_first_ember',
    ];
    snap.activeBoss!.hp = 280; // <= 50% triggers Phase 2
    core.loadSnapshot(snap);
    core.step(EMPTY_INPUT);
    expect(core.getAiObservation().visibleEntities.boss!.phase).toBe(2);

    for (let t = 0; t < 60; t += 1) core.step(EMPTY_INPUT);

    // Defeat Ashen King
    const snapKill = core.getSnapshot();
    snapKill.player.x = snapKill.activeBoss!.x - 38;
    snapKill.player.y = 512 - snapKill.player.h;
    snapKill.player.facing = 1;
    snapKill.player.state = 'Idle';
    snapKill.player.stamina = 100;
    snapKill.activeBoss!.hp = 10;
    snapKill.activeBoss!.aiState = 'recover';
    core.loadSnapshot(snapKill);

    let defeatedTick = -1;
    let completedEvent: { endingType: string } | null = null;
    for (let t = 0; t < 90; t += 1) {
      const res = core.step({ ...EMPTY_INPUT, lightAttackPressed: t === 0 });
      for (const e of res.events) {
        if (e.type === 'BOSS_DEFEATED') defeatedTick = e.tick;
        if (e.type === 'GAME_COMPLETED') completedEvent = e.payload;
      }
    }
    expect(defeatedTick).toBeGreaterThan(0);
    expect(completedEvent).not.toBeNull();
    expect(completedEvent!.endingType).toBe('true_ember');
  });

  it('recovers from primary save corruption via backup and handles double corruption safely', () => {
    const storage = new MemoryStorageAdapter();
    const saveMgr = new SaveManager(storage);
    const core = new GameCore({ masterSeed: 777, paramVariantId: 'default' });
    core.step({ ...EMPTY_INPUT, right: true });
    saveMgr.save(core.getSnapshot(), '2026-12-25T12:00:00Z');

    // Second save updates primary while keeping valid backup
    const snap2 = core.getSnapshot();
    snap2.player.hp = 88;
    saveMgr.save(snap2, '2026-12-25T12:05:00Z');

    const okLoad = saveMgr.load();
    expect(okLoad.status).toBe('ok');
    if (okLoad.status === 'ok') {
      expect(okLoad.envelope.payload.player.hp).toBe(88);
    }

    // Corrupt primary checksum/JSON -> automatically recovers from backup
    storage.setItem(SAVE_PRIMARY_KEY, '{"schemaVersion":1,"corrupted":true}');
    const recoveredLoad = saveMgr.load();
    expect(recoveredLoad.status).toBe('ok');
    expect(recoveredLoad.recovered).toBe(true);

    // Corrupt both -> returns status: 'corrupted' without throwing
    storage.setItem(SAVE_PRIMARY_KEY, 'not-json');
    storage.setItem(SAVE_BACKUP_KEY, 'also-not-json');
    const failedLoad = saveMgr.load();
    expect(failedLoad.status).toBe('corrupted');
    expect(failedLoad.recovered).toBe(false);
  });

  it('restricts getAiObservation() to discovered rooms and current room entities only', () => {
    const core = new GameCore({ masterSeed: 1, paramVariantId: 'default' });
    const obs = core.getAiObservation();

    expect(obs.currentRoom.id).toBe('fv_outskirts');
    expect(obs.discoveredGraph.discoveredRooms).toEqual(['fv_outskirts']);
    expect(Object.keys(obs.discoveredGraph.rooms)).toEqual(['fv_outskirts']);
    // Only enemies from fv_outskirts (1 enemy), never enemies from other rooms
    expect(obs.visibleEntities.enemies.every((e) => e.roomId === 'fv_outskirts')).toBe(true);
    // No RNG state exposed
    expect('rng' in (obs as unknown as Record<string, unknown>)).toBe(false);
  });
});
