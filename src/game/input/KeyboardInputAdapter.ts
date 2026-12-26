import Phaser from 'phaser';
import type { PlayerInput } from '../../core/types/input.js';

interface EdgeBuffer {
  jumpPressed: boolean;
  lightAttackPressed: boolean;
  heavyAttackPressed: boolean;
  dodgePressed: boolean;
  healPressed: boolean;
  abilityPressed: boolean;
  interactPressed: boolean;
}

export interface KeyBindingRow {
  readonly action: string;
  readonly schemeA: string;
  readonly schemeB: string;
}

export const CONTROL_BINDING_ROWS: readonly KeyBindingRow[] = [
  { action: 'Move Left / Right', schemeA: 'A / D', schemeB: 'Left / Right' },
  { action: 'Look Up / Drop Down', schemeA: 'W / S', schemeB: 'Up / Down' },
  { action: 'Jump / Ashen Leap', schemeA: 'Space / W', schemeB: 'Up / Space' },
  { action: 'Light Attack', schemeA: 'J', schemeB: 'Z' },
  { action: 'Heavy Attack', schemeA: 'K', schemeB: 'X' },
  { action: 'Block / Parry (Hold)', schemeA: 'L', schemeB: 'C' },
  { action: 'Dodge Roll', schemeA: 'Shift', schemeB: 'Shift' },
  { action: 'Shadow Dash (Ability)', schemeA: 'Q', schemeB: 'V' },
  { action: 'Ember Flask (Heal)', schemeA: 'H', schemeB: 'R' },
  { action: 'Interact / Rest / Read', schemeA: 'E', schemeB: 'F' },
  { action: 'Pause / World Map', schemeA: 'Esc / M', schemeB: 'P / M' },
  { action: 'Fullscreen / QA Telemetry', schemeA: 'F11 / F9', schemeB: 'F11 / `' },
] as const;

export class KeyboardInputAdapter {
  private readonly keys: {
    leftA: Phaser.Input.Keyboard.Key;
    leftB: Phaser.Input.Keyboard.Key;
    rightA: Phaser.Input.Keyboard.Key;
    rightB: Phaser.Input.Keyboard.Key;
    upA: Phaser.Input.Keyboard.Key;
    upB: Phaser.Input.Keyboard.Key;
    downA: Phaser.Input.Keyboard.Key;
    downB: Phaser.Input.Keyboard.Key;
    jumpSpace: Phaser.Input.Keyboard.Key;
    lightA: Phaser.Input.Keyboard.Key;
    lightB: Phaser.Input.Keyboard.Key;
    heavyA: Phaser.Input.Keyboard.Key;
    heavyB: Phaser.Input.Keyboard.Key;
    blockA: Phaser.Input.Keyboard.Key;
    blockB: Phaser.Input.Keyboard.Key;
    dodge: Phaser.Input.Keyboard.Key;
    healA: Phaser.Input.Keyboard.Key;
    healB: Phaser.Input.Keyboard.Key;
    abilityA: Phaser.Input.Keyboard.Key;
    abilityB: Phaser.Input.Keyboard.Key;
    interactA: Phaser.Input.Keyboard.Key;
    interactB: Phaser.Input.Keyboard.Key;
  };

  private readonly pending: EdgeBuffer = {
    jumpPressed: false,
    lightAttackPressed: false,
    heavyAttackPressed: false,
    dodgePressed: false,
    healPressed: false,
    abilityPressed: false,
    interactPressed: false,
  };

  private enabled = true;

  constructor(keyboard: Phaser.Input.Keyboard.KeyboardPlugin) {
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      leftA: keyboard.addKey(K.A, false),
      leftB: keyboard.addKey(K.LEFT, false),
      rightA: keyboard.addKey(K.D, false),
      rightB: keyboard.addKey(K.RIGHT, false),
      upA: keyboard.addKey(K.W, false),
      upB: keyboard.addKey(K.UP, false),
      downA: keyboard.addKey(K.S, false),
      downB: keyboard.addKey(K.DOWN, false),
      jumpSpace: keyboard.addKey(K.SPACE, false),
      lightA: keyboard.addKey(K.J, false),
      lightB: keyboard.addKey(K.Z, false),
      heavyA: keyboard.addKey(K.K, false),
      heavyB: keyboard.addKey(K.X, false),
      blockA: keyboard.addKey(K.L, false),
      blockB: keyboard.addKey(K.C, false),
      dodge: keyboard.addKey(K.SHIFT, false),
      healA: keyboard.addKey(K.H, false),
      healB: keyboard.addKey(K.R, false),
      abilityA: keyboard.addKey(K.Q, false),
      abilityB: keyboard.addKey(K.V, false),
      interactA: keyboard.addKey(K.E, false),
      interactB: keyboard.addKey(K.F, false),
    };
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearBuffers();
    }
  }

  clearBuffers(): void {
    this.pending.jumpPressed = false;
    this.pending.lightAttackPressed = false;
    this.pending.heavyAttackPressed = false;
    this.pending.dodgePressed = false;
    this.pending.healPressed = false;
    this.pending.abilityPressed = false;
    this.pending.interactPressed = false;
  }

  /**
   * Call once per RAF update frame to capture edge-triggered JustDown presses
   * so no press is dropped between RAF and fixed-timestep 60Hz ticks.
   */
  sampleFrame(): void {
    if (!this.enabled) {
      return;
    }
    const JD = Phaser.Input.Keyboard.JustDown;
    if (JD(this.keys.jumpSpace) || JD(this.keys.upA) || JD(this.keys.upB)) {
      this.pending.jumpPressed = true;
    }
    if (JD(this.keys.lightA) || JD(this.keys.lightB)) {
      this.pending.lightAttackPressed = true;
    }
    if (JD(this.keys.heavyA) || JD(this.keys.heavyB)) {
      this.pending.heavyAttackPressed = true;
    }
    if (JD(this.keys.dodge)) {
      this.pending.dodgePressed = true;
    }
    if (JD(this.keys.healA) || JD(this.keys.healB)) {
      this.pending.healPressed = true;
    }
    if (JD(this.keys.abilityA) || JD(this.keys.abilityB)) {
      this.pending.abilityPressed = true;
    }
    if (JD(this.keys.interactA) || JD(this.keys.interactB)) {
      this.pending.interactPressed = true;
    }
  }

  /**
   * Consumes buffered edge presses for a single 60Hz GameCore step.
   */
  consumeStepInput(): PlayerInput {
    if (!this.enabled) {
      return {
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
      };
    }

    const input: PlayerInput = {
      left: this.keys.leftA.isDown || this.keys.leftB.isDown,
      right: this.keys.rightA.isDown || this.keys.rightB.isDown,
      up: this.keys.upA.isDown || this.keys.upB.isDown,
      down: this.keys.downA.isDown || this.keys.downB.isDown,
      jumpPressed: this.pending.jumpPressed,
      jumpHeld: this.keys.jumpSpace.isDown || this.keys.upA.isDown || this.keys.upB.isDown,
      lightAttackPressed: this.pending.lightAttackPressed,
      heavyAttackPressed: this.pending.heavyAttackPressed,
      dodgePressed: this.pending.dodgePressed,
      blockHeld: this.keys.blockA.isDown || this.keys.blockB.isDown,
      healPressed: this.pending.healPressed,
      abilityPressed: this.pending.abilityPressed,
      interactPressed: this.pending.interactPressed,
    };

    this.clearBuffers();
    return input;
  }
}
