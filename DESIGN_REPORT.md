# Design & Balance Report — ASHEN OATH (灰烬誓约)

## 1. Design Goals & Core Combat Architecture

*ASHEN OATH* is tuned as a readable, deliberate 2D Metroidvania Soulslike where encounters reward telegraph recognition, stamina discipline, spacing, and ability-gated backtracking rather than button mashing or stat bloat.

### Player FSM & Frame Data (`src/core/config/balance.ts`)

All simulation constants live in a deeply frozen `DEFAULT_BALANCE_CONFIG` (`60 Hz` fixed timestep, `FIXED_DT = 1/60`, `TILE_SIZE = 32 px`).

- **13-State Player FSM (`PlayerState`)**: `Idle`, `Run`, `Jump`, `Fall`, `Land`, `LightAttack`, `HeavyAttack`, `Dodge`, `Block`, `Hit`, `Death`, `Heal`, `AbilityAction`. Attacking locks movement; `Death` blocks all actions until `respawnAtCheckpoint()`.
- **Physics & Platforming**: `gravity: 1100`, `maxFallSpeed: 640`, `runSpeed: 210`, `jumpVelocity: -495`, `doubleJumpVelocity: -465`, `coyoteTicks: 6`, `jumpBufferTicks: 7`.
- **Player Vitals**: `maxHp: 120`, `maxStamina: 100`, `staminaRegenPerSec: 38` (`14/s` while blocking, `24`-tick regen delay), `baseHealCharges: 3` (`healAmount: 48` applied at tick `22` of `34`-tick heal animation; interrupted early without consuming a charge), `hitInvulnTicks: 24`, `respawnInvulnTicks: 90`.
- **Combat Frame Windows**:
  - **Light Attack**: `24` dmg, `14` stamina, `5` startup / `6` active / `9` recovery ticks, `16` stagger, `56x40` hitbox.
  - **Heavy Attack**: `50` dmg, `28` stamina, `14` startup / `7` active / `17` recovery ticks, `45` stagger, `70x48` hitbox.
  - **Dodge Roll**: `20` stamina, `20` ticks total, i-frames `2..13`, `340 px/s`, `8`-tick cooldown.
  - **Shadow Dash (`AbilityAction`)**: `18` stamina, `14` ticks total (`vy = 0`), i-frames `0..12`, `580 px/s`, `36`-tick cooldown, max 1 airborne use per grounded reset.
  - **Block & Parry**: Grounded-only, `75%` damage mitigation, `18` stamina per blocked hit; first `9` ticks trigger **Parry** (`100%` mitigation, `+15` stamina refund, `48`-tick melee attacker stagger). Blocking with `< 18` stamina triggers **Guard Break** (`75%` damage taken, `36`-tick `Hit` stun, `GUARD_BROKEN` emitted).

### Enemies & Multi-Phase Boss Design

| Entity | Role | Max HP | Key Attacks & Counterplay |
|---|---|---|---|
| `hollow_soldier` | Village / Nave infantry | `55` | Sword slash (`20` telegraph / `6` active / `24` recovery), `16` dmg, `220 px` aggro |
| `cursed_archer` | Ranged suppressor | `42` | Crimson bolt (`28` telegraph / `30` recovery), `14` dmg, kites at `< 110 px` |
| `grave_hound` | Fast rushdown beast | `48` | High-speed lunge (`18` telegraph / `14` active / `32` recovery), `18` dmg |
| `cathedral_knight` | Armored halberd sentinel | `115` | `40` poise, 2-hit sweep / heavy slam (`24` telegraph / `34` recovery), `24` dmg |
| **Crimson Paladin** | Boss 1 (`cc_boss_altar`) | `420` | Phase 2 at `<= 55%` HP (`45`-tick transition). Attacks: `crimson_cleave` (`24`), `sanctified_lunge` (`26`), `blood_orb_volley` (`18`), Phase 2 `plunge_shockwave` (`28`) & `combo_cleave` (`28`) |
| **Ashen King** | Final Boss (`ak_throne`) | `640` | Phase 2 at `<= 50%` HP (`55`-tick transition). Attacks: `royal_greatsword_arc` (`28`), `cinder_wave` (`22`), `ash_step_thrust` (`26`), Phase 2 `ember_rain` (`24`), `twin_oath_combo`, `cinder_nova` (`30`) |

- **Anti-Safespot & Anti-Stunlock Rules**: Both boss arenas clamp boss coordinates strictly within `[arenaMinX, arenaMaxX]` (`[48, 912]` and `[48, 1040]`) and seal exits (`lockedDuringBoss: true`). Camping edges/elevated angles for `> 90` ticks (`antiSafespotTicks`) forces ranged/gap-closing punish patterns (`blood_orb_volley`/`plunge_shockwave` or `ash_step_thrust`/`ember_rain`), while `staggerCooldownTicks: 90` and `cinder_nova` (`consecutiveStaggerHits >= 3`) prevent infinite stunlock. Defeating a boss clears all active projectiles immediately, unseals doors, and grants `60` ticks of post-victory invulnerability.

### Progression, Backtracking & Dual Endings

- **Critical Gate Progression**: Crimson Cathedral -> defeat Crimson Paladin -> `shadow_dash` -> backtrack through `ac_sanctuary` Shadow Veil -> Silent Catacombs -> `cat_shrine` -> `ashen_leap` -> ascend to `ac_sanctuary` upper tower -> cross 352 px `ak_bridge` chasm (`ashen_leap` + air `shadow_dash`) -> `ak_courtyard` -> `ak_throne`.
- **Two Endings**:
  - `normal` (*The Extinguished Vigil*): Defeat Ashen King.
  - `true_ember` (*Oath of the First Ember*): Defeat Ashen King with both secret relics (`relic_crimson_heart` in `cc_secret_ossuary` + `relic_ember_flask` in `cat_secret_vault`) and `>= 6` lore tablets read.

---

## 2. 1,200-Run Monte Carlo & Design Oracle Evaluation

All metrics below come directly from `reports/monte-carlo-report.json` and `reports/design-oracle.json` (`1,200` runs executed across `4` worker threads in `146.30s`, `baseSeed = 1000`, `maxTicks = 42,000` / `700s`).

- **Sample Composition**: `960` standard / single-perturbation runs (`default`, `enemy_hp_plus_15`, `enemy_dmg_plus_15`, `stamina_tight`, `boss_fast_telegraph`, `low_heal_2`) + `240` combined extreme stress runs (`stress_extreme`, `stress_boss_rush`).
- **Aggregate Outcomes**: `974 / 1,200` completed (`81.17%`), `0` softlocks (`0%`), `226` timeouts (`18.83%`), `240` `true_ember` endings, `734` `normal` endings.

### All 12 Design Oracle Core Metrics

| # | Metric | `n` | Mean | Median | P10 | P90 | Min | Max | StdDev | 95% CI |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Completion Rate (%) | `1200` | `81.17%` | `100%` | `0%` | `100%` | `0%` | `100%` | `39.11` | `[78.86%, 83.28%]` |
| 2a | Playthrough Duration (Completed, s) | `974` | `261.66s` | `232.09s` | `199.68s` | `361.13s` | `167.13s` | `664.02s` | `83.56` | `[256.41s, 266.90s]` |
| 2b | Playthrough Duration (All incl. timeouts, s) | `1200` | `344.21s` | `243.79s` | `202.03s` | `700.00s` | `167.13s` | `700.00s` | `187.25` | `[333.62s, 354.81s]` |
| 3 | Deaths per Run | `1200` | `3.43` | `0` | `0` | `15` | `0` | `37` | `7.08` | `[3.03, 3.83]` |
| 4 | Rooms Discovered (count / %) | `1200` | `13.92` (`92.78%`) | `14` (`93.33%`) | `13` (`86.67%`) | `15` (`100%`) | `7` (`46.67%`) | `15` (`100%`) | `1.02` (`6.82%`) | `[13.86, 13.98]` (`[92.40%, 93.17%]`) |
| 5 | Total Damage Taken | `1200` | `1143.51` | `371` | `178` | `4048.8` | `38` | `8107` | `1694.3` | `[1047.65, 1239.38]` |
| 6 | Heal Charges Used | `1200` | `11.98` | `5` | `1` | `42` | `0` | `77` | `16.84` | `[11.02, 12.93]` |
| 7a | Stamina Depletions | `1200` | `2.82` | `0` | `0` | `12` | `0` | `62` | `8.07` | `[2.36, 3.27]` |
| 7b | Guard Breaks | `1200` | `0` | `0` | `0` | `0` | `0` | `0` | `0` | `[0, 0]` |
| 8 | Crimson Paladin TTK (s) | `1184` | `23.87s` | `23.17s` | `16.97s` | `30.98s` | `11.60s` | `50.23s` | `5.93` | `[23.53s, 24.21s]` |
| 9 | Ashen King TTK (s) | `974` | `70.24s` | `65.38s` | `49.98s` | `98.67s` | `28.28s` | `158.88s` | `20.24` | `[68.97s, 71.51s]` |
| 10a | `shadow_dash` Unlock Time (s) | `1184` | `70.16s` | `66.53s` | `57.91s` | `84.81s` | `49.65s` | `649.52s` | `21.61` | `[68.93s, 71.39s]` |
| 10b | `ashen_leap` Unlock Time (s) | `1183` | `124.75s` | `120.92s` | `111.35s` | `142.54s` | `104.05s` | `264.97s` | `15.04` | `[123.90s, 125.61s]` |
| 11 | Backtrack Efficiency Ratio | `1200` | `0.6361` | `0.6842` | `0.3889` | `0.7368` | `0.1667` | `0.7368` | `0.1337` | `[0.6286, 0.6437]` |
| 12a | Softlock Rate (%) | `1200` | `0%` | `0%` | `0%` | `0%` | `0%` | `0%` | `0` | `[0%, 0.32%]` |
| 12b | Timeout Rate (%) | `1200` | `18.83%` | `0%` | `0%` | `100%` | `0%` | `100%` | `39.11` | `[16.72%, 21.14%]` |

**Uncertainty Notes (`design-oracle.json`)**:
- Continuous metric 95% confidence intervals use normal approximation ($\text{mean} \pm 1.96 \times \text{SE}$); binomial rates use Wilson score intervals.
- The 1,200-run pool includes 960 standard/single-perturbation runs and 240 combined extreme stress runs (`stress_extreme`, `stress_boss_rush`).
- All AI policies operate under strict `ObservationAdapter` fog-of-war isolation.

### Per-Policy Breakdown (`240` Runs Each Across All 8 Variants)

| Policy | Runs | Win Rate (All / Baseline `n=192`) | Softlock | Timeout | Mean Clear Time (All / Baseline) | Mean Deaths | Mean Rooms | Mean Dmg Taken | Mean Heals | Paladin TTK | Ashen King TTK | Backtrack Ratio |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `Conservative` | `240` | `96.25%` / `99.48%` | `0%` | `3.75%` | `260.58s` / `246.45s` | `0.34` | `14.00` | `357.90` | `4.14` | `24.83s` | `73.85s` | `0.7241` |
| `Aggressive` | `240` | `98.75%` / `100.00%` | `0%` | `1.25%` | `250.74s` / `231.94s` | `0.50` | `14.00` | `374.39` | `3.44` | `23.33s` | `66.12s` | `0.6849` |
| `Explorer` | `240` | `100.00%` / `100.00%` | `0%` | `0%` | `266.07s` / `251.40s` | `0.10` | `15.00` | `290.39` | `3.00` | `23.76s` | `73.08s` | `0.6783` |
| `Speedrunner` | `240` | `97.50%` / `100.00%` | `0%` | `2.50%` | `251.69s` / `230.40s` | `0.68` | `13.07` | `578.45` | `7.46` | `23.64s` | `67.51s` | `0.6942` |
| `Novice` | `240` | `13.33%` / `16.67%` | `0%` | `86.67%` | `390.08s` / `390.08s` | `15.55` | `13.52` | `4116.43` | `41.85` | `23.80s` | `73.26s` | `0.3992` |

### Per-Variant Breakdown (6 Standard Variants + 2 Stress Scenarios)

| Variant | Stress? | Runs | Completion Rate | Softlock Rate | Avg Clear Time | Avg Deaths | Avg Damage Taken | Avg Heals Used |
|---|---|---|---|---|---|---|---|---|
| `default` | No | `360` | `84.17%` | `0%` | `228.49s` | `2.42` | `915.49` | `10.32` |
| `enemy_hp_plus_15` | No | `120` | `82.50%` | `0%` | `257.05s` | `2.70` | `1057.12` | `11.85` |
| `enemy_dmg_plus_15` | No | `120` | `85.00%` | `0%` | `235.48s` | `2.95` | `1039.39` | `11.41` |
| `stamina_tight` | No | `120` | `81.67%` | `0%` | `339.84s` | `2.60` | `1063.87` | `12.17` |
| `boss_fast_telegraph` | No | `120` | `80.00%` | `0%` | `218.08s` | `4.73` | `1408.78` | `14.26` |
| `low_heal_2` | No | `120` | `84.17%` | `0%` | `234.18s` | `2.87` | `897.00` | `8.04` |
| `stress_extreme` *(low_heal_2 + dmg+15% + stamina_tight)* | **Yes** | `120` | `65.83%` | `0%` | `422.25s` | `5.22` | `1503.03` | `13.92` |
| `stress_boss_rush` *(fast_telegraph + hp+15% + dmg+15%)* | **Yes** | `120` | `80.00%` | `0%` | `259.44s` | `6.00` | `1719.48` | `17.14` |

### Extremes & Failure Analysis

- **Fastest Win**: `Speedrunner`, Seed `1122`, `low_heal_2` — `167.13s` (`10,028` ticks).
- **Slowest Win**: `Novice`, Seed `2075`, `enemy_hp_plus_15` — `664.02s`.
- **Highest Deaths & Highest Damage Taken**: `Novice`, Seed `5067`, `stress_boss_rush` — `37` deaths, `8,107` damage taken (timed out at `700s`).
- **Flagged Design Observation (`NOVICE_WIN_RATE_LOW`)**: Across all `240` Novice runs including extreme stress scenarios (`stress_extreme`, `stress_boss_rush`), Novice cleared `13.33%` (`32 / 240`, `15.55` avg deaths), just below the `15%` floor (`DesignOracle` emits a `warning` flag). On the `192` non-stress baseline/single-perturbation runs evaluated by `DesignInvariantChecker`, Novice cleared `16.67%` (`32 / 192`), passing within the `[15%, 65%]` target band. Most Novice timeouts occurred at `ak_throne` (`14` rooms discovered) due to `10..15`-tick reaction lag and `4%` misplays against Ashen King Phase 2.

---

## 3. Design Invariant Checker Results

Evaluated over all `1,200` Monte Carlo runs (`reports/monte-carlo-report.json`):

### Hard Invariants (`6 / 6` Passed — `0` Violations)

| Hard Invariant | Status | Violations | Verification Scope |
|---|---|---|---|
| `NO_CRITICAL_SOFTLOCK` | **PASS** | `0` | Zero `PLAYER_SOFTLOCKED` events across all `1,200` runs |
| `NO_ABILITY_GATE_SKIP` | **PASS** | `0` | Zero entries into `cat_descent`, `cc_secret_ossuary`, `ak_bridge`, or `ak_courtyard` without required abilities |
| `NO_BOSS_BYPASS` | **PASS** | `0` | Every `GAME_COMPLETED` strictly followed both `crimson_paladin` and `ashen_king` defeats |
| `NO_WALL_CLIP_OOB` | **PASS** | `0` | Zero out-of-bounds wall-clip softlocks |
| `NO_UNBEATABLE_BOSS` | **PASS** | `0` | Both bosses defeated via normal `PlayerInput` |
| `REPLAY_DETERMINISM_100` | **PASS** | `0` | `10 / 10` sampled Monte Carlo replays + canonical replay matched `100%` bit-for-bit |

### Soft Constraints (`6 / 6` Baseline Passed, `n = 960` non-stress runs)

| Soft Constraint | Target Band | Observed (Baseline) | Sample Size | Status |
|---|---|---|---|---|
| `speedrunner_clear_time_60_240s` | `60s..240s` | `230.40s` | `192` | **PASS** |
| `explorer_clear_time_120_480s` | `120s..480s` | `251.40s` | `192` | **PASS** |
| `conservative_win_rate_gte_75` | `>= 75%` | `99.48%` | `192` | **PASS** |
| `aggressive_win_rate_gte_75` | `>= 75%` | `100.00%` | `192` | **PASS** |
| `novice_win_rate_15_65` | `15%..65%` | `16.67%` | `192` | **PASS** |
| `avg_boss_ttk_20_120s` | `20s..120s` | `43.09s` | `1756` | **PASS** |

---

## 4. AI Game Balancer Candidate Proposals (Read-Only)

`GameBalancer` (`reports/balance-candidates.json`) is **strictly read-only** — it proposes ranked parameter experiments for offline review and **never** overwrites `src/core/config/balance.ts`. `DEFAULT_BALANCE_CONFIG` remains untouched.

| Rank | Candidate ID | Target Issue | Proposed Overrides | Evidence Metrics |
|---|---|---|---|---|
| 1 | `cand_novice_heal_and_hit_invuln` | Novice all-variant win rate (`13.33%`) below `15%` | `player: { hitInvulnTicks: 30, healApplyTick: 18, baseHealCharges: 4 }` | `noviceWinRatePct: 13.33`, `noviceAvgDeaths: 15.55` |
| 2 | `cand_boss_phase2_telegraph_clarity` | Boss Phase 2 telegraph & counterplay pacing | `bosses.crimson_paladin: { maxHp: 445, telegraphScale: 1.05 }`, `ashen_king: { maxHp: 675, telegraphScale: 1.05 }` | `crimsonPaladinTtkMeanSec: 23.87`, `ashenKingTtkMeanSec: 70.24` |
| 3 | `cand_stamina_pressure_experiment` | Stamina discipline differentiation | `combat.heavyAttack: { stamina: 32 }` | `avgStaminaDepletions: 2.82`, `avgGuardBreaks: 0`, `aggressiveWinRatePct: 98.75` |
| 4 | `cand_traversal_pace_tuning` | Speedrunner duration pacing (incl. stress variants) | `combat.shadowDash: { cooldown: 30 }` | `speedrunnerAvgDurationSec: 251.69` |

---

## 5. Bounded Auto-Repair Audit Log (`reports/auto-repair-log.json`)

The bounded `simulate -> cluster -> triage -> reproduce -> root cause -> verify/regression -> new seeds` pipeline (`npm run sim:repair`, `maxRounds: 3`) completed with final status **`ALL_CLEAR`**:

| Round | Mode | MC Runs | Adversarial Probes | Hard Violations | Critical Adversarial | Soft Failures | Completion Rate | Softlock Rate | Gate Passed | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| `1` | `baseline_audit` | `80` (`baseSeed=2000`) | `36` | `0` | `0` | `0` | `82.5%` | `0%` | **Yes** | Clean baseline across all 12 Design Oracle metrics |
| `2` | `adversarial_and_mc_check` | `100` (`baseSeed=3500`) | `36` | `0` | `0` | `1` *(Medium)* | `80.0%` | `0%` | **Yes** | Clustered `soft_novice_win_rate_15_65` (`0%` on small sample, `reproducedDeterministically: true`), logged as Design Oracle tuning candidate without violating hard gates |
| `3` | `new_seed_regression` | `120` (`baseSeed=6000`) | `36` | `0` | `0` | `0` | `82.5%` | `0%` | **Yes** | Zero hard violations, zero adversarial failures, zero soft deviations on fresh seeds |
