import type { AbilityId, BossId, EnemyType, Facing, PlayerState, RoomId } from './common.js';

export interface PlayerRuntimeState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: Facing;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  staminaRegenDelayTicks: number;
  healCharges: number;
  maxHealCharges: number;
  state: PlayerState;
  stateTicks: number;
  grounded: boolean;
  coyoteTicks: number;
  jumpBufferTicks: number;
  dropThroughTicks: number;
  airJumpUsed: boolean;
  airDashUsed: boolean;
  dodgeCooldownTicks: number;
  shadowDashCooldownTicks: number;
  invulnTicks: number;
  parryTicks: number;
  attackHitApplied: boolean;
  healApplied: boolean;
  hitStunDuration: number;
  respawnTimerTicks: number;
  abilities: AbilityId[];
}

export type EnemyAiState =
  | 'patrol'
  | 'chase'
  | 'telegraph'
  | 'attack'
  | 'recover'
  | 'stagger'
  | 'dead';

export interface EnemyRuntimeState {
  id: string;
  roomId: RoomId;
  type: EnemyType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: Facing;
  hp: number;
  maxHp: number;
  poise: number;
  poiseDamage: number;
  aiState: EnemyAiState;
  stateTicks: number;
  attackSubType: number;
  attackHitApplied: boolean;
  patrolMinX: number;
  patrolMaxX: number;
  patrolDir: Facing;
  hitFlashTicks: number;
}

export type BossAttackPattern =
  | 'idle'
  | 'crimson_cleave'
  | 'sanctified_lunge'
  | 'blood_orb_volley'
  | 'plunge_shockwave'
  | 'combo_cleave'
  | 'phase_roar'
  | 'royal_greatsword_arc'
  | 'cinder_wave'
  | 'ash_step_thrust'
  | 'ember_rain'
  | 'twin_oath_combo'
  | 'cinder_nova'
  | 'phase_awakening';

export type BossAiPhaseState =
  | 'dormant'
  | 'approach'
  | 'telegraph'
  | 'attack'
  | 'recover'
  | 'phase_transition'
  | 'stagger'
  | 'defeated';

export interface BossRuntimeState {
  id: BossId;
  roomId: RoomId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: Facing;
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  aiState: BossAiPhaseState;
  pattern: BossAttackPattern;
  stateTicks: number;
  comboStep: number;
  attackHitApplied: boolean;
  startedTick: number;
  arenaMinX: number;
  arenaMaxX: number;
  arenaFloorY: number;
  staggerCooldownTicks: number;
  playerCampTicks: number;
  consecutiveStaggerHits: number;
  invulnerable: boolean;
  hitFlashTicks: number;
}

export type ProjectileKind =
  | 'arrow'
  | 'blood_orb'
  | 'shockwave'
  | 'cinder_wave'
  | 'ember_spear';

export interface ProjectileState {
  id: string;
  sourceId: string;
  owner: 'enemy' | 'boss';
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  damage: number;
  ttlTicks: number;
  delayTicks: number;
}
