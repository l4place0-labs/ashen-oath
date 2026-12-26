import { describe, expect, it } from 'vitest';
import {
  ALL_ROOM_IDS,
  DEFAULT_BALANCE_CONFIG,
  EMPTY_INPUT,
  GameCore,
  rectsOverlap,
  ROOM_DATA,
  WorldGraph,
  type AbilityId,
  type ShortcutId,
} from '../../src/core/index.js';

describe('World Graph, 15 Rooms & Physical Reachability', () => {
  it('defines all 15 rooms, 5 regions, 5 checkpoints, 3 NPCs, >= 6 lore tablets, 2 relics, and 2 bosses', () => {
    expect(ALL_ROOM_IDS).toHaveLength(15);

    const regions = new Set<string>();
    let checkpointCount = 0;
    let npcCount = 0;
    let loreCount = 0;
    let relicCount = 0;
    let bossCount = 0;

    for (const id of ALL_ROOM_IDS) {
      const room = ROOM_DATA[id];
      regions.add(room.region);
      checkpointCount += room.checkpoints.length;
      npcCount += room.npcs.length;
      loreCount += room.loreTablets.length;
      relicCount += room.relics.length;
      if (room.boss) bossCount += 1;
    }

    expect(regions.size).toBe(5);
    expect(checkpointCount).toBe(5);
    expect(npcCount).toBe(3);
    expect(loreCount).toBeGreaterThanOrEqual(6);
    expect(relicCount).toBe(2);
    expect(bossCount).toBe(2);
  });

  it('enforces progression gates and reaches all 15 rooms when abilities are unlocked', () => {
    const noAbilities = {
      abilities: new Set<AbilityId>(),
      unlockedShortcuts: new Set<ShortcutId>(),
    };
    const reach0 = WorldGraph.getReachableRooms('fv_outskirts', noAbilities);
    expect(reach0.has('cc_boss_altar')).toBe(true);
    expect(reach0.has('cat_descent')).toBe(false);
    expect(reach0.has('ak_bridge')).toBe(false);
    expect(reach0.has('ak_throne')).toBe(false);

    const withDash = {
      abilities: new Set<AbilityId>(['shadow_dash']),
      unlockedShortcuts: new Set<ShortcutId>(),
    };
    const reach1 = WorldGraph.getReachableRooms('fv_outskirts', withDash);
    expect(reach1.has('cc_secret_ossuary')).toBe(true);
    expect(reach1.has('cat_descent')).toBe(true);
    expect(reach1.has('cat_ossuary')).toBe(true);
    expect(reach1.has('cat_secret_vault')).toBe(true);
    expect(reach1.has('cat_shrine')).toBe(true);
    expect(reach1.has('ak_bridge')).toBe(false);

    const withBoth = {
      abilities: new Set<AbilityId>(['shadow_dash', 'ashen_leap']),
      unlockedShortcuts: new Set<ShortcutId>(),
    };
    const reach2 = WorldGraph.getReachableRooms('fv_outskirts', withBoth);
    expect(reach2.size).toBe(15);
    for (const id of ALL_ROOM_IDS) {
      expect(reach2.has(id)).toBe(true);
    }
  });

  it('verifies ak_bridge 352px chasm requires ashen_leap + air shadow_dash physically', () => {
    // Attempt 1: only ashen_leap (double jump, no shadow_dash) -> cannot cross 352px chasm
    const coreNoDash = new GameCore({
      masterSeed: 101,
      paramVariantId: 'default',
      startingRoomId: 'ak_bridge',
    });
    const snapNoDash = coreNoDash.getSnapshot();
    snapNoDash.player.abilities = ['ashen_leap'];
    snapNoDash.player.x = 415; // right near ledge x=448
    snapNoDash.player.y = 512 - snapNoDash.player.h;
    coreNoDash.loadSnapshot(snapNoDash);

    let crossedWithoutDash = false;
    for (let t = 0; t < 110; t += 1) {
      coreNoDash.step({
        ...EMPTY_INPUT,
        right: true,
        jumpPressed: t === 1 || t === 28,
        jumpHeld: (t >= 1 && t < 24) || (t >= 28 && t < 55),
      });
      const obs = coreNoDash.getAiObservation();
      if (obs.self.x >= 796 && obs.self.grounded) {
        crossedWithoutDash = true;
      }
    }
    expect(crossedWithoutDash).toBe(false);

    // Attempt 2: ashen_leap + air shadow_dash -> cleanly lands on right deck (x >= 800)
    const coreBoth = new GameCore({
      masterSeed: 101,
      paramVariantId: 'default',
      startingRoomId: 'ak_bridge',
    });
    const snapBoth = coreBoth.getSnapshot();
    snapBoth.player.abilities = ['shadow_dash', 'ashen_leap'];
    snapBoth.player.x = 420;
    snapBoth.player.y = 512 - snapBoth.player.h;
    coreBoth.loadSnapshot(snapBoth);

    let landedOnRightDeck = false;
    for (let t = 0; t < 110; t += 1) {
      coreBoth.step({
        ...EMPTY_INPUT,
        right: true,
        jumpPressed: t === 1 || t === 26,
        jumpHeld: (t >= 1 && t < 24) || (t >= 26 && t < 58),
        abilityPressed: t === 52,
      });
      const obs = coreBoth.getAiObservation();
      if (obs.self.x >= 800 && obs.self.grounded) {
        landedOnRightDeck = true;
        break;
      }
    }
    expect(landedOnRightDeck).toBe(true);
  });

  it('verifies cat_descent stepped ledges are climbable back to ac_sanctuary without ashen_leap', () => {
    const descent = ROOM_DATA.cat_descent;
    const ledges = descent.platforms
      .filter((p) => p.id.startsWith('p_shaft_') || p.id === 'p_top_entry' || p.id === 'floor')
      .map((p) => p.y)
      .sort((a, b) => b - a); // bottom to top

    for (let i = 1; i < ledges.length; i += 1) {
      const stepHeight = ledges[i - 1]! - ledges[i]!;
      expect(stepHeight).toBeLessThanOrEqual(96);
    }
  });

  it('supports false-floor drop-through in cat_ossuary to reach cat_secret_vault and return', () => {
    const core = new GameCore({
      masterSeed: 77,
      paramVariantId: 'default',
      startingRoomId: 'cat_ossuary',
    });
    const snap = core.getSnapshot();
    snap.player.x = 610;
    snap.player.y = 544 - snap.player.h;
    core.loadSnapshot(snap);

    // Normal walking across false floor does NOT drop into secret vault
    for (let t = 0; t < 15; t += 1) {
      core.step({ ...EMPTY_INPUT, right: true });
    }
    expect(core.getCurrentRoom().id).toBe('cat_ossuary');

    // Reposition over false floor and press down + jumpPressed
    const snap2 = core.getSnapshot();
    snap2.player.x = 610;
    snap2.player.y = 544 - snap2.player.h;
    snap2.player.vx = 0;
    snap2.player.vy = 0;
    snap2.player.grounded = true;
    core.loadSnapshot(snap2);

    let enteredVault = false;
    for (let t = 0; t < 25; t += 1) {
      core.step({
        ...EMPTY_INPUT,
        down: t === 0,
        jumpPressed: t === 0,
      });
      if (core.getCurrentRoom().id === 'cat_secret_vault') {
        enteredVault = true;
        break;
      }
    }
    expect(enteredVault).toBe(true);

    // Walk slightly left onto N exit (x=336..432) -> returns to cat_ossuary
    for (let t = 0; t < 20; t += 1) {
      core.step({ ...EMPTY_INPUT, left: true });
      if (core.getCurrentRoom().id === 'cat_ossuary') break;
    }
    expect(core.getCurrentRoom().id).toBe('cat_ossuary');
  });

  it('ensures every exit spawn across all 15 rooms is supported and free of solid/shadowGate/exit overlaps', () => {
    const pw = DEFAULT_BALANCE_CONFIG.player.width;
    const ph = DEFAULT_BALANCE_CONFIG.player.height;

    for (const roomId of ALL_ROOM_IDS) {
      const room = ROOM_DATA[roomId];
      for (const exit of room.exits) {
        const targetRoom = ROOM_DATA[exit.targetRoomId];
        const spawnRect = {
          x: exit.spawnX - pw * 0.5,
          y: exit.spawnY - ph,
          w: pw,
          h: ph,
        };
        expect(spawnRect.x, `${roomId}.${exit.id} x >= 0`).toBeGreaterThanOrEqual(0);
        expect(
          spawnRect.x + spawnRect.w,
          `${roomId}.${exit.id} x+w <= width`,
        ).toBeLessThanOrEqual(targetRoom.width);

        let hasGroundSupport = false;
        for (const plat of targetRoom.platforms) {
          if (plat.hiddenWall) continue;
          if (
            !plat.shadowGate &&
            plat.y === exit.spawnY &&
            spawnRect.x + spawnRect.w > plat.x &&
            spawnRect.x < plat.x + plat.w
          ) {
            hasGroundSupport = true;
          }
          if (plat.oneWay) continue;
          expect(
            rectsOverlap(spawnRect, plat),
            `Exit ${roomId}.${exit.id} spawn overlaps ${targetRoom.id}.${plat.id}`,
          ).toBe(false);
        }
        expect(
          hasGroundSupport,
          `Exit ${roomId}.${exit.id} spawn lacks ground support at y=${exit.spawnY} in ${targetRoom.id}`,
        ).toBe(true);

        for (const targetExit of targetRoom.exits) {
          expect(
            rectsOverlap(spawnRect, targetExit),
            `Exit ${roomId}.${exit.id} spawn overlaps exit ${targetRoom.id}.${targetExit.id}`,
          ).toBe(false);
        }
      }
    }
  });

  it('does not emit false PLAYER_SOFTLOCKED when dying in ak_bridge_chasm hazard pit', () => {
    const core = new GameCore({
      masterSeed: 6174,
      paramVariantId: 'default',
      startingRoomId: 'ak_bridge',
    });
    const snap = core.getSnapshot();
    snap.lastCheckpointId = 'cp_chapel';
    snap.player.hp = 15; // <= chasm damage (22)
    snap.player.x = 560; // over chasm [448..800]
    snap.player.y = 530 - snap.player.h;
    snap.player.grounded = false;
    core.loadSnapshot(snap);

    const events: string[] = [];
    for (let t = 0; t < 120; t += 1) {
      const res = core.step(EMPTY_INPUT);
      for (const ev of res.events) {
        events.push(ev.type);
      }
      const obs = core.getAiObservation();
      expect(obs.self.y).toBeLessThanOrEqual(obs.currentRoom.height);
    }

    expect(events).toContain('PLAYER_DIED');
    expect(events).not.toContain('PLAYER_SOFTLOCKED');
    // Respawned cleanly at lastCheckpointId (cp_chapel -> ac_sanctuary)
    expect(core.getCurrentRoom().id).toBe('ac_sanctuary');
    expect(core.getAiObservation().self.state).toBe('Idle');
    expect(core.getAiObservation().self.hp).toBe(core.getAiObservation().self.maxHp);
  });
});
