export interface ImageAssetEntry {
  readonly key: string;
  readonly path: string;
  readonly kind: 'image';
  readonly width: number;
  readonly height: number;
}

export interface SpritesheetAssetEntry {
  readonly key: string;
  readonly path: string;
  readonly kind: 'spritesheet';
  readonly width: number;
  readonly height: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly cols: number;
  readonly rows: number;
  readonly totalFrames: number;
}

export interface AudioAssetEntry {
  readonly key: string;
  readonly path: string;
  readonly kind: 'audio';
  readonly sampleRate: 22050;
  readonly bitsPerSample: 16;
  readonly category: 'bgm' | 'sfx';
}

export type AssetEntry = ImageAssetEntry | SpritesheetAssetEntry | AudioAssetEntry;

export interface FrameRange {
  readonly start: number;
  readonly end: number;
  readonly frameRate: number;
  readonly repeat: number;
}

export const IMAGE_ASSETS: readonly ImageAssetEntry[] = [
  {
    key: 'bg_far',
    path: 'assets/backgrounds/bg_far.png',
    kind: 'image',
    width: 480,
    height: 270,
  },
  {
    key: 'bg_mid',
    path: 'assets/backgrounds/bg_mid.png',
    kind: 'image',
    width: 480,
    height: 270,
  },
  {
    key: 'bg_near',
    path: 'assets/backgrounds/bg_near.png',
    kind: 'image',
    width: 480,
    height: 270,
  },
  {
    key: 'menu_bg',
    path: 'assets/backgrounds/menu_bg.png',
    kind: 'image',
    width: 960,
    height: 540,
  },
  {
    key: 'logo_ashen_oath',
    path: 'assets/ui/logo_ashen_oath.png',
    kind: 'image',
    width: 420,
    height: 128,
  },
] as const;

export const SPRITESHEET_ASSETS: readonly SpritesheetAssetEntry[] = [
  {
    key: 'player',
    path: 'assets/sprites/player.png',
    kind: 'spritesheet',
    width: 384,
    height: 288,
    frameWidth: 48,
    frameHeight: 48,
    cols: 8,
    rows: 6,
    totalFrames: 48,
  },
  {
    key: 'hollow_soldier',
    path: 'assets/sprites/hollow_soldier.png',
    kind: 'spritesheet',
    width: 288,
    height: 144,
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 3,
    totalFrames: 18,
  },
  {
    key: 'cursed_archer',
    path: 'assets/sprites/cursed_archer.png',
    kind: 'spritesheet',
    width: 288,
    height: 144,
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 3,
    totalFrames: 18,
  },
  {
    key: 'grave_hound',
    path: 'assets/sprites/grave_hound.png',
    kind: 'spritesheet',
    width: 288,
    height: 144,
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 3,
    totalFrames: 18,
  },
  {
    key: 'cathedral_knight',
    path: 'assets/sprites/cathedral_knight.png',
    kind: 'spritesheet',
    width: 288,
    height: 144,
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 3,
    totalFrames: 18,
  },
  {
    key: 'crimson_paladin',
    path: 'assets/sprites/crimson_paladin.png',
    kind: 'spritesheet',
    width: 480,
    height: 320,
    frameWidth: 80,
    frameHeight: 80,
    cols: 6,
    rows: 4,
    totalFrames: 24,
  },
  {
    key: 'ashen_king',
    path: 'assets/sprites/ashen_king.png',
    kind: 'spritesheet',
    width: 576,
    height: 384,
    frameWidth: 96,
    frameHeight: 96,
    cols: 6,
    rows: 4,
    totalFrames: 24,
  },
  {
    key: 'npcs_props',
    path: 'assets/sprites/npcs_props.png',
    kind: 'spritesheet',
    width: 256,
    height: 64,
    frameWidth: 32,
    frameHeight: 32,
    cols: 8,
    rows: 2,
    totalFrames: 16,
  },
  {
    key: 'fx_sheet',
    path: 'assets/sprites/fx_sheet.png',
    kind: 'spritesheet',
    width: 256,
    height: 64,
    frameWidth: 32,
    frameHeight: 32,
    cols: 8,
    rows: 2,
    totalFrames: 16,
  },
  {
    key: 'tileset_gothic',
    path: 'assets/tiles/tileset_gothic.png',
    kind: 'spritesheet',
    width: 256,
    height: 128,
    frameWidth: 32,
    frameHeight: 32,
    cols: 8,
    rows: 4,
    totalFrames: 32,
  },
  {
    key: 'ui_icons',
    path: 'assets/ui/ui_icons.png',
    kind: 'spritesheet',
    width: 192,
    height: 24,
    frameWidth: 24,
    frameHeight: 24,
    cols: 8,
    rows: 1,
    totalFrames: 8,
  },
] as const;

export const AUDIO_ASSETS: readonly AudioAssetEntry[] = [
  { key: 'bgm_menu', path: 'assets/audio/bgm_menu.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'bgm' },
  { key: 'bgm_explore', path: 'assets/audio/bgm_explore.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'bgm' },
  { key: 'bgm_boss', path: 'assets/audio/bgm_boss.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'bgm' },
  { key: 'sfx_slash', path: 'assets/audio/sfx_slash.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_heavy', path: 'assets/audio/sfx_heavy.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_hit', path: 'assets/audio/sfx_hit.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_dodge', path: 'assets/audio/sfx_dodge.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_block', path: 'assets/audio/sfx_block.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_heal', path: 'assets/audio/sfx_heal.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_death', path: 'assets/audio/sfx_death.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_telegraph', path: 'assets/audio/sfx_telegraph.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_ability', path: 'assets/audio/sfx_ability.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_checkpoint', path: 'assets/audio/sfx_checkpoint.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
  { key: 'sfx_victory', path: 'assets/audio/sfx_victory.wav', kind: 'audio', sampleRate: 22050, bitsPerSample: 16, category: 'sfx' },
] as const;

export const ASSET_MANIFEST: readonly AssetEntry[] = [
  ...IMAGE_ASSETS,
  ...SPRITESHEET_ASSETS,
  ...AUDIO_ASSETS,
] as const;

export const ALL_ASSET_PATHS: readonly string[] = ASSET_MANIFEST.map((entry) => entry.path);

export const ASSET_BY_KEY: Readonly<Record<string, AssetEntry>> = Object.fromEntries(
  ASSET_MANIFEST.map((entry) => [entry.key, entry])
);

export const PLAYER_ANIM_FRAMES: Readonly<Record<string, FrameRange>> = {
  Idle: { start: 0, end: 3, frameRate: 6, repeat: -1 },
  Run: { start: 4, end: 11, frameRate: 12, repeat: -1 },
  Jump: { start: 12, end: 13, frameRate: 8, repeat: 0 },
  Fall: { start: 14, end: 15, frameRate: 8, repeat: -1 },
  Land: { start: 16, end: 17, frameRate: 12, repeat: 0 },
  LightAttack: { start: 18, end: 21, frameRate: 14, repeat: 0 },
  HeavyAttack: { start: 22, end: 26, frameRate: 12, repeat: 0 },
  Dodge: { start: 27, end: 30, frameRate: 14, repeat: 0 },
  Block: { start: 31, end: 32, frameRate: 8, repeat: -1 },
  Hit: { start: 33, end: 34, frameRate: 10, repeat: 0 },
  Death: { start: 35, end: 39, frameRate: 8, repeat: 0 },
  Heal: { start: 40, end: 43, frameRate: 8, repeat: 0 },
  AbilityAction: { start: 44, end: 47, frameRate: 16, repeat: 0 },
} as const;

export const ENEMY_ANIM_FRAMES: Readonly<Record<'idle' | 'move' | 'telegraph' | 'attack' | 'hit' | 'death', FrameRange>> = {
  idle: { start: 0, end: 2, frameRate: 5, repeat: -1 },
  move: { start: 3, end: 5, frameRate: 8, repeat: -1 },
  telegraph: { start: 6, end: 8, frameRate: 10, repeat: 0 },
  attack: { start: 9, end: 11, frameRate: 12, repeat: 0 },
  hit: { start: 12, end: 14, frameRate: 10, repeat: 0 },
  death: { start: 15, end: 17, frameRate: 8, repeat: 0 },
} as const;

export const BOSS_ANIM_FRAMES: Readonly<Record<'idle' | 'move' | 'telegraph' | 'attack' | 'phase2' | 'death', FrameRange>> = {
  idle: { start: 0, end: 3, frameRate: 6, repeat: -1 },
  move: { start: 4, end: 7, frameRate: 8, repeat: -1 },
  telegraph: { start: 8, end: 11, frameRate: 10, repeat: 0 },
  attack: { start: 12, end: 15, frameRate: 12, repeat: 0 },
  phase2: { start: 16, end: 19, frameRate: 10, repeat: 0 },
  death: { start: 20, end: 23, frameRate: 6, repeat: 0 },
} as const;

export const NPCS_PROPS_FRAMES = {
  checkpointUnlit: 0,
  checkpointLitA: 1,
  checkpointLitB: 2,
  loreTablet: 3,
  leverOff: 4,
  leverOn: 5,
  abilityShrine: 6,
  crimsonRelic: 7,
  emberFlaskRelic: 8,
  pilgrimElara: 9,
  ashenScribe: 10,
  hollowKnightNpc: 11,
  shadowVeilBarrier: 12,
  secretAlcove: 13,
  candelabra: 14,
  royalOathAltar: 15,
} as const;

export const FX_FRAMES = {
  slashArcStart: 0,
  slashArcEnd: 1,
  heavyCleaveStart: 2,
  heavyCleaveEnd: 3,
  shadowAfterimageStart: 4,
  shadowAfterimageEnd: 5,
  bloodOrbStart: 6,
  bloodOrbEnd: 7,
  cursedBoltStart: 8,
  cursedBoltEnd: 9,
  cinderWaveStart: 10,
  cinderWaveEnd: 11,
  emberSpearStart: 12,
  emberSpearEnd: 13,
  healSparkleStart: 14,
  healSparkleEnd: 15,
} as const;

export const TILE_INDICES = {
  forgottenVillage: { top: 0, solid: 1, pillar: 2, trim: 3 },
  ashenChapel: { top: 4, solid: 5, pillar: 6, trim: 7 },
  crimsonCathedral: { top: 8, solid: 9, pillar: 10, trim: 11 },
  silentCatacombs: { top: 12, solid: 13, pillar: 14, trim: 15 },
  ashenCastle: { top: 16, solid: 17, pillar: 18, trim: 19 },
  woodRafterOneWay: 20,
  ironRafterOneWay: 21,
  shadowVeilGate: 22,
  crackedHiddenWall: 23,
  ironFence: 24,
  hangingChain: 25,
  stainedGlass: 26,
  brokenBridge: 27,
  wallTorch: 28,
  crimsonBanner: 29,
  bossGateBars: 30,
  deepVoidStone: 31,
} as const;

export const UI_ICON_FRAMES = {
  heart: 0,
  stamina: 1,
  flask: 2,
  shadowDash: 3,
  ashenLeap: 4,
  sword: 5,
  shield: 6,
  skull: 7,
} as const;
