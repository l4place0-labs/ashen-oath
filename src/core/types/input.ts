import type { BalanceConfig } from '../config/balance.js';
import type { DeepPartial } from './common.js';

export interface PlayerInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  lightAttackPressed: boolean;
  heavyAttackPressed: boolean;
  dodgePressed: boolean;
  blockHeld: boolean;
  healPressed: boolean;
  abilityPressed: boolean;
  interactPressed: boolean;
}

export const EMPTY_INPUT: Readonly<PlayerInput> = Object.freeze({
  left: false,
  right: false,
  up: false,
  down: false,
  jumpPressed: false,
  jumpHeld: false,
  lightAttackPressed: false,
  heavyAttackPressed: false,
  dodgePressed: false,
  blockHeld: false,
  healPressed: false,
  abilityPressed: false,
  interactPressed: false,
});

const INPUT_KEYS: readonly (keyof PlayerInput)[] = [
  'left',
  'right',
  'up',
  'down',
  'jumpPressed',
  'jumpHeld',
  'lightAttackPressed',
  'heavyAttackPressed',
  'dodgePressed',
  'blockHeld',
  'healPressed',
  'abilityPressed',
  'interactPressed',
];

export function packInput(input: PlayerInput): number {
  let mask = 0;
  for (let i = 0; i < INPUT_KEYS.length; i += 1) {
    if (input[INPUT_KEYS[i]]) {
      mask |= 1 << i;
    }
  }
  return mask;
}

export function unpackInput(mask: number): PlayerInput {
  return {
    left: (mask & (1 << 0)) !== 0,
    right: (mask & (1 << 1)) !== 0,
    up: (mask & (1 << 2)) !== 0,
    down: (mask & (1 << 3)) !== 0,
    jumpPressed: (mask & (1 << 4)) !== 0,
    jumpHeld: (mask & (1 << 5)) !== 0,
    lightAttackPressed: (mask & (1 << 6)) !== 0,
    heavyAttackPressed: (mask & (1 << 7)) !== 0,
    dodgePressed: (mask & (1 << 8)) !== 0,
    blockHeld: (mask & (1 << 9)) !== 0,
    healPressed: (mask & (1 << 10)) !== 0,
    abilityPressed: (mask & (1 << 11)) !== 0,
    interactPressed: (mask & (1 << 12)) !== 0,
  };
}

export interface InputRun {
  mask: number;
  count: number;
}

export interface ReplayData {
  version: 1;
  masterSeed: number;
  paramVariantId: string;
  balanceOverrides?: DeepPartial<BalanceConfig>;
  policyName?: string;
  initialStateHash: string;
  expectedFinalHash: string;
  expectedEventSignature: string[];
  totalTicks: number;
  runs: InputRun[];
}
