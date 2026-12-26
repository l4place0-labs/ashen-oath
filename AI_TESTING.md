# AI Player & Verification Architecture — ASHEN OATH

## 1. Restricted Observation Boundary (`ObservationAdapter`)

Autonomous AI agents (`src/ai/`) operate under strict fog-of-war isolation — they perceive only what a human player can see in the current room and rooms already visited:

- **`GameCore.getAiObservation()` (`AiObservation`)** returns ONLY:
  - `tick` and `self` (position, velocity, HP, stamina, heal charges, FSM state, grounded/air flags, cooldowns, invulnTicks, unlocked abilities).
  - `currentRoom` (platforms, exits, checkpoints, levers, shrines, uncollected relics, NPCs, lore tablets, boss spawn, and hazard pits in the **active room only**).
  - `visibleEntities` (living enemies, active boss, and projectiles in `currentRoom` only).
  - `discoveredGraph` (only rooms in `discoveredRooms`, plus `unlockedShortcuts`, `defeatedBosses`, `collectedRelics`, `loreReadIds`, `lastCheckpointId`, and `bossFightActive`).
- **Explicit Exclusions**: Undiscovered room layouts, enemies in unvisited rooms, uncollected off-screen secrets, and all `GameCore` RNG states (`master`, `environment`, `combat`) are omitted.
- **Enforced by `tests/unit/ai-observation.test.ts`**:
  - Scans every file in `src/ai/` to assert zero imports of `worldData` or `WorldGraph`.
  - Verifies `JSON.stringify(obs)` contains no `masterRng`, `combatRng`, `envRng`, or unvisited room/boss identifiers (`ak_throne`, `cc_boss_altar`, `cat_secret_vault`, `ashen_king`, `crimson_paladin`).
  - Verifies `ObservationAdapter` clears delayed entity buffers on room transitions so stale entities never leak across rooms.

---

## 2. Hierarchical AI Architecture

```
AiObservation (live + optional Novice delayed buffer)
       │
       ▼
ObservationAdapter ──► AiMemory (discoveredRooms, observedBlockedGates, unvisitedKnownExits)
       │
       ▼
StrategicPlanner   ──► A* over discovered room graph + backtrack re-routing on ability unlock
       │               + intra-room surface graph (walk/jump/double_jump/chasm_jump_dash/drop)
       ▼
TacticalPlanner    ──► Behavior Tree selector + Utility scoring + PolicyExperience weights
       │               + BossMcts (depth=4, rollouts=16, aiPolicy RNG) ONLY during boss fights
       ▼
ActionController   ──► Frame-legal multi-tick PlayerInput + anti-stuck recovery
       │
       ▼
GameCore.step(input) ──► ReplayRecorder (13-bit RLE InputRun[])
```

### Layer Details

1. **Strategic Planner (`src/ai/StrategicPlanner.ts`)**:
   - Maintains `AiMemory` of discovered rooms, observed ability/shortcut gates (`observedBlockedGates`), and `unvisitedKnownExits`.
   - When `shadow_dash` or `ashen_leap` is unlocked, previously recorded blocked gates become passable and A* (`findDiscoveredRoomPath`) automatically triggers backtrack re-routing toward newly reachable regions.
   - Builds an intra-room navigation graph over walkable surfaces (`walk`, `jump`, `double_jump`, `chasm_jump_dash`, `shadow_dash`, `drop_through`).
2. **Tactical Planner & Online Experience (`src/ai/TacticalPlanner.ts`)**:
   - Behavior Tree priority selector:
     1. Active Boss Combat (`decideBossCombat` via `BossMcts`)
     2. Urgent Projectile Evasion (`arrow` dodge/jump)
     3. Out-of-boss Healing (`healThreshold` adjusted by `healUrgencyWeight`)
     4. Normal Enemy Combat (engage or skip based on `skipOptionalEnemies`)
     5. Room Interactions (`shrine`, `relic`, `lever`, `checkpoint`, `lore`, `npc`)
     6. Intra-room Navigation toward strategic exit
   - `PolicyExperience` updates 5 bounded weights (`[0.65, 1.45]`) online from `GameEvent` outcomes (`PLAYER_DAMAGED`, `PLAYER_DIED`, `STAMINA_DEPLETED`, `GUARD_BROKEN`, `ENEMY_DEFEATED`, `BOSS_DEFEATED`, and attack hit/whiff tracking): `aggroWeight`, `dodgeWeight`, `parryWeight`, `healUrgencyWeight`, and `cautionWeight`.
3. **Boss MCTS (`src/ai/BossMcts.ts`)**:
   - Parameters: `MAX_DEPTH = 4`, `ROLLOUTS = 16`, UCB1 exploration, seeded strictly from the isolated `aiPolicy` `SeededRng` stream.
   - **Never runs on every traversal frame**: `TacticalPlanner` invokes `BossMcts.chooseAction` strictly inside active boss encounters on boss state transitions or periodic decision cadences (`mctsInvocations === 0` outside boss rooms, verified in `tests/unit/ai-observation.test.ts`).
   - Evaluates 9 legal boss combat actions (`approach`, `retreat`, `light_attack`, `heavy_attack`, `dodge_through`, `dodge_away`, `block_parry`, `jump_evade`, `heal`) against incoming `blood_orb`, `cinder_wave`, `shockwave`, and `ember_spear` hazards.
4. **Action Controller & Replay Recorder (`src/ai/ActionController.ts`)**:
   - Translates `TacticalIntent` into frame-accurate `PlayerInput` sequences (jump hold duration, timed double-jump apex, `ak_bridge` 352 px `chasm_jump_dash` timing, one-way platform drop-through, facing alignment before `Block`, and anti-stuck ledge hop after `> 50` stalled navigation ticks).
   - `ReplayRecorder` run-length encodes every tick's 13-bit `PlayerInput` mask (`InputRun[]`).

---

## 3. Five AI Policy Profiles (`src/ai/policies.ts`)

| Parameter | `Conservative` | `Aggressive` | `Explorer` | `Speedrunner` | `Novice` |
|---|---|---|---|---|---|
| `healThreshold` | `0.55` | `0.30` | `0.48` | `0.45` | `0.48` |
| `bossHealThreshold` | `0.58` | `0.45` | `0.52` | `0.56` | `0.60` |
| `preferHeavyRatio` | `0.15` | `0.62` | `0.38` | `0.56` | `0.36` |
| `blockPreference` | `0.65` | `0.15` | `0.42` | `0.15` | `0.28` |
| `parryAttemptRate` | `0.72` | `0.25` | `0.55` | `0.35` | `0.20` |
| `dodgePreference` | `0.85` | `0.80` | `0.80` | `0.92` | `0.82` |
| `dodgeTimingOffset` (ticks) | `0` | `0` | `0` | `0` | `-13` |
| `aggressionBias` | `0.42` | `0.88` | `0.62` | `0.90` | `0.72` |
| `skipOptionalEnemies` | `false` | `false` | `false` | `true` | `false` |
| `exploreSecretsAndLore` | `false` | `false` | `true` | `false` | `false` |
| `activateCheckpoints` | `true` | `true` | `true` | `false` *(on-path hubs only)* | `true` |
| `pullShortcuts` | `true` | `false` | `true` | `false` | `false` |
| `reactionDelayMin..Max` (ticks) | `0..0` | `0..0` | `0..0` | `0..0` | `10..15` |
| `mistakeRate` | `0` | `0` | `0` | `0` | `0.04` |
| `minStaminaReserve` | `24` | `14` | `20` | `14` | `14` |

- **Behavioral Separation**:
  - `Conservative` prioritizes survival, `Block`/parry (`0.65`/`0.72`), high heal thresholds, and light-attack stamina discipline (`minStaminaReserve: 24`).
  - `Aggressive` commits to `HeavyAttack` (`0.62`), high aggression (`0.88`), and low heal thresholds (`0.30`).
  - `Explorer` enables `exploreSecretsAndLore: true`, clearing all 15 rooms, secret passages, both relics, all 10 lore tablets, NPCs, and shortcuts before entering `ak_throne` to trigger the `true_ember` ending.
  - `Speedrunner` bypasses optional encounters (`skipOptionalEnemies: true`), uses Shadow Dash traversal bursts, and takes the shortest critical path (`13` rooms).
  - `Novice` simulates human-like reaction lag (`10..15` ticks via `ObservationAdapter` delay buffer), early/mistimed reaction offsets, and a `4%` tactical mistake rate (greedy swings / suboptimal spacing) — never pure random button mashing.

---

## 4. Canonical 13-Step Walkthrough & 5-Policy Comparison (Seed 1001)

Data verified directly from `reports/policy-comparison.json` (`masterSeed: 1001`, `paramVariantId: "default"`):

### Canonical 13-Step Event Chain (`Speedrunner`, Seed `1001`)

| Step | Milestone | Tick | Time (`s`) |
|---|---|---|---|
| 1 | New Game (`fv_outskirts`) | `0` | `0.00` |
| 2 | Discover `fv_crossroads` | `284` | `4.73` |
| 3 | Discover `ac_sanctuary` | `710` | `11.83` |
| 4 | Traverse Cathedral (`cc_nave -> cc_cloister -> cc_belfry -> cc_boss_altar`) | `2364` | `39.40` |
| 5 | Defeat Crimson Paladin (`BOSS_DEFEATED`) | `4222` | `70.37` |
| 6 | Unlock `shadow_dash` (`ABILITY_UNLOCKED`) | `4222` | `70.37` |
| 7 | Backtrack & descend into `cat_descent` | `5878` | `97.97` |
| 8 | Unlock `ashen_leap` at `cat_shrine` | `7533` | `125.55` |
| 9 | Ascend back to `ac_sanctuary` & reach `ak_bridge` | `8027` | `133.78` |
| 10 | Cross `ak_bridge` (352 px chasm) to `ak_courtyard` | `8924` | `148.73` |
| 11 | Enter `ak_throne` (`BOSS_STARTED: ashen_king`) | `9213` | `153.55` |
| 12 | Defeat Ashen King (`BOSS_DEFEATED`) | `12678` | `211.30` |
| 13 | Trigger `GAME_COMPLETED` ending (`normal`) | `12738` | `212.30` |

### 5-Policy Comparison Table (Seed `1001`, `default`)

| Policy | Completed | Ending | Duration (Ticks / s) | Deaths | Rooms | Relics | Lore | Shortcuts | Damage Taken | Damage Dealt | Heals | Enemies Defeated | MCTS Calls | Paladin TTK | Ashen King TTK | Final Hash |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `Conservative` | Yes | `normal` | `12,185` (`203.08s`) | `0` | `14/15` | `1` | `0` | `2` | `104` | `3,014` | `1` | `25` | `235` | `1,466` (`24.43s`) | `2,750` (`45.83s`) | `d868d4b4` |
| `Aggressive` | Yes | `normal` | `12,528` (`208.80s`) | `0` | `14/15` | `0` | `0` | `0` | `140` | `3,188` | `1` | `26` | `264` | `1,498` (`24.97s`) | `3,457` (`57.62s`) | `c0f5834c` |
| `Explorer` | Yes | `true_ember` | `12,906` (`215.10s`) | `0` | `15/15` | `2` | `10` | `2` | `38` | `2,956` | `0` | `24` | `213` | `1,285` (`21.42s`) | `2,569` (`42.82s`) | `a20b6894` |
| `Speedrunner` | Yes | `normal` | `12,738` (`212.30s`) | `0` | `13/15` | `0` | `0` | `0` | `290` | `2,674` | `4` | `17` | `285` | `1,858` (`30.97s`) | `3,465` (`57.75s`) | `5203c15d` |
| `Novice` | Yes | `normal` | `20,491` (`341.52s`) | `2` | `14/15` | `0` | `0` | `0` | `874` | `4,090` | `11` | `26` | `638` | `1,170` (`19.50s`) | `5,144` (`85.73s`) | `45918e71` |

*(Note: In Seed `1001`, `Novice` also landed `2` parries, took `874` damage, died `2` times, and consumed `11` heals before clearing at `341.52s`, whereas `Explorer` uncovered all `15/15` rooms, `2/2` relics, and `10/10` lore tablets to achieve `true_ember`.)*

---

## 5. Bit-Exact Input-Only Replay Proof (`reports/canonical-replay.json`)

Running `npm run sim:replay` (`scripts/verify-replay.ts`) instantiates a bare `GameCore` with zero AI planners and feeds only the `1,061` run-length encoded `InputRun` entries from `reports/canonical-replay.json`:

- **Policy / Seed / Variant**: `Speedrunner` / `1001` / `default`
- **Total Ticks**: `12,738 / 12,738`
- **Initial State Hash**: `ec9f67c7` (100% match)
- **Final State Hash**: `5203c15d` (100% match)
- **Event Signature**: `58 / 58` events matched bit-for-bit (`212:ENEMY_DEFEATED` through `12738:GAME_COMPLETED`)
