# Architecture — ASHEN OATH (灰烬誓约)

## 1. Strict Layer Separation

*ASHEN OATH* separates deterministic simulation from browser rendering, AI decision-making, and automated verification. Both the live Phaser 3 client and every headless Node.js runner execute the exact same `GameCore` class (`src/core/GameCore.ts`).

```
+-----------------------------------------------------------------------+
|  Presentation Layer (src/game/, src/main.ts)                          |
|  Phaser 3 (pixelArt, 960x540 FIT), Scenes, AudioManager (WAV),        |
|  KeyboardInputAdapter, BrowserStorage, Modals, Read-Only DebugBridge  |
+------------------------------+----------------------------------------+
                               | PlayerInput (60 Hz) / GameSnapshot / AiObservation
                               v
+-----------------------------------------------------------------------+
|  Deterministic Core (src/core/)                                       |
|  GameCore, PlayerFsm (13 states), EnemyAi, BossAi, collision,         |
|  SeededRng (master/environment/combat), WorldGraph (15 rooms),        |
|  SaveManager (v1 + checksum + .bak), DEFAULT_BALANCE_CONFIG           |
|  ** ZERO imports of phaser, window, document, localStorage, Math.random ** |
+------------------------------^----------------------------------------+
                               | AiObservation (strictly current room + discovered graph)
+------------------------------+----------------------------------------+
|  Autonomous AI Player (src/ai/)                                       |
|  ObservationAdapter, StrategicPlanner (A*), TacticalPlanner (BT/Util  |
|  + PolicyExperience), BossMcts (depth=4, rollouts=16),                |
|  ActionController, ReplayRecorder, aiPolicy SeededRng (isolated)      |
+------------------------------^----------------------------------------+
                               |
+------------------------------+----------------------------------------+
|  Verification & Analysis (src/analysis/, scripts/)                    |
|  MonteCarloRunner (worker_threads), AdversarialSuite,                 |
|  DesignInvariantChecker, DesignOracle, GameBalancer (read-only)       |
+-----------------------------------------------------------------------+
```

### Module Ownership & Isolation Rules

| Directory | Responsibility | Hard Isolation Guarantees |
|---|---|---|
| `src/core/` | Physics, AABB collision, 13-state `PlayerFsm`, 4 enemy AIs, 2 multi-phase Boss AIs, combat/parry/stamina, 15-room `WorldGraph`, `SaveManager`, event log, `GameSnapshot`, FNV-1a state hashing | Zero imports of `phaser`, DOM (`window`/`document`), `localStorage`, or `Math.random` |
| `src/game/` | `Phaser.Game` setup (`pixelArt: true`, `antialias: false`, `roundPixels: true`), 6 scenes (`Boot`, `Preload`, `MainMenu`, `Game`, `Hud`, `Ending`), `ASSET_MANIFEST`, local WAV `AudioManager`, `KeyboardInputAdapter`, `BrowserStorage`, UI modals, `TelemetryPanel` (`F9`), read-only `window.__ASHEN_OATH_DEBUG__` | Never mutates core state directly; only feeds `PlayerInput` into `GameCore.step(input)` |
| `src/ai/` | Restricted `ObservationAdapter`, `StrategicPlanner`, `TacticalPlanner`, `BossMcts`, `ActionController`, `ReplayRecorder`, 5 `PolicyConfig` profiles | Never imports `worldData` or `WorldGraph`; `aiPolicy` RNG is instantiated outside `GameCore` |
| `src/analysis/` | Parallel `MonteCarloRunner` (`node:worker_threads`), `AdversarialSuite`, `DesignInvariantChecker`, `DesignOracle`, read-only `GameBalancer` | Never mutates `DEFAULT_BALANCE_CONFIG` (`deepFreeze`) |

---

## 2. Deterministic Simulation Loop & Multi-Stream RNG

### Fixed Timestep & Tick Order

- Constants in `src/core/config/balance.ts`: `TICK_RATE = 60`, `FIXED_DT = 1 / 60`.
- In the browser (`GameScene`), frame delta is clamped to `Math.min(delta, 100)` ms and drained in exact `1 / 60` s steps; `KeyboardInputAdapter.sampleFrame()` latches edge-triggered `JustDown` presses on every RAF frame and `consumeStepInput()` delivers them to one `GameCore.step(input)` tick so no input is lost between RAF and 60 Hz ticks.
- Every `GameCore.step(input: PlayerInput)` executes in exact order:
  1. Increment `tick` (`tick += 1`) and clear the step event buffer.
  2. Step `PlayerFsm` + physics (`FIXED_DT`), tile/one-way platform collisions, coyote time (`6` ticks), jump buffer (`7` ticks), stamina regen, cooldowns, and invulnerability timers.
  3. Process interactions (`interactPressed` for checkpoints, shrines, lore tablets, NPCs, shortcut levers, relics), Shadow Veil / ability gates, hazard pits, and room exit transitions.
  4. Step active room enemies (sorted by `entity.id` ascending) and active boss AI (`EnemyAi`, `BossAi`).
  5. Resolve combat in deterministic order: player melee hitbox vs enemies/boss, then enemy melee, boss melee, and projectiles vs player hurtbox (honoring `Dodge`/`Shadow Dash` i-frames and `Block`/9-tick parry window).
  6. Run softlock watchdog (`checkSoftlockWatchdog`) checking room bounds (`y > room.height + 64`, `x < -32`, `x > room.width + 32`) and victory beat countdown (`victoryBeatTicks = 60` after Ashen King defeat).
  7. Return `{ tick, events, completed, gameOver }`.

### Four Independent Seeded PRNG Streams (`src/core/rng/SeededRng.ts`)

`SeededRng` implements Mulberry32 seeded via `splitMix32(fnvHash(masterSeed, streamName, paramVariantId))`:

| Stream | Owner | Snapshotted & Hashed in `GameCore`? | Purpose |
|---|---|---|---|
| `master` | `GameCore` | Yes | Run-level deterministic selection / tie-breaking |
| `environment` | `GameCore` | Yes | Ambient particles, flicker, flavor seeds |
| `combat` | `GameCore` | Yes | Enemy/boss attack pattern selection & projectile spreads |
| `aiPolicy` | `src/ai/policies.ts` | **No** (strictly isolated) | AI reaction delay roll, mistake timing, Boss MCTS rollouts |

Isolating `aiPolicy` outside `GameCore` guarantees that input-only replay (`scripts/verify-replay.ts`) without any AI planner reproduces the exact `expectedFinalHash` and `expectedEventSignature`.

---

## 3. Event Log, Snapshots, Replay & Save System

### Canonical Event Log (`src/core/types/events.ts`)

Every event carries a monotonic `seq`, `tick`, `type`, and typed `payload`.

- **11 Required Events**: `PLAYER_DIED`, `PLAYER_DAMAGED`, `BOSS_STARTED`, `BOSS_DEFEATED`, `ABILITY_UNLOCKED`, `ROOM_DISCOVERED`, `CHECKPOINT_ACTIVATED`, `PLAYER_SOFTLOCKED`, `PLAYER_HEALED`, `ENEMY_DEFEATED`, `GAME_COMPLETED`.
- **7 Optional Informational Events**: `SHORTCUT_UNLOCKED`, `LORE_READ`, `NPC_TALKED`, `SECRET_FOUND`, `RELIC_COLLECTED`, `STAMINA_DEPLETED`, `GUARD_BROKEN`.

### `GameSnapshot`, `getStateHash()`, & `ReplayData`

- `GameCore.getSnapshot()` / `loadSnapshot(snap)` serialize full simulation state (`version: 1`, `tick`, `eventSeq`, `masterSeed`, `paramVariantId`, progression arrays, `player`, `enemiesByRoom`, `activeBoss`, `projectiles`, `stats`, and `rng` states for `master`/`environment`/`combat`).
- `GameCore.getStateHash()` computes a deterministic FNV-1a hex digest (`fnv1aHex`) over canonical rounded state, active room entities, stats, and core RNG snapshots.
- `ReplayData` (`version: 1`) records `masterSeed`, `paramVariantId`, `balanceOverrides`, `initialStateHash`, `expectedFinalHash`, `expectedEventSignature` (`"${tick}:${type}"`), `totalTicks`, and run-length encoded `InputRun[]` (`{ mask, count }` packing all 13 `PlayerInput` booleans into a 13-bit integer).

### Checkpoint & Versioned Save System (`src/core/world/SaveManager.ts`)

- **Respawn Semantics**: Normal enemies respawn only on Checkpoint Respawn (after player death), never on ordinary room transitions. Checkpoint respawn restores HP, stamina, and heal flasks with `90` ticks of invulnerability while preserving abilities, defeated bosses, discovered rooms, unlocked shortcuts, relics, lore, and NPC interactions; interrupted active boss fights reset boss HP/phase and unseal arena doors.
- **Storage Envelope**:
  - Keys: `ashen_oath_save_v1` (primary) and `ashen_oath_save_v1_bak` (backup, rotated before each primary write).
  - Format: `{ schemaVersion: 1, savedAtIso, checksum, payload }` where `checksum = fnv1aHex(JSON.stringify(payload))`.
  - **Corruption Recovery**: `SaveManager.load()` validates JSON syntax, `schemaVersion === 1`, `payload.version === 1`, FNV-1a checksum match, valid `currentRoomId`, valid `lastCheckpointId`, finite positive vitals, and valid `tick`. If primary fails any check, `SaveManager` automatically restores from `ashen_oath_save_v1_bak` (`recovered: true`); if both fail, it returns `{ status: 'corrupted', recovered: false, reason }` safely without throwing.
  - Auto-save triggers on checkpoint activation, boss defeat, ability unlock, and room transitions; manual save is available in the Pause Menu.

---

## 4. World Graph (15 Rooms, 5 Regions) & 13-Step Critical Path

All rooms are defined in `src/core/world/worldData.ts` and validated for reachability in `src/core/world/WorldGraph.ts` (`TILE_SIZE = 32`).

| # | Room ID | Room Name | Region | Size (px) | Key Contents (Checkpoints, NPCs, Lore, Relics, Enemies, Bosses) | Exits, Gates & Shortcuts |
|---|---|---|---|---|---|---|
| 1 | `fv_outskirts` | Forgotten Outskirts | `forgotten_village` | `960 x 544` | `cp_village`, `lore_kingdom_fall`, 1x `hollow_soldier` | E -> `fv_crossroads` |
| 2 | `fv_crossroads` | Ash-Veiled Crossroads | `forgotten_village` | `1152 x 576` | `lore_ash_bell`, 2x `hollow_soldier`, 1x `grave_hound` | W -> `fv_outskirts`, E -> `ac_sanctuary`, UP (`ashen_leap`) -> `cc_secret_ossuary` |
| 3 | `ac_sanctuary` | Ashen Chapel Sanctuary | `ashen_chapel` | `1024 x 640` | **HUB**: `cp_chapel`, `npc_pilgrim_elara`, `lore_ashen_oath` | W -> `fv_crossroads`, E -> `cc_nave`, E-Lower (`shadow_dash`) -> `cat_descent`, E-Upper (`sc_castle_gate`) -> `ak_courtyard`, UP (`ashen_leap`) -> `ak_bridge` |
| 4 | `cc_nave` | Crimson Nave | `crimson_cathedral` | `1152 x 576` | `lore_crimson_schism`, 2x `hollow_soldier`, 1x `cursed_archer` | W -> `ac_sanctuary`, E -> `cc_cloister`, E-Upper (`sc_cathedral_gate`) -> `cc_belfry` |
| 5 | `cc_cloister` | Cloister of Sorrow | `crimson_cathedral` | `1280 x 640` | Upper rafters + lower hall: `cathedral_knight`, `cursed_archer`, `hollow_soldier` | W -> `cc_nave`, E -> `cc_belfry` |
| 6 | `cc_belfry` | Cathedral Belfry | `crimson_cathedral` | `1024 x 576` | `cp_cathedral`, `lever_sc_cathedral_gate`, `lore_paladin_vow`, `cathedral_knight` | W -> `cc_cloister`, W-Upper (`sc_cathedral_gate`) -> `cc_nave`, E -> `cc_boss_altar` |
| 7 | `cc_boss_altar` | Altar of the Crimson Paladin | `crimson_cathedral` | `960 x 544` | **BOSS 1**: `crimson_paladin` (grants `shadow_dash`) | W (`lockedDuringBoss`) -> `cc_belfry`, E (`shadow_dash`, `lockedDuringBoss`) -> `cc_secret_ossuary` |
| 8 | `cc_secret_ossuary` | Sanctum Ossuary *(Secret)* | `crimson_cathedral` | `832 x 512` | `relic_crimson_heart` (+20 Max HP), `lore_heresy`, `grave_hound` | W (`shadow_dash`) -> `cc_boss_altar`, W-High (`ashen_leap`) -> `fv_crossroads` |
| 9 | `cat_descent` | Catacombs Descent | `silent_catacombs` | `1024 x 640` | `cp_catacombs`, 2x `grave_hound`, `cursed_archer`, stepped shaft | UP-W (`shadow_dash`) -> `ac_sanctuary`, E -> `cat_ossuary` |
| 10 | `cat_ossuary` | Silent Ossuary | `silent_catacombs` | `1216 x 608` | 2x `hollow_soldier`, `grave_hound`, `hidden_alcove_cover` | W -> `cat_descent`, E -> `cat_shrine`, S (`hiddenPassage: true`) -> `cat_secret_vault` |
| 11 | `cat_secret_vault` | Vault of the First Ember *(Secret)* | `silent_catacombs` | `768 x 480` | `npc_ashen_scribe`, `lore_first_ember`, `relic_ember_flask` (+1 Heal Charge, +20 Max HP) | N -> `cat_ossuary` |
| 12 | `cat_shrine` | Shrine of Winged Ash | `silent_catacombs` | `960 x 576` | `shrine_ashen_leap` (grants `ashen_leap`), `lore_winged_ash`, `grave_hound`, `cathedral_knight` | W -> `cat_ossuary`, UP (`ashen_leap`, `oneWay`) -> `cat_descent` |
| 13 | `ak_bridge` | Shattered Citadel Bridge | `ashen_castle` | `1344 x 576` | `lore_ashen_king`, `352px` chasm hazard (`ak_bridge_chasm`), 2x `cursed_archer`, `cathedral_knight` | W -> `ac_sanctuary`, E -> `ak_courtyard` |
| 14 | `ak_courtyard` | Ashen Courtyard | `ashen_castle` | `1088 x 576` | `cp_castle`, `npc_hollow_knight`, `lore_oath_broken`, `lever_sc_castle_gate`, `cathedral_knight` | W -> `ak_bridge`, W-Upper (`sc_castle_gate`) -> `ac_sanctuary`, E -> `ak_throne` |
| 15 | `ak_throne` | Throne of the Ashen King | `ashen_castle` | `1088 x 576` | **BOSS 2 (Final)**: `ashen_king` (`GAME_COMPLETED`) | W (`lockedDuringBoss`) -> `ak_courtyard` |

### 13-Step Critical Path

1. New Game (`fv_outskirts`) -> 2. `fv_crossroads` -> 3. `ac_sanctuary` (Chapel Hub) -> 4. `cc_nave` -> `cc_cloister` -> `cc_belfry` -> `cc_boss_altar` -> 5. Defeat `crimson_paladin` -> 6. Unlock `shadow_dash` -> 7. Backtrack to `ac_sanctuary` & enter Shadow Veil into `cat_descent` -> `cat_ossuary` -> `cat_shrine` -> 8. Unlock `ashen_leap` -> 9. Ascend `cat_shrine` -> `cat_descent` -> `ac_sanctuary` upper tower -> 10. Cross `ak_bridge` (352 px chasm requiring `ashen_leap` + air `shadow_dash`) to `ak_courtyard` -> 11. Enter `ak_throne` (`BOSS_STARTED: ashen_king`) -> 12. Defeat `ashen_king` (`BOSS_DEFEATED`) -> 13. `GAME_COMPLETED` (`normal` or `true_ember`).

---

## 5. Subpath Deployment & Read-Only Browser Bridges

- **Vite Base Path (`vite.config.ts`)**: Uses `base: process.env.VITE_BASE_PATH ?? './'` with `index.html` referencing `./src/main.ts` (zero hardcoded root `/assets/` paths).
- **Subpath Build (`scripts/build-subpath.mjs`)**: Runs `tsc --noEmit` and `vite build` with `VITE_BASE_PATH=/ashen-oath/` cross-platform on Windows and Linux.
- **Asset URL Helper (`src/game/utils/assetUrl.ts`)**: `resolveAssetUrl(relativePath)` normalizes `import.meta.env.BASE_URL` and prepends it to every `ASSET_MANIFEST` asset path loaded in `PreloadScene`.
- **Audio Architecture (`src/game/audio/AudioManager.ts`)**: Loads 14 local 22,050 Hz 16-bit PCM WAV files (`bgm_menu`, `bgm_explore`, `bgm_boss`, and 11 `sfx_*`), unlocks WebAudio cleanly on first user gesture, and modulates `bgm_explore` playback rate subtly per region while honoring volume sliders and mute/pause state.
- **Read-Only Debug & QA Bridges**:
  - `TelemetryPanel` (`F9` or `` ` `` in `HudScene`) displays live read-only telemetry (`sceneKey`, `fps`, `tick`, `seed`, `roomId`, `checkpointId`, `playerState`, `x/y`, `hp`, `stamina`, `healCharges`, `bossActive`, `abilities`, `deaths`, `staminaDepletions`, `guardBreaks`, `assetsLoadedCount`).
  - `window.__ASHEN_OATH_DEBUG__` (`src/game/utils/debugBridge.ts`) is `Object.freeze`-protected and exposes strictly `getTelemetry()` and `getAiObservation()` — zero state setters, teleportation, or cheat functions.
