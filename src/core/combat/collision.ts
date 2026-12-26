import type { Rect } from '../types/common.js';
import type { PlatformDef, RoomDef } from '../types/world.js';

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function isPlatformSolidFor(
  platform: PlatformDef,
  ignoreShadowGates: boolean,
): boolean {
  if (platform.hiddenWall) {
    return false;
  }
  if (platform.shadowGate && ignoreShadowGates) {
    return false;
  }
  return true;
}

export interface PhysicsBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
}

export interface PhysicsStepOptions {
  gravity: number;
  maxFallSpeed: number;
  dt: number;
  ignoreGravity?: boolean;
  ignoreShadowGates?: boolean;
  dropThroughOneWay?: boolean;
}

export interface PhysicsStepResult {
  grounded: boolean;
  hitWall: boolean;
}

export function stepBodyPhysics(
  body: PhysicsBody,
  room: RoomDef,
  options: PhysicsStepOptions,
): PhysicsStepResult {
  const ignoreShadowGates = options.ignoreShadowGates ?? false;
  let hitWall = false;
  let grounded = false;

  // 1. Horizontal step
  body.x += body.vx * options.dt;

  for (const p of room.platforms) {
    if (p.oneWay || !isPlatformSolidFor(p, ignoreShadowGates)) {
      continue;
    }
    if (body.y + body.h > p.y && body.y < p.y + p.h) {
      if (body.x < p.x + p.w && body.x + body.w > p.x) {
        if (body.vx > 0) {
          body.x = p.x - body.w;
          body.vx = 0;
          hitWall = true;
        } else if (body.vx < 0) {
          body.x = p.x + p.w;
          body.vx = 0;
          hitWall = true;
        }
      }
    }
  }

  // Clamp strictly inside horizontal room bounds
  if (body.x < 0) {
    body.x = 0;
    body.vx = 0;
    hitWall = true;
  } else if (body.x + body.w > room.width) {
    body.x = room.width - body.w;
    body.vx = 0;
    hitWall = true;
  }

  // 2. Vertical step
  const prevBottom = body.y + body.h;
  if (!options.ignoreGravity) {
    body.vy = Math.min(options.maxFallSpeed, body.vy + options.gravity * options.dt);
  }
  body.y += body.vy * options.dt;

  for (const p of room.platforms) {
    if (!isPlatformSolidFor(p, ignoreShadowGates)) {
      continue;
    }
    const horizOverlap = body.x + body.w > p.x && body.x < p.x + p.w;
    if (!horizOverlap) {
      continue;
    }

    if (p.oneWay) {
      if (
        !options.dropThroughOneWay &&
        body.vy >= 0 &&
        prevBottom <= p.y + 8 &&
        body.y + body.h >= p.y
      ) {
        body.y = p.y - body.h;
        body.vy = 0;
        grounded = true;
      }
      continue;
    }

    if (body.y + body.h > p.y && body.y < p.y + p.h) {
      if (body.vy >= 0 && prevBottom <= p.y + 18) {
        body.y = p.y - body.h;
        body.vy = 0;
        grounded = true;
      } else if (body.vy < 0 && body.y >= p.y + p.h - 18) {
        body.y = p.y + p.h;
        body.vy = 0;
      } else if (body.vy >= 0) {
        body.y = p.y - body.h;
        body.vy = 0;
        grounded = true;
      } else {
        body.y = p.y + p.h;
        body.vy = 0;
      }
    }
  }

  if (body.y < 0) {
    body.y = 0;
    if (body.vy < 0) body.vy = 0;
  }

  return { grounded, hitWall };
}
