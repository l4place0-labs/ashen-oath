import { EMPTY_INPUT, packInput, type InputRun, type PlayerInput } from '../core/types/input.js';
import type { AiObservation } from '../core/types/snapshot.js';
import type { TacticalIntent } from './TacticalPlanner.js';

type ActiveSequence =
  | {
      kind: 'jump';
      targetX: number;
      targetY: number;
      startY: number;
      step: number;
      steerDelayTicks: number;
    }
  | {
      kind: 'double_jump';
      targetX: number;
      targetY: number;
      step: number;
      secondJumped: boolean;
      steerDelayTicks: number;
    }
  | {
      kind: 'chasm_jump_dash';
      dir: 1 | -1;
      targetX: number;
      step: number;
      doubleJumped: boolean;
      dashed: boolean;
    }
  | {
      kind: 'drop_through';
      step: number;
    };

export class ReplayRecorder {
  private readonly runs: InputRun[] = [];
  private totalTicks = 0;

  record(input: PlayerInput): void {
    const mask = packInput(input);
    this.totalTicks += 1;
    const last = this.runs[this.runs.length - 1];
    if (last && last.mask === mask) {
      last.count += 1;
    } else {
      this.runs.push({ mask, count: 1 });
    }
  }

  getRuns(): InputRun[] {
    return this.runs.map((r) => ({ ...r }));
  }

  getTotalTicks(): number {
    return this.totalTicks;
  }

  reset(): void {
    this.runs.length = 0;
    this.totalTicks = 0;
  }
}

export class ActionController {
  private sequence: ActiveSequence | null = null;
  private lastRoomId: string | null = null;
  private stuckTicks = 0;
  private lastProgressX = 0;
  private lastProgressY = 0;

  reset(): void {
    this.sequence = null;
    this.lastRoomId = null;
    this.stuckTicks = 0;
    this.lastProgressX = 0;
    this.lastProgressY = 0;
  }

  /**
   * Produces a valid PlayerInput for the current tick from a TacticalIntent,
   * managing multi-tick jump/double-jump/chasm-dash/drop-through sequences.
   */
  step(obs: AiObservation, intent: TacticalIntent): PlayerInput {
    const self = obs.self;

    // Clear active platforming sequence on room transition or death/hit
    if (this.lastRoomId !== obs.currentRoom.id) {
      this.lastRoomId = obs.currentRoom.id;
      this.sequence = null;
      this.stuckTicks = 0;
    }
    if (self.state === 'Death' || self.state === 'Hit') {
      this.sequence = null;
      return { ...EMPTY_INPUT };
    }

    // Track horizontal/vertical progress for anti-stuck recovery during traversal
    const px = self.x + self.w * 0.5;
    const py = self.y + self.h;
    if (Math.abs(px - this.lastProgressX) > 6 || Math.abs(py - this.lastProgressY) > 6) {
      this.lastProgressX = px;
      this.lastProgressY = py;
      this.stuckTicks = 0;
    } else if (intent.kind === 'navigate') {
      this.stuckTicks += 1;
    } else {
      this.stuckTicks = 0;
    }

    // Continue active atomic platforming sequence (unless interrupted by urgent combat/dodge/heal)
    const isUrgentCombat =
      intent.kind === 'dodge' ||
      intent.kind === 'block' ||
      intent.kind === 'heal' ||
      intent.kind === 'light_attack' ||
      intent.kind === 'heavy_attack' ||
      intent.kind === 'shadow_dash';

    if (this.sequence && !isUrgentCombat) {
      const seqInput = this.stepSequence(obs, this.sequence);
      if (seqInput !== null) {
        return seqInput;
      }
    } else if (isUrgentCombat && this.sequence?.kind !== 'chasm_jump_dash') {
      this.sequence = null;
    }

    // Anti-stuck hop if navigation stalls for > 50 ticks on a corner/ledge
    if (this.stuckTicks > 50 && self.grounded && intent.kind === 'navigate') {
      this.stuckTicks = 0;
      return {
        ...EMPTY_INPUT,
        right: intent.waypoint.x >= px,
        left: intent.waypoint.x < px,
        jumpPressed: true,
        jumpHeld: true,
      };
    }

    switch (intent.kind) {
      case 'heal':
        return { ...EMPTY_INPUT, healPressed: true };

      case 'light_attack':
        return {
          ...EMPTY_INPUT,
          left: intent.facing === -1,
          right: intent.facing === 1,
          lightAttackPressed: true,
        };

      case 'heavy_attack':
        return {
          ...EMPTY_INPUT,
          left: intent.facing === -1,
          right: intent.facing === 1,
          heavyAttackPressed: true,
        };

      case 'dodge':
        return {
          ...EMPTY_INPUT,
          left: intent.dir === -1,
          right: intent.dir === 1,
          dodgePressed: true,
        };

      case 'shadow_dash':
        return {
          ...EMPTY_INPUT,
          left: intent.dir === -1,
          right: intent.dir === 1,
          abilityPressed: true,
        };

      case 'block':
        // Must face threat before locking into Block (Block prevents turning)
        if (self.facing !== intent.facing && self.state !== 'Block') {
          return {
            ...EMPTY_INPUT,
            left: intent.facing === -1,
            right: intent.facing === 1,
          };
        }
        return {
          ...EMPTY_INPUT,
          blockHeld: true,
        };

      case 'jump_evade': {
        const px = self.x + self.w * 0.5;
        const py = self.y + self.h;
        if (self.grounded) {
          this.sequence = {
            kind: 'jump',
            targetX: px + intent.dir * 84,
            targetY: py,
            startY: py,
            step: 0,
            steerDelayTicks: intent.dir === 0 ? 10 : 0,
          };
          return this.stepSequence(obs, this.sequence) ?? { ...EMPTY_INPUT };
        }
        return {
          ...EMPTY_INPUT,
          left: intent.dir === -1,
          right: intent.dir === 1,
          jumpHeld: self.vy < -40,
        };
      }

      case 'interact':
        return { ...EMPTY_INPUT, interactPressed: true };

      case 'move':
        return {
          ...EMPTY_INPUT,
          left: intent.dir === -1,
          right: intent.dir === 1,
        };

      case 'navigate':
        return this.executeNavigate(obs, intent.waypoint);
    }
  }

  private executeNavigate(
    obs: AiObservation,
    wp: Extract<TacticalIntent, { kind: 'navigate' }>['waypoint'],
  ): PlayerInput {
    const self = obs.self;
    const px = self.x + self.w * 0.5;
    const py = self.y + self.h;

    if (wp.kind === 'shadow_dash') {
      const dir: 1 | -1 = wp.facing ?? (wp.x >= px ? 1 : -1);
      if (self.facing !== dir) {
        return {
          ...EMPTY_INPUT,
          left: dir === -1,
          right: dir === 1,
        };
      }
      if (self.shadowDashCooldownTicks === 0 && self.stamina >= 18) {
        return {
          ...EMPTY_INPUT,
          left: dir === -1,
          right: dir === 1,
          abilityPressed: true,
        };
      }
      return { ...EMPTY_INPUT };
    }

    if (wp.kind === 'drop_through') {
      this.sequence = { kind: 'drop_through', step: 0 };
      return this.stepSequence(obs, this.sequence) ?? { ...EMPTY_INPUT };
    }

    if (wp.kind === 'chasm_jump_dash') {
      const dir: 1 | -1 = wp.x >= px ? 1 : -1;
      // Wait for stamina & cooldown before launching across 352px chasm
      if (self.stamina < 22 || self.shadowDashCooldownTicks > 0 || !self.grounded) {
        return { ...EMPTY_INPUT };
      }
      this.sequence = {
        kind: 'chasm_jump_dash',
        dir,
        targetX: wp.x,
        step: 0,
        doubleJumped: false,
        dashed: false,
      };
      return this.stepSequence(obs, this.sequence) ?? { ...EMPTY_INPUT };
    }

    if (wp.kind === 'double_jump') {
      if (!self.grounded) {
        return {
          ...EMPTY_INPUT,
          left: wp.x < px - 8,
          right: wp.x > px + 8,
        };
      }
      this.sequence = {
        kind: 'double_jump',
        targetX: wp.x,
        targetY: wp.y,
        step: 0,
        secondJumped: false,
        steerDelayTicks: wp.steerDelayTicks ?? (Math.abs(wp.x - px) < 40 ? 4 : 0),
      };
      return this.stepSequence(obs, this.sequence) ?? { ...EMPTY_INPUT };
    }

    if (wp.kind === 'jump') {
      if (!self.grounded) {
        return {
          ...EMPTY_INPUT,
          left: wp.x < px - 8,
          right: wp.x > px + 8,
        };
      }
      const rise = py - wp.y;
      const dx = Math.abs(wp.x - px);
      const steerDelayTicks = wp.steerDelayTicks ?? (rise >= 60 && dx <= 105 ? 5 : 0);
      this.sequence = {
        kind: 'jump',
        targetX: wp.x,
        targetY: wp.y,
        startY: py,
        step: 0,
        steerDelayTicks,
      };
      return this.stepSequence(obs, this.sequence) ?? { ...EMPTY_INPUT };
    }

    // Walk
    const diffX = wp.x - px;
    if (Math.abs(diffX) <= 6) {
      return { ...EMPTY_INPUT };
    }
    return {
      ...EMPTY_INPUT,
      left: diffX < 0,
      right: diffX > 0,
    };
  }

  private stepSequence(obs: AiObservation, seq: ActiveSequence): PlayerInput | null {
    const self = obs.self;
    const px = self.x + self.w * 0.5;
    const py = self.y + self.h;

    if (seq.kind === 'drop_through') {
      seq.step += 1;
      if (seq.step > 12) {
        this.sequence = null;
        return null;
      }
      return {
        ...EMPTY_INPUT,
        down: seq.step === 1,
        jumpPressed: seq.step === 1,
      };
    }

    if (seq.kind === 'jump') {
      const s = seq.step;
      seq.step += 1;

      if ((s >= 8 && self.grounded) || s > 68) {
        this.sequence = null;
        return null;
      }

      const steerAllowed = s >= seq.steerDelayTicks;
      const diffX = seq.targetX - px;
      const moveLeft = steerAllowed && diffX < -6;
      const moveRight = steerAllowed && diffX > 6;

      return {
        ...EMPTY_INPUT,
        left: moveLeft,
        right: moveRight,
        jumpPressed: s === 0,
        jumpHeld: s === 0 || self.vy < -40,
      };
    }

    if (seq.kind === 'double_jump') {
      const s = seq.step;
      seq.step += 1;

      if ((s >= 10 && self.grounded) || s > 90) {
        this.sequence = null;
        return null;
      }

      let triggerSecond = false;
      if (!seq.secondJumped && !self.grounded && s >= 16 && self.vy >= -25) {
        // Trigger second jump if still below target surface or horizontally far
        if (py > seq.targetY - 12 || Math.abs(seq.targetX - px) > 30) {
          triggerSecond = true;
          seq.secondJumped = true;
        }
      }

      const steerDelay = seq.steerDelayTicks;
      const diffX = seq.targetX - px;
      const moveLeft = s >= steerDelay && diffX < -6;
      const moveRight = s >= steerDelay && diffX > 6;

      return {
        ...EMPTY_INPUT,
        left: moveLeft,
        right: moveRight,
        jumpPressed: s === 0 || triggerSecond,
        jumpHeld: s === 0 || triggerSecond || self.vy < -20,
      };
    }

    if (seq.kind === 'chasm_jump_dash') {
      const s = seq.step;
      seq.step += 1;

      if ((s >= 12 && self.grounded) || s > 130) {
        this.sequence = null;
        return null;
      }

      let triggerSecond = false;
      if (!seq.doubleJumped && !self.grounded && s >= 20 && self.vy >= -15) {
        triggerSecond = true;
        seq.doubleJumped = true;
      }

      let triggerDash = false;
      if (seq.doubleJumped && !seq.dashed && !self.grounded && s >= 44 && self.vy >= -10) {
        triggerDash = true;
        seq.dashed = true;
      }

      return {
        ...EMPTY_INPUT,
        left: seq.dir === -1,
        right: seq.dir === 1,
        jumpPressed: s === 0 || triggerSecond,
        jumpHeld: s === 0 || triggerSecond || self.vy < 0,
        abilityPressed: triggerDash,
      };
    }

    return null;
  }
}
