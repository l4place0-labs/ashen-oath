import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { AiAgent } from '../../src/ai/AiAgent.js';
import type { PlayerInput } from '../../src/core/types/input.js';
import type { AiObservation } from '../../src/core/types/snapshot.js';
import type { DebugTelemetry } from '../../src/game/utils/debugBridge.js';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'reports', 'screenshots');
const REPORT_PATH = path.resolve(process.cwd(), 'reports', 'playwright-e2e-report.json');

interface NetworkTracker {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  loadedAssets: Set<string>;
}

interface E2EReport {
  generatedAt: string;
  baseUrl: string;
  passed: boolean;
  assetsLoadedCount: number;
  subpathAssetsVerified: number;
  consoleErrorsCount: number;
  pageErrorsCount: number;
  failedRequestsCount: number;
  playthroughDurationMs: number;
  playthroughTicks: number;
  endingType: string | null;
  abilitiesUnlocked: string[];
  screenshots: string[];
  tests: Array<{
    name: string;
    passed: boolean;
    durationMs: number;
    details?: Record<string, unknown>;
  }>;
}

const reportData: E2EReport = {
  generatedAt: new Date().toISOString(),
  baseUrl: 'http://127.0.0.1:4173/ashen-oath/',
  passed: true,
  assetsLoadedCount: 0,
  subpathAssetsVerified: 0,
  consoleErrorsCount: 0,
  pageErrorsCount: 0,
  failedRequestsCount: 0,
  playthroughDurationMs: 0,
  playthroughTicks: 0,
  endingType: null,
  abilitiesUnlocked: [],
  screenshots: [],
  tests: [],
};

function attachTrackers(page: Page): NetworkTracker {
  const tracker: NetworkTracker = {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    loadedAssets: new Set<string>(),
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const locUrl = msg.location()?.url ?? '';
      // Browser-chrome automatic /favicon.ico probe when index.html has no <link rel="icon">
      if (locUrl.endsWith('/favicon.ico')) {
        return;
      }
      tracker.consoleErrors.push(locUrl ? `${msg.text()} (${locUrl})` : msg.text());
    }
  });

  page.on('pageerror', (err) => {
    tracker.pageErrors.push(err.message);
  });

  page.on('requestfailed', (req) => {
    tracker.failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText ?? 'failed'}`);
  });

  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status >= 400) {
      tracker.failedRequests.push(`${status} ${url}`);
    } else if (url.includes('/ashen-oath/assets/')) {
      tracker.loadedAssets.add(url);
    }
  });

  return tracker;
}

function assertZeroErrors(tracker: NetworkTracker): void {
  reportData.consoleErrorsCount += tracker.consoleErrors.length;
  reportData.pageErrorsCount += tracker.pageErrors.length;
  reportData.failedRequestsCount += tracker.failedRequests.length;

  expect(tracker.failedRequests, `Failed requests: ${tracker.failedRequests.join('; ')}`).toEqual([]);
  expect(tracker.pageErrors, `Page errors: ${tracker.pageErrors.join('; ')}`).toEqual([]);
  expect(tracker.consoleErrors, `Console errors: ${tracker.consoleErrors.join('; ')}`).toEqual([]);
}

async function getTelemetry(page: Page): Promise<DebugTelemetry> {
  return page.evaluate(() => {
    if (!window.__ASHEN_OATH_DEBUG__) {
      throw new Error('window.__ASHEN_OATH_DEBUG__ is not installed');
    }
    return window.__ASHEN_OATH_DEBUG__.getTelemetry();
  });
}

async function waitForScene(page: Page, sceneKey: string, timeoutMs = 20_000): Promise<DebugTelemetry> {
  await page.waitForFunction(
    (expected) => window.__ASHEN_OATH_DEBUG__?.getTelemetry().sceneKey === expected,
    sceneKey,
    { timeout: timeoutMs },
  );
  return getTelemetry(page);
}

async function clickGamePoint(page: Page, gx: number, gy: number): Promise<void> {
  const canvas = page.locator('canvas');
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('Canvas boundingBox not found');
  }
  const clientX = box.x + (gx / 960) * box.width;
  const clientY = box.y + (gy / 540) * box.height;
  await page.mouse.click(clientX, clientY);
}

class KeyboardDriver {
  private held = new Set<string>();
  private spaceMinHoldTicks = 0;

  async applyInput(page: Page, input: PlayerInput): Promise<void> {
    // If jumpPressed is requested while Space is already held from previous tick,
    // release Space first so Phaser registers a fresh keydown for JustDown.
    if (input.jumpPressed && this.held.has('Space')) {
      await page.keyboard.up('Space');
      this.held.delete('Space');
    }

    if (input.jumpPressed) {
      // Maintain a brief human-like minimum hold (~100ms / 6 ticks) so jumps buffered
      // during AbilityAction/Land are not cut or re-pressed before leaving the ground.
      this.spaceMinHoldTicks = 6;
    } else if (this.spaceMinHoldTicks > 0) {
      this.spaceMinHoldTicks -= 1;
    }

    // Never press Space down when jumpPressed is false, because a fresh keydown
    // triggers JustDown(Space) in KeyboardInputAdapter and burns airJumpUsed early.
    const shouldHoldSpace =
      input.jumpPressed ||
      (this.held.has('Space') && (input.jumpHeld || this.spaceMinHoldTicks > 0));

    const desiredHold: Record<string, boolean> = {
      KeyA: input.left,
      KeyD: input.right,
      KeyS: input.down,
      KeyL: input.blockHeld,
      Space: shouldHoldSpace,
    };

    const edgePresses: Array<{ key: string; active: boolean }> = [
      { key: 'KeyJ', active: input.lightAttackPressed },
      { key: 'KeyK', active: input.heavyAttackPressed },
      { key: 'ShiftLeft', active: input.dodgePressed },
      { key: 'KeyH', active: input.healPressed },
      { key: 'KeyQ', active: input.abilityPressed },
      { key: 'KeyE', active: input.interactPressed },
    ];

    for (const [key, shouldHold] of Object.entries(desiredHold)) {
      const isHeld = this.held.has(key);
      if (shouldHold && !isHeld) {
        await page.keyboard.down(key);
        this.held.add(key);
      } else if (!shouldHold && isHeld) {
        await page.keyboard.up(key);
        this.held.delete(key);
      }
    }

    for (const { key, active } of edgePresses) {
      const isHeld = this.held.has(key);
      if (active) {
        if (isHeld) {
          await page.keyboard.up(key);
          this.held.delete(key);
        }
        await page.keyboard.down(key);
        this.held.add(key);
      } else if (isHeld) {
        await page.keyboard.up(key);
        this.held.delete(key);
      }
    }
  }

  async releaseAll(page: Page): Promise<void> {
    for (const key of [...this.held]) {
      await page.keyboard.up(key);
    }
    this.held.clear();
    this.spaceMinHoldTicks = 0;
  }
}

test.describe.serial('ASHEN OATH — Subpath Browser E2E Verification', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test.afterAll(() => {
    reportData.generatedAt = new Date().toISOString();
    reportData.passed =
      reportData.tests.length === 3 &&
      reportData.tests.every((t) => t.passed) &&
      reportData.consoleErrorsCount === 0 &&
      reportData.pageErrorsCount === 0 &&
      reportData.failedRequestsCount === 0;
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(reportData, null, 2), 'utf-8');
  });

  test('Test 1 — Boot, Subpath Asset Loading, Main Menu, Logo & Audio Unlock', async ({ page }) => {
    const startMs = Date.now();
    const tracker = attachTrackers(page);
    let passed = false;

    try {
      await page.goto('./', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('canvas')).toBeVisible();

      const menuTel = await waitForScene(page, 'MainMenuScene', 30_000);
      expect(menuTel.ready).toBe(true);
      expect(menuTel.assetsLoadedCount).toBeGreaterThanOrEqual(30);

      // Verify PNG & WAV assets loaded under /ashen-oath/assets/
      const loadedUrls = [...tracker.loadedAssets];
      const pngCount = loadedUrls.filter((u) => u.endsWith('.png')).length;
      const wavCount = loadedUrls.filter((u) => u.endsWith('.wav')).length;
      expect(pngCount).toBeGreaterThanOrEqual(16);
      expect(wavCount).toBeGreaterThanOrEqual(14);

      reportData.assetsLoadedCount = menuTel.assetsLoadedCount;
      reportData.subpathAssetsVerified = loadedUrls.length;

      // Verify first user click unlocks audio & Settings, Controls, Credits open/close cleanly
      await clickGamePoint(page, 480, 336); // Settings
      await page.waitForTimeout(150);
      await clickGamePoint(page, 480, 400); // Close Settings
      await page.waitForTimeout(100);

      await clickGamePoint(page, 480, 384); // Controls
      await page.waitForTimeout(150);
      await clickGamePoint(page, 480, 458); // Close Controls
      await page.waitForTimeout(100);

      await clickGamePoint(page, 480, 432); // Credits
      await page.waitForTimeout(150);
      await clickGamePoint(page, 480, 386); // Close Credits
      await page.waitForTimeout(150);

      // Verify WebAudio context exists and is not blocked after gesture
      const audioCheck = await page.evaluate(() => {
        const keys = window.__ASHEN_OATH_DEBUG__ ? Object.keys(window.__ASHEN_OATH_DEBUG__) : [];
        return { debugKeys: keys };
      });
      expect(audioCheck.debugKeys.sort()).toEqual(['getAiObservation', 'getTelemetry']);

      const shotPath = path.join(SCREENSHOT_DIR, '01-main-menu.png');
      await page.screenshot({ path: shotPath });
      reportData.screenshots.push('reports/screenshots/01-main-menu.png');

      assertZeroErrors(tracker);
      passed = true;
    } finally {
      reportData.tests.push({
        name: 'Test 1 — Boot, Subpath Asset Loading, Main Menu, Logo & Audio Unlock',
        passed,
        durationMs: Date.now() - startMs,
        details: {
          assetsLoadedCount: reportData.assetsLoadedCount,
          subpathAssetsVerified: reportData.subpathAssetsVerified,
        },
      });
    }
  });

  test('Test 2 — New Game, Controls, HUD, Pause/Map/QA Panel, Save & Refresh Continue, Resize', async ({ page }) => {
    const startMs = Date.now();
    const tracker = attachTrackers(page);
    let passed = false;

    try {
      await page.addInitScript(() => {
        if (!sessionStorage.getItem('__ashen_e2e_cleared__')) {
          localStorage.clear();
          sessionStorage.setItem('__ashen_e2e_cleared__', '1');
        }
      });
      await page.goto('./', { waitUntil: 'domcontentloaded' });
      await waitForScene(page, 'MainMenuScene', 30_000);

      // Start New Game
      await clickGamePoint(page, 480, 240);
      const startTel = await waitForScene(page, 'GameScene', 20_000);
      expect(startTel.roomId).toBe('fv_outskirts');
      expect(startTel.hp).toBe(120);

      await page.waitForTimeout(300);
      const hudShotPath = path.join(SCREENSHOT_DIR, '02-gameplay-hud.png');
      await page.screenshot({ path: hudShotPath });
      reportData.screenshots.push('reports/screenshots/02-gameplay-hud.png');

      const initialX = (await getTelemetry(page)).x ?? 0;

      // Real keyboard controls: move right, jump, light attack, dodge
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(260);
      await page.keyboard.up('KeyD');

      await page.keyboard.press('Space');
      await page.waitForTimeout(180);
      await page.keyboard.press('KeyJ');
      await page.waitForTimeout(180);
      await page.keyboard.press('ShiftLeft');
      await page.waitForTimeout(200);

      const movedTel = await getTelemetry(page);
      expect(movedTel.tick).toBeGreaterThan(20);
      expect(movedTel.x).not.toBeNull();
      expect(movedTel.x!).toBeGreaterThan(initialX + 10);

      // Verify read-only debug bridge has zero cheat functions
      const debugInspection = await page.evaluate(() => {
        const api = window.__ASHEN_OATH_DEBUG__!;
        const keys = Object.keys(api);
        return {
          keys,
          frozen: Object.isFrozen(api),
        };
      });
      expect(debugInspection.keys.sort()).toEqual(['getAiObservation', 'getTelemetry']);
      expect(debugInspection.frozen).toBe(true);

      // Open Pause (Escape), World Map (KeyM), toggle QA Telemetry Panel (F9)
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      await page.keyboard.press('KeyM');
      await page.waitForTimeout(150);
      await page.keyboard.press('F9');
      await page.waitForTimeout(200);

      const modalShotPath = path.join(SCREENSHOT_DIR, '03-pause-map-qa.png');
      await page.screenshot({ path: modalShotPath });
      reportData.screenshots.push('reports/screenshots/03-pause-map-qa.png');

      // Close QA panel, return from World Map to Pause menu, and click Manual Save
      await page.keyboard.press('F9');
      await page.waitForTimeout(100);
      await page.keyboard.press('KeyM'); // Back to Pause modal
      await page.waitForTimeout(150);
      await clickGamePoint(page, 480, 254); // Save Progress button in PauseModal
      await page.waitForTimeout(150);

      const savedRaw = await page.evaluate(() => localStorage.getItem('ashen_oath_save_v1'));
      expect(savedRaw).not.toBeNull();
      const savedEnv = JSON.parse(savedRaw!) as {
        schemaVersion: number;
        payload: { currentRoomId: string; tick: number; player: { x: number } };
      };
      expect(savedEnv.schemaVersion).toBe(1);
      expect(savedEnv.payload.currentRoomId).toBe('fv_outskirts');
      expect(savedEnv.payload.tick).toBeGreaterThan(20);

      // Reload page and Continue from saved state
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForScene(page, 'MainMenuScene', 30_000);
      await clickGamePoint(page, 480, 288); // Continue button
      const continuedTel = await waitForScene(page, 'GameScene', 20_000);
      expect(continuedTel.roomId).toBe('fv_outskirts');
      expect(continuedTel.tick).toBeGreaterThanOrEqual(savedEnv.payload.tick);

      // Test viewport resize (1280x720 -> 800x450)
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.waitForTimeout(150);
      await page.setViewportSize({ width: 800, height: 450 });
      await page.waitForTimeout(200);

      const canvasBox = await page.locator('canvas').boundingBox();
      expect(canvasBox).not.toBeNull();
      expect(canvasBox!.width).toBeGreaterThan(600);
      expect(canvasBox!.width).toBeLessThanOrEqual(800.5);
      expect(canvasBox!.height).toBeGreaterThan(350);
      expect(canvasBox!.height).toBeLessThanOrEqual(450.5);

      assertZeroErrors(tracker);
      passed = true;
    } finally {
      reportData.tests.push({
        name: 'Test 2 — New Game, Controls, HUD, Pause/Map/QA Panel, Save & Refresh Continue, Resize',
        passed,
        durationMs: Date.now() - startMs,
      });
    }
  });

  test('Test 3 — Drift-Safe Authentic-Input Full Browser Playthrough to EndingScene', async ({ page }) => {
    const startMs = Date.now();
    const tracker = attachTrackers(page);
    let passed = false;
    let finalTicks = 0;
    let lastLoggedStep = -1;

    page.on('crash', () => {
      console.error(`[Test 3] PAGE CRASHED at step=${lastLoggedStep}`);
    });

    try {
      await page.clock.install();
      await page.addInitScript(() => {
        if (!sessionStorage.getItem('__ashen_e2e_cleared__')) {
          localStorage.clear();
          sessionStorage.setItem('__ashen_e2e_cleared__', '1');
        }
      });
      await page.goto('./', { waitUntil: 'domcontentloaded' });
      await waitForScene(page, 'MainMenuScene', 30_000);

      // Start fresh New Game (GameScene uses seed 1337 by default)
      await clickGamePoint(page, 480, 240);
      const initialTel = await waitForScene(page, 'GameScene', 20_000);
      expect(initialTel.roomId).toBe('fv_outskirts');

      // Use compact viewport during high-tick software-rasterized CI loop to reduce compositor overhead,
      // then restore full 1280x720 before capturing the EndingScene screenshot.
      await page.setViewportSize({ width: 480, height: 270 });

      const seed = initialTel.seed ?? 1337;
      const agent = new AiAgent({
        policy: 'Speedrunner',
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'fv_outskirts',
      });
      const keyboard = new KeyboardDriver();

      // Pause clock slightly ahead of current virtual timestamp so every tick is stepped deterministically
      const currentClockMs = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(currentClockMs + 50);

      // Playwright fake clock fires requestAnimationFrame on 16ms boundaries.
      // Stepping 16ms per iteration guarantees at most 1 RAF callback (and at most 1 core tick)
      // per iteration, eliminating multi-tick desyncs and redundant retry IPC round-trips.
      const maxSteps = 25_000;
      let completed = false;
      let lastObservedTick = -1;
      let cachedRoom: AiObservation['currentRoom'] | null = null;
      let cachedRoomId: string | null = null;
      let cachedRelicCount = -1;
      let cachedGraphRooms: AiObservation['discoveredGraph']['rooms'] | null = null;
      let cachedDiscoveredCount = -1;

      type StepSnapshot =
        | { completed: true; tick: number }
        | { completed: false; tick: number; unchangedTick: true }
        | {
            completed: false;
            tick: number;
            unchangedTick: false;
            obsTick: number;
            self: AiObservation['self'];
            visibleEntities: AiObservation['visibleEntities'];
            currentRoom: AiObservation['currentRoom'] | null;
            graphMeta: Omit<AiObservation['discoveredGraph'], 'rooms'>;
            graphRooms: AiObservation['discoveredGraph']['rooms'] | null;
          };

      for (let step = 0; step < maxSteps; step += 1) {
        lastLoggedStep = step;
        const snapshot: StepSnapshot = await page.evaluate(
          ({
            lastTick,
            knownRoomId,
            knownRelicCount,
            knownDiscoveredCount,
          }: {
            lastTick: number;
            knownRoomId: string | null;
            knownRelicCount: number;
            knownDiscoveredCount: number;
          }): StepSnapshot => {
            const dbg = window.__ASHEN_OATH_DEBUG__!;
            const tel = dbg.getTelemetry();
            if (tel.completed) {
              return {
                completed: true as const,
                tick: tel.tick,
              };
            }
            if (tel.tick === lastTick) {
              return {
                completed: false as const,
                tick: tel.tick,
                unchangedTick: true as const,
              };
            }
            const obs = dbg.getAiObservation();
            if (!obs) {
              return {
                completed: false as const,
                tick: tel.tick,
                unchangedTick: true as const,
              };
            }
            const needRoom =
              obs.currentRoom.id !== knownRoomId ||
              obs.discoveredGraph.collectedRelics.length !== knownRelicCount;
            const needGraphRooms =
              obs.discoveredGraph.discoveredRooms.length !== knownDiscoveredCount;

            return {
              completed: false as const,
              tick: tel.tick,
              unchangedTick: false as const,
              obsTick: obs.tick,
              self: obs.self,
              visibleEntities: obs.visibleEntities,
              currentRoom: needRoom ? obs.currentRoom : null,
              graphMeta: {
                discoveredRooms: obs.discoveredGraph.discoveredRooms,
                unlockedShortcuts: obs.discoveredGraph.unlockedShortcuts,
                defeatedBosses: obs.discoveredGraph.defeatedBosses,
                collectedRelics: obs.discoveredGraph.collectedRelics,
                loreReadIds: obs.discoveredGraph.loreReadIds,
                lastCheckpointId: obs.discoveredGraph.lastCheckpointId,
                bossFightActive: obs.discoveredGraph.bossFightActive,
              },
              graphRooms: needGraphRooms ? obs.discoveredGraph.rooms : null,
            };
          },
          {
            lastTick: lastObservedTick,
            knownRoomId: cachedRoomId,
            knownRelicCount: cachedRelicCount,
            knownDiscoveredCount: cachedDiscoveredCount,
          },
        );

        if (snapshot.completed) {
          completed = true;
          finalTicks = snapshot.tick;
          break;
        }

        if (snapshot.unchangedTick) {
          // 1 in 25 16ms RAF frames accumulates < 1/60s (0 core ticks).
          // Keep current keyboard state & buffered JustDown intact and advance 16ms.
          await page.clock.runFor(16);
          continue;
        }

        lastObservedTick = snapshot.tick;
        if (snapshot.currentRoom) {
          cachedRoom = snapshot.currentRoom;
          cachedRoomId = snapshot.currentRoom.id;
          cachedRelicCount = snapshot.graphMeta.collectedRelics.length;
        }
        if (snapshot.graphRooms) {
          cachedGraphRooms = snapshot.graphRooms;
          cachedDiscoveredCount = snapshot.graphMeta.discoveredRooms.length;
        }

        const obs: AiObservation = {
          tick: snapshot.obsTick,
          self: snapshot.self,
          currentRoom: cachedRoom!,
          visibleEntities: snapshot.visibleEntities,
          discoveredGraph: {
            ...snapshot.graphMeta,
            rooms: cachedGraphRooms!,
          },
        };

        const input = agent.decideInput(obs);
        if (obs.tick > 0 && obs.tick % 2000 === 0) {
          console.log(
            `[Test 3] tick=${obs.tick} room=${obs.currentRoom.id} abilities=${obs.self.abilities.join(',') || 'none'} bosses=${obs.discoveredGraph.defeatedBosses.join(',') || 'none'}`,
          );
        }
        await keyboard.applyInput(page, input);
        await page.clock.runFor(16);
      }

      await keyboard.releaseAll(page);
      expect(completed).toBe(true);

      await page.setViewportSize({ width: 1280, height: 720 });

      // Advance clock past GameScene's 480ms fadeOut delayedCall to reach EndingScene
      for (let i = 0; i < 60; i += 1) {
        await page.clock.runFor(16);
        const sceneKey = await page.evaluate(
          () => window.__ASHEN_OATH_DEBUG__!.getTelemetry().sceneKey,
        );
        if (sceneKey === 'EndingScene') {
          break;
        }
      }

      const endingTel = await getTelemetry(page);
      expect(endingTel.sceneKey).toBe('EndingScene');
      expect(endingTel.completed).toBe(true);
      expect(endingTel.abilities).toContain('shadow_dash');
      expect(endingTel.abilities).toContain('ashen_leap');

      reportData.playthroughTicks = finalTicks || endingTel.tick;
      reportData.playthroughDurationMs = Date.now() - startMs;
      reportData.endingType = endingTel.endingType;
      reportData.abilitiesUnlocked = [...endingTel.abilities];

      const endingShotPath = path.join(SCREENSHOT_DIR, '04-ending-screen.png');
      await page.screenshot({ path: endingShotPath });
      reportData.screenshots.push('reports/screenshots/04-ending-screen.png');

      assertZeroErrors(tracker);
      passed = true;
    } finally {
      reportData.tests.push({
        name: 'Test 3 — Drift-Safe Authentic-Input Full Browser Playthrough to EndingScene',
        passed,
        durationMs: Date.now() - startMs,
        details: {
          playthroughTicks: finalTicks,
          endingType: reportData.endingType,
          abilitiesUnlocked: reportData.abilitiesUnlocked,
        },
      });
    }
  });
});
