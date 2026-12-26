import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Ensure subpath build (/ashen-oath/) exists before Playwright starts vite preview,
// without wrapping webServer.command in a shell (`&&`) that can orphan processes on Windows.
if (process.env.TEST_WORKER_INDEX === undefined) {
  const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  const needsBuild =
    !fs.existsSync(distIndex) || !fs.readFileSync(distIndex, 'utf-8').includes('/ashen-oath/');
  if (needsBuild) {
    const res = spawnSync(process.execPath, [path.resolve(process.cwd(), 'scripts', 'build-subpath.mjs')], {
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      throw new Error(`Subpath build failed with exit code ${res.status ?? 1}`);
    }
  }
}

function resolveLocalChromiumExecutable(): string | undefined {
  if (process.env.CI) {
    return undefined;
  }

  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    return undefined;
  }

  const msPlaywrightDir = path.join(localAppData, 'ms-playwright');
  const preferredShellExe = path.join(
    msPlaywrightDir,
    'chromium_headless_shell-1248',
    'chrome-headless-shell-win64',
    'chrome-headless-shell.exe',
  );
  if (fs.existsSync(preferredShellExe)) {
    return preferredShellExe;
  }

  if (fs.existsSync(msPlaywrightDir)) {
    const shellCandidates = fs
      .readdirSync(msPlaywrightDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('chromium_headless_shell-'))
      .map((entry) =>
        path.join(
          msPlaywrightDir,
          entry.name,
          'chrome-headless-shell-win64',
          'chrome-headless-shell.exe',
        ),
      )
      .filter((exePath) => fs.existsSync(exePath))
      .sort()
      .reverse();

    if (shellCandidates.length > 0) {
      return shellCandidates[0];
    }

    const candidates = fs
      .readdirSync(msPlaywrightDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('chromium-'))
      .map((entry) => path.join(msPlaywrightDir, entry.name, 'chrome-win64', 'chrome.exe'))
      .filter((exePath) => fs.existsSync(exePath))
      .sort()
      .reverse();

    if (candidates.length > 0) {
      return candidates[0];
    }
  }

  return undefined;
}

const localExecutablePath = resolveLocalChromiumExecutable();

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 900_000,
  expect: {
    timeout: 20_000,
  },
  globalSetup: './tests/e2e/global-setup.ts',
  reporter: [
    ['list'],
    ['json', { outputFile: 'reports/playwright-raw-results.json' }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173/ashen-oath/',
    headless: true,
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    trace: 'off',
    launchOptions: {
      ...(localExecutablePath ? { executablePath: localExecutablePath } : {}),
      args: [
        '--disable-dev-shm-usage',
        '--mute-audio',
        '--disable-gpu-sandbox',
        ...(process.platform === 'win32' && !process.env.CI
          ? ['--use-gl=angle', '--use-angle=d3d11']
          : []),
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      ],
    },
  },
});
