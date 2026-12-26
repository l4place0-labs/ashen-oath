# ASHEN OATH (灰烬誓约)

A 2D Pixel Art Metroidvania Soulslike Action Game built with pure static **TypeScript**, **Phaser 3**, and **Vite** — backed by a deterministic headless simulation core, hierarchical autonomous AI players, 1,200-run Monte Carlo & Design Oracle verification, adversarial exploit probing, and Playwright browser E2E testing.

- **Live Demo (GitHub Pages)**: [https://l4place0-labs.github.io/ashen-oath/](https://l4place0-labs.github.io/ashen-oath/)
- **GitHub Repository**: [https://github.com/l4place0-labs/ashen-oath](https://github.com/l4place0-labs/ashen-oath)

## Screenshots

| Main Menu | Gameplay & HUD |
|---|---|
| ![Main Menu](./reports/screenshots/01-main-menu.png) | ![Gameplay & HUD](./reports/screenshots/02-gameplay-hud.png) |
| **World Map & Read-Only QA Panel (`F9`)** | **Formal Ending (`EndingScene`)** |
| ![World Map & QA Panel](./reports/screenshots/03-pause-map-qa.png) | ![Ending Screen](./reports/screenshots/04-ending-screen.png) |

---

## Overview

- **Genre**: 2D Pixel Art Metroidvania Soulslike
- **Stack**: TypeScript (`strict: true`), Phaser `3.87.0`, Vite `6.0.0`, Vitest `2.1.0`, Playwright `1.49.0`, Node.js `v24`
- **Architecture**: 100% static client-side web application — **zero** backend servers, **zero** React/Next.js/Vue frameworks, **zero** external APIs or CDN asset dependencies.
- **Single Shared Core**: Both the browser Phaser 3 game and all headless Node.js AI, Monte Carlo, Replay, and Adversarial runners drive the exact same `GameCore` simulation (`src/core/GameCore.ts`).
- **Original Assets**: All 16 pixel-art spritesheets/tilesets/backgrounds/UI graphics and 14 PCM WAV audio tracks (3 BGM + 11 SFX) are deterministically generated locally by `scripts/generate-assets.mjs` and verified 1:1 against `src/game/assets/assetManifest.ts`.

---

## World & Lore Summary

In an age of eternal night after the First Ember guttered, the **Ashen King** sealed the high citadel and bound his knights in cinder to guard the kingdom's silence. As an oathbound wanderer awakening at the **Forgotten Village**, you must traverse 5 interconnected regions and 15 handcrafted rooms to uncover the truth of the First Ember and break the endless vigil.

- **5 Regions / 15 Rooms**:
  1. **Forgotten Village** (`fv_outskirts`, `fv_crossroads`)
  2. **Ashen Chapel** (`ac_sanctuary` — central Hub with Pilgrim Elara & Sanctuary Hearth)
  3. **Crimson Cathedral** (`cc_nave`, `cc_cloister`, `cc_belfry`, `cc_boss_altar`, secret `cc_secret_ossuary`)
  4. **Silent Catacombs** (`cat_descent`, `cat_ossuary`, secret `cat_secret_vault`, `cat_shrine`)
  5. **Ashen Castle** (`ak_bridge`, `ak_courtyard`, `ak_throne`)
- **2 Progression Abilities (Metroidvania Unlock & Backtrack Loop)**:
  - **Shadow Dash**: Earned by defeating **Crimson Paladin** in `cc_boss_altar`. Grants horizontal phase-dash invulnerability frames and pierces Shadow Veil barriers to reach the Silent Catacombs and secret reliquaries.
  - **Ashen Leap**: Earned at the **Shrine of Winged Ash** (`cat_shrine`) in Silent Catacombs. Grants a mid-air double jump, enabling ascent back through the catacombs, into the upper Chapel tower, and — combined with Shadow Dash — across the 352 px **Shattered Citadel Bridge** chasm (`ak_bridge`).
- **4 Normal Enemy Types**:
  - `hollow_soldier` (55 HP) — patrolling swordsman with telegraphed slash
  - `cursed_archer` (42 HP) — ranged crimson-bolt marksman that kites at close range
  - `grave_hound` (48 HP) — fast pouncing beast with 18-tick windup
  - `cathedral_knight` (115 HP, 40 poise) — armored halberd sentinel vulnerable after whiff or parry
- **2 Multi-Phase Bosses**:
  - **Crimson Paladin** (420 HP, Phase 2 at `<= 55%` HP) — guards the Shadow Veil in `cc_boss_altar`
  - **Ashen King** (640 HP, Phase 2 at `<= 50%` HP) — sovereign of the final arena in `ak_throne`
- **2 Endings**:
  - **`normal` (*Ending — The Extinguished Vigil*)**: Defeat the Ashen King to break the eternal vigil.
  - **`true_ember` (*True Ending — Oath of the First Ember*)**: Collect both secret relics (`relic_crimson_heart`, `relic_ember_flask`), read at least `6` of the `10` lore tablets across the realm, and defeat the Ashen King.

---

## Controls

All keyboard bindings match `CONTROL_BINDING_ROWS` in `src/game/input/KeyboardInputAdapter.ts`:

| Action | Primary (Scheme A) | Alternate (Scheme B) |
|---|---|---|
| Move Left / Right | `A` / `D` | `Left` / `Right` |
| Look Up / Drop Down | `W` / `S` | `Up` / `Down` |
| Jump / Ashen Leap | `Space` / `W` | `Up` / `Space` |
| Light Attack | `J` | `Z` |
| Heavy Attack | `K` | `X` |
| Block / Parry (Hold) | `L` | `C` |
| Dodge Roll | `Shift` | `Shift` |
| Shadow Dash (Ability) | `Q` | `V` |
| Ember Flask (Heal) | `H` | `R` |
| Interact / Rest / Read | `E` | `F` |
| Pause / World Map | `Esc` / `M` | `P` / `M` |
| Fullscreen / QA Telemetry | `F11` / `F9` | `F11` / `` ` `` |

---

## Quick Start & Canonical Scripts

### Local Development

```bash
npm install
npm run generate:assets   # Regenerate deterministic pixel art & WAV audio under public/assets/
npx vite                  # Start local Vite dev server
```

### All `package.json` Scripts

| Script | Command | Purpose |
|---|---|---|
| `generate:assets` | `node scripts/generate-assets.mjs` | Deterministically generates all 16 PNGs & 14 WAVs in `public/assets/` |
| `typecheck` | `tsc --noEmit` | Strict TypeScript compilation check |
| `test` | `vitest run` | Runs all Tier 1 unit tests and Tier 2 integration tests |
| `build` | `tsc --noEmit && vite build` | Production build using default relative base (`./`) or `VITE_BASE_PATH` |
| `build:subpath` | `node scripts/build-subpath.mjs` | Cross-platform production build with `VITE_BASE_PATH=/ashen-oath/` |
| `sim:playthrough` | `tsx scripts/run-playthrough.ts` | Runs all 5 AI policies at Seed `1001`, saves `canonical-replay.json` & `policy-comparison.json` |
| `sim:replay` | `tsx scripts/verify-replay.ts` | Replays `reports/canonical-replay.json` input-only against bare `GameCore` |
| `sim:adversarial` | `tsx scripts/run-adversarial.ts` | Executes 36 adversarial probes -> `reports/adversarial-report.json` |
| `sim:mc` | `tsx scripts/run-monte-carlo.ts` | Parallel Monte Carlo (`--runs=1200 --workers=4`) + Design Oracle + Balancer |
| `sim:repair` | `tsx scripts/run-auto-repair.ts` | Runs bounded 3-round audit loop -> `reports/auto-repair-log.json` |
| `test:e2e` | `playwright test` | Runs Playwright Chromium E2E suite against `/ashen-oath/` preview |

Example single-run deterministic reproduction (with exact replay check):

```bash
npm run sim:mc -- --seed 1001 --policy Conservative --variant default
```

---

## Verification Snapshot

All automated gates passed on the final workspace state (see [`TEST_REPORT.md`](./TEST_REPORT.md) and [`DESIGN_REPORT.md`](./DESIGN_REPORT.md) for complete logs and distributions):

- **TypeScript & Vitest**: `0` type errors; `7` test files, `31 / 31` tests passed.
- **Canonical 13-Step Playthrough & Bit-Exact Replay**: `12,738 / 12,738` ticks (`Speedrunner`, Seed `1001`), `58 / 58` events and final state hash `5203c15d` reproduced bit-exactly from input runs alone.
- **Adversarial Testing**: `36 / 36` probes passed (`0` critical failures across boss safespots, wall clips/OOB, infinite resource loops, gate skips/boss bypasses, and contradictory fuzzing).
- **1,200-Run Monte Carlo & Design Oracle**: `81.17%` overall completion (`974 / 1,200` runs across 6 standard variants + 2 extreme stress scenarios), `0` softlocks (`0%`), `6 / 6` Hard Invariants passed, `6 / 6` baseline Soft Constraints passed.
- **Playwright Browser E2E (`/ashen-oath/`)**: `3 / 3` serial tests passed (`0` console errors, `0` page errors, `0` failed requests, `30` manifest assets loaded, `31` `/ashen-oath/assets/` responses verified, Test 3 authentic playthrough reached `EndingScene` in `12,220` ticks).

---

## Documentation Index

- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Module isolation, fixed-timestep loop, multi-stream RNG, save schema, 15-room world graph, and subpath deployment design.
- [`AI_TESTING.md`](./AI_TESTING.md) — Restricted observation boundary, A* + BT/Utility + Boss MCTS architecture, 5 policy profiles, Seed 1001 comparison, and replay proof.
- [`DESIGN_REPORT.md`](./DESIGN_REPORT.md) — Combat frame data, `DEFAULT_BALANCE_CONFIG`, 1,200-run Monte Carlo & Design Oracle evaluation, invariants, read-only balancer proposals, and auto-repair log.
- [`TEST_REPORT.md`](./TEST_REPORT.md) — Full 3-tier verification evidence, Playwright browser E2E results, screenshot inventory, and production build checks.

---

## GitHub Actions & GitHub Pages Deployment

Two GitHub Actions workflows are configured and ready in `.github/workflows/`:

1. **`.github/workflows/ci-deploy.yml`** (*CI Verify & GitHub Pages Deploy*):
   - Triggers on `push` / `pull_request` to `main` and manual `workflow_dispatch`.
   - Runs `npm ci` -> `typecheck` -> `test` -> `sim:playthrough` -> `sim:replay` -> `sim:adversarial` -> `sim:mc -- --runs=100 --workers=4` -> `build:subpath` -> Playwright Chromium E2E (`test:e2e`) -> uploads `reports/` artifact -> deploys `dist/` to GitHub Pages only if `verify` succeeds on `refs/heads/main`.
2. **`.github/workflows/monte-carlo-full.yml`** (*Full Monte Carlo & Design Oracle Suite*):
   - Triggers on `workflow_dispatch` (configurable `runs` / `workers`, default `1200` / `4`) and weekly schedule (`0 3 * * 1`), executing full Monte Carlo, Adversarial, and Auto-Repair audits and uploading `reports/` artifacts.

### Deployment Configuration

Published at [`l4place0-labs/ashen-oath`](https://github.com/l4place0-labs/ashen-oath) with GitHub Pages configured to deploy from **GitHub Actions**:

- **Live URL**: [`https://l4place0-labs.github.io/ashen-oath/`](https://l4place0-labs.github.io/ashen-oath/)
- **Subpath Base**: `VITE_BASE_PATH=/ashen-oath/` (configured in `scripts/build-subpath.mjs` and `.github/workflows/ci-deploy.yml`).
- Pushing to `main` automatically runs the full verification gate (`verify`) before `actions/deploy-pages@v4` publishes `dist/` to GitHub Pages.
