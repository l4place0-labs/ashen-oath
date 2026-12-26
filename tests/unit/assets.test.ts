import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASSET_MANIFEST,
  ASSET_BY_KEY,
  AUDIO_ASSETS,
  BOSS_ANIM_FRAMES,
  ENEMY_ANIM_FRAMES,
  FX_FRAMES,
  IMAGE_ASSETS,
  NPCS_PROPS_FRAMES,
  PLAYER_ANIM_FRAMES,
  SPRITESHEET_ASSETS,
  UI_ICON_FRAMES,
} from '../../src/game/assets/assetManifest';

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const PUBLIC_DIR = path.join(WORKSPACE_ROOT, 'public');
const PUBLIC_ASSETS_DIR = path.join(PUBLIC_DIR, 'assets');

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.toString('ascii', 12, 16)).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function readWavHeader(filePath: string): {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataSize: number;
} {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(44);
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.toString('ascii', 8, 12)).toBe('WAVE');
  expect(buf.toString('ascii', 12, 16)).toBe('fmt ');
  const audioFormat = buf.readUInt16LE(20);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  expect(buf.toString('ascii', 36, 40)).toBe('data');
  const dataSize = buf.readUInt32LE(40);
  expect(buf.length).toBe(44 + dataSize);
  return { audioFormat, channels, sampleRate, bitsPerSample, dataSize };
}

function collectFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('ASHEN OATH Asset Manifest & Generated Files', () => {
  it('defines unique keys and relative paths without leading slashes', () => {
    const keys = new Set<string>();
    const paths = new Set<string>();
    for (const entry of ASSET_MANIFEST) {
      expect(entry.path.startsWith('assets/')).toBe(true);
      expect(keys.has(entry.key)).toBe(false);
      expect(paths.has(entry.path)).toBe(false);
      keys.add(entry.key);
      paths.add(entry.path);
    }
    expect(ASSET_MANIFEST.length).toBe(IMAGE_ASSETS.length + SPRITESHEET_ASSETS.length + AUDIO_ASSETS.length);
  });

  it('verifies every manifest image and spritesheet exists with valid PNG headers and exact dimensions', () => {
    for (const img of IMAGE_ASSETS) {
      const fullPath = path.join(PUBLIC_DIR, img.path);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
      const dims = readPngDimensions(fullPath);
      expect(dims.width).toBe(img.width);
      expect(dims.height).toBe(img.height);
    }

    for (const sheet of SPRITESHEET_ASSETS) {
      const fullPath = path.join(PUBLIC_DIR, sheet.path);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
      const dims = readPngDimensions(fullPath);
      expect(dims.width).toBe(sheet.width);
      expect(dims.height).toBe(sheet.height);
      expect(dims.width).toBe(sheet.frameWidth * sheet.cols);
      expect(dims.height).toBe(sheet.frameHeight * sheet.rows);
      expect(sheet.totalFrames).toBe(sheet.cols * sheet.rows);
    }
  });

  it('verifies every manifest audio file exists with valid 22050Hz 16-bit PCM WAV headers', () => {
    for (const audio of AUDIO_ASSETS) {
      const fullPath = path.join(PUBLIC_DIR, audio.path);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(44);
      const wav = readWavHeader(fullPath);
      expect(wav.audioFormat).toBe(1);
      expect(wav.channels).toBe(1);
      expect(wav.sampleRate).toBe(audio.sampleRate);
      expect(wav.bitsPerSample).toBe(audio.bitsPerSample);
      expect(wav.dataSize).toBeGreaterThan(0);
    }
  });

  it('ensures zero orphan files exist under public/assets/ outside ASSET_MANIFEST', () => {
    expect(fs.existsSync(PUBLIC_ASSETS_DIR)).toBe(true);
    const onDisk = collectFilesRecursive(PUBLIC_ASSETS_DIR).map((absPath) =>
      path.relative(PUBLIC_DIR, absPath).replace(/\\/g, '/')
    );
    const manifestPaths = new Set(ASSET_MANIFEST.map((entry) => entry.path));

    for (const rel of onDisk) {
      expect(manifestPaths.has(rel)).toBe(true);
    }
    expect(onDisk.length).toBe(manifestPaths.size);
  });

  it('validates all animation and atlas frame indices stay within sheet bounds', () => {
    const playerEntry = ASSET_BY_KEY.player;
    expect(playerEntry.kind).toBe('spritesheet');
    if (playerEntry.kind === 'spritesheet') {
      for (const range of Object.values(PLAYER_ANIM_FRAMES)) {
        expect(range.start).toBeGreaterThanOrEqual(0);
        expect(range.end).toBeLessThan(playerEntry.totalFrames);
        expect(range.start).toBeLessThanOrEqual(range.end);
      }
    }

    for (const enemyKey of ['hollow_soldier', 'cursed_archer', 'grave_hound', 'cathedral_knight']) {
      const entry = ASSET_BY_KEY[enemyKey];
      expect(entry.kind).toBe('spritesheet');
      if (entry.kind === 'spritesheet') {
        for (const range of Object.values(ENEMY_ANIM_FRAMES)) {
          expect(range.end).toBeLessThan(entry.totalFrames);
        }
      }
    }

    for (const bossKey of ['crimson_paladin', 'ashen_king']) {
      const entry = ASSET_BY_KEY[bossKey];
      expect(entry.kind).toBe('spritesheet');
      if (entry.kind === 'spritesheet') {
        for (const range of Object.values(BOSS_ANIM_FRAMES)) {
          expect(range.end).toBeLessThan(entry.totalFrames);
        }
      }
    }

    const npcsEntry = ASSET_BY_KEY.npcs_props;
    if (npcsEntry.kind === 'spritesheet') {
      for (const idx of Object.values(NPCS_PROPS_FRAMES)) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(npcsEntry.totalFrames);
      }
    }

    const fxEntry = ASSET_BY_KEY.fx_sheet;
    if (fxEntry.kind === 'spritesheet') {
      for (const idx of Object.values(FX_FRAMES)) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(fxEntry.totalFrames);
      }
    }

    const iconsEntry = ASSET_BY_KEY.ui_icons;
    if (iconsEntry.kind === 'spritesheet') {
      for (const idx of Object.values(UI_ICON_FRAMES)) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(iconsEntry.totalFrames);
      }
    }
  });
});
