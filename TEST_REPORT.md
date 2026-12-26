# Test & Verification Report — ASHEN OATH (灰烬誓约)

## Executive Verification Matrix

| Verification Layer | Command / Source | Result | Key Evidence |
|---|---|---|---|
| TypeScript Strict Check | `npm run typecheck` | **PASS** (`0` errors) | `tsc --noEmit` clean |
| Tier 1 & 2 Vitest Suite | `npm run test` | **PASS** (`7` files, `31/31` tests) | Unit + integration suites in `2.17s` |
| Tier 2 Canonical Playthrough | `npm run sim:playthrough` | **PASS** (`13/13` steps) | `reports/policy-comparison.json` (all 5 policies cleared Seed `1001`) |
| Tier 2 Input-Only Replay | `npm run sim:replay` | **PASS** (`12,738/12,738` ticks) | `reports/canonical-replay.json` (`ec9f67c7` -> `5203c15d`, `58/58` events) |
| Tier 3 Adversarial Suite | `npm run sim:adversarial` | **PASS** (`36/36` probes) | `reports/adversarial-report.json` (`0` critical failures) |
| Tier 3 Monte Carlo & Oracle | `npm run sim:mc -- --runs=1200 --workers=4` | **PASS** (`1,200` runs) | `81.17%` win rate, `0` softlocks, `6/6` Hard Invariants, `6/6` baseline Soft Constraints |
| Tier 3 Bounded Auto-Repair | `npm run sim:repair` | **PASS** (`ALL_CLEAR`, `3/3` rounds) | `reports/auto-repair-log.json` (`0` hard/critical violations across `300` audit runs) |
| Browser Subpath E2E | `npm run test:e2e` | **PASS** (`3/3` tests) | `reports/playwright-e2e-report.json` (`/ashen-oath/`, `0` console/page/network errors, `12,220` ticks to `EndingScene`) |
| Production & Subpath Builds | `npm run build` & `npm run build:subpath` | **PASS** | `dist/` verified under relative `./` and `/ashen-oath/` subpath |

---

## 1. Tier 1 — TypeScript & Vitest Unit / Integration Tests

Executed `npm run typecheck && npm run test`:
- **TypeScript (`tsc --noEmit`)**: `0` errors.
- **Vitest (`vitest run`)**: `7` test files passed, `31 / 31` tests passed (`2.17s` total).

| Test File | Tests | Verified Scope |
|---|---|---|
| `tests/unit/assets.test.ts` | `5` | 1:1 parity between `ASSET_MANIFEST` (30 files) and `public/assets/**`; zero missing/orphan files; PNG dimensions & WAV headers |
| `tests/unit/core-rng-replay.test.ts` | `4` | Multi-stream `SeededRng` isolation, snapshot/restore, FNV-1a state hashing, bit-exact input replay |
| `tests/unit/core-combat-fsm.test.ts` | `4` | 13-state `PlayerFsm` guards, melee hitboxes, i-frames, 9-tick parry, stamina depletion, guard break |
| `tests/unit/core-boss-save.test.ts` | `4` | Both Boss Phase 2 transitions, anti-safespot triggers, `SaveManager` v1 checksum & `.bak` corruption recovery |
| `tests/unit/core-world.test.ts` | `7` | 15-room world graph connectivity, ability/shortcut gate enforcement, room transitions, checkpoint respawn preservation |
| `tests/unit/ai-observation.test.ts` | `5` | `AiObservation` fog-of-war isolation, zero `worldData`/`WorldGraph` imports in `src/ai/`, delayed buffer flush, 5 distinct policies, `PolicyExperience` bounds `[0.65, 1.45]`, `BossMcts` determinism & boss-only invocation |
| `tests/integration/playthrough.test.ts` | `2` | Full New Game AI playthrough executing all 13 critical milestones in order via normal `PlayerInput` + replay consistency |

---

## 2. Tier 2 — Canonical Playthrough & Bit-Exact Input-Only Replay

Verified via `reports/policy-comparison.json` and `reports/canonical-replay.json`:

- **5-Policy Seed `1001` Comparison**: All 5 policies (`Conservative`, `Aggressive`, `Explorer`, `Speedrunner`, `Novice`) completed the game from New Game (`fv_outskirts`) without softlocks:
  - `Conservative`: `12,185` ticks (`203.08s`), `0` deaths, `14/15` rooms, `1` relic, `2` shortcuts, `normal` (`d868d4b4`)
  - `Aggressive`: `12,528` ticks (`208.80s`), `0` deaths, `14/15` rooms, `3,188` damage dealt, `normal` (`c0f5834c`)
  - `Explorer`: `12,906` ticks (`215.10s`), `0` deaths, `15/15` rooms, `2` relics, `10` lore, `true_ember` (`a20b6894`)
  - `Speedrunner`: `12,738` ticks (`212.30s`), `0` deaths, `13/15` rooms, `17` enemies defeated, `normal` (`5203c15d`)
  - `Novice`: `20,491` ticks (`341.52s`), `2` deaths, `14/15` rooms, `874` damage taken, `11` heals, `2` parries, `normal` (`45918e71`)
- **Bit-Exact Replay Proof (`scripts/verify-replay.ts`)**:
  - Bare `GameCore` (no AI modules attached) replayed `1,061` RLE `InputRun` records across `12,738 / 12,738` ticks.
  - Initial Hash: `ec9f67c7` (Match) -> Final Hash: `5203c15d` (Match).
  - Event Signature: `58 / 58` events matched exactly (`212:ENEMY_DEFEATED` .. `12738:GAME_COMPLETED`).

---

## 3. Tier 3 — Adversarial Testing, Monte Carlo & Auto-Repair

### Adversarial Testing Suite (`reports/adversarial-report.json`)

All **`36 / 36`** probes passed with **`0` critical failures**:

| Category | Probes | Passed | Key Findings Verified |
|---|---|---|---|
| `boss_safespot` | `6` | `6 / 6` | `crimson_paladin` & `ashen_king` punished left, right, and elevated camping (`firstHitTick` `119..171`) |
| `wall_clip_oob` | `15` | `15 / 15` | Zero wall-clip or out-of-bounds escapes across all 15 rooms under Dash+Jump+Corner stress (Seed `8200`) |
| `resource_loop` | `4` | `4 / 4` | Heal cap (`3/3`), stamina depletion (`depletions=142`), no infinite block-hold parry (`parries=0`), and guard break (`guardBreaks=1`) enforced |
| `gate_skip_bypass` | `5` | `5 / 5` | Shadow Veil gates (`ac_sanctuary`, `cc_boss_altar`), 352 px `ak_bridge` chasm without `shadow_dash`, locked `ak_throne` during boss fight, and `sc_castle_gate` lever lock all held |
| `fuzz_input` | `6` | `6 / 6` | `600` ticks each of contradictory/oscillating/fuzzed inputs across 6 key rooms produced zero softlocks or `NaN`s |

### Monte Carlo (`1,200` Runs) & Bounded Auto-Repair

- **Monte Carlo (`reports/monte-carlo-report.json` & `reports/design-oracle.json`)**: `1,200` runs (`4` workers, `146.30s`), `974` completed (`81.17%`), `0` softlocks (`0%`), `226` timeouts (`18.83%`), `6/6` Hard Invariants passed, `6/6` baseline Soft Constraints passed.
- **Bounded Auto-Repair (`reports/auto-repair-log.json`)**: `3 / 3` rounds (`80` + `100` + `120` runs, `36` adversarial probes per round) finished with `finalStatus: "ALL_CLEAR"`.

---

## 4. Browser Playwright E2E Verification (`/ashen-oath/`)

Executed `npm run test:e2e` against `vite preview` serving the `/ashen-oath/` subpath build (`http://127.0.0.1:4173/ashen-oath/`), recorded in `reports/playwright-e2e-report.json` (`generatedAt: 2026-12-25T16:27:43.242Z`) and `reports/playwright-raw-results.json` (Windows `playwright.config.ts` uses `chrome-headless-shell.exe` with `--use-gl=angle --use-angle=d3d11` and `--disable-dev-shm-usage --mute-audio --disable-gpu-sandbox`):

- **Overall Result**: **`3 / 3` tests passed** (total suite duration `110.27s` / `110,266 ms`).
- **Error & Network Audit**:
  - `consoleErrorsCount`: **`0`**
  - `pageErrorsCount`: **`0`**
  - `failedRequestsCount`: **`0`**
  - `assetsLoadedCount`: **`30`** (all 30 manifest PNG/WAV assets loaded)
  - `subpathAssetsVerified`: **`31`** HTTP `200` asset responses under `/ashen-oath/assets/`
- **Per-Test Breakdown**:
  1. **Test 1 — Boot, Subpath Asset Loading, Main Menu, Logo & Audio Unlock** (`1,872 ms` / raw `2,056 ms`): Verified pixel-art canvas, `logo_ashen_oath`, `menu_bg`, all 30 manifest assets, `/ashen-oath/` subpath serving, and WebAudio unlock on gesture.
  2. **Test 2 — New Game, Controls, HUD, Pause/Map/QA Panel, Save & Refresh Continue, Resize** (`3,839 ms` / raw `3,963 ms`): Verified `New Game` start in `fv_outskirts`, movement/jump/attack/dodge inputs, HUD bars/minimap, Pause/World Map modals, read-only `F9` QA Telemetry panel, LocalStorage persistence across `page.reload()` + `Continue`, and viewport resize.
  3. **Test 3 — Drift-Safe Authentic-Input Full Browser Playthrough to `EndingScene`** (`102,367 ms` / raw `102,489 ms`): Using Playwright virtual clock (`page.clock.install()` at `16ms` steps) and genuine `page.keyboard` inputs driven exclusively by read-only `window.__ASHEN_OATH_DEBUG__.getAiObservation()` (zero cheats or state injection), the browser client completed the full game in **`12,220` ticks** (`102,143 ms`), unlocked `shadow_dash` + `ashen_leap`, defeated both bosses, and transitioned to `EndingScene` (`endingType: "normal"`).

### Captured Visual Screenshots (`reports/screenshots/`)

| File | Captured State |
|---|---|
| `reports/screenshots/01-main-menu.png` | Title screen with `logo_ashen_oath`, pixel-art citadel backdrop, and menu buttons |
| `reports/screenshots/02-gameplay-hud.png` | Live `GameScene` + `HudScene` in `fv_outskirts` (HP/Stamina/Flasks, minimap, room banner, knight sprite) |
| `reports/screenshots/03-pause-map-qa.png` | World Map modal overlaid with read-only `[F9]` QA Telemetry panel (`Seed: 1337`, `Assets: 30`) |
| `reports/screenshots/04-ending-screen.png` | `EndingScene` (*ENDING — THE EXTINGUISHED VIGIL*) showing `3m 23.7s (12220 ticks)`, `0` deaths, `2/2` bosses |

---

## 5. Production Builds & CI/CD Readiness

- **`npm run build`**: Clean `tsc --noEmit` + Vite relative build (`./`) to `dist/`.
- **`npm run build:subpath`**: Clean `tsc --noEmit` + Vite subpath build (`VITE_BASE_PATH=/ashen-oath/`) verified by Playwright E2E serving `/ashen-oath/`.
- **GitHub Actions Workflows**: `.github/workflows/ci-deploy.yml` (full gate + GitHub Pages deploy on `main`) and `.github/workflows/monte-carlo-full.yml` (manual/weekly `>= 1,200`-run Monte Carlo + Oracle) are configured and ready for push to a GitHub repository.
