export interface RngSnapshot {
  state: number;
  calls: number;
}

function hashSeedString(seed: number, streamName: string, paramVariantId: string): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  const tag = `${streamName}:${paramVariantId}`;
  for (let i = 0; i < tag.length; i += 1) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return splitMix32(h);
}

export function splitMix32(seed: number): number {
  let z = (seed + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export class SeededRng {
  private state: number;
  private calls = 0;

  constructor(initialState: number) {
    this.state = initialState >>> 0;
  }

  static fromStream(masterSeed: number, streamName: string, paramVariantId: string): SeededRng {
    return new SeededRng(hashSeedString(masterSeed, streamName, paramVariantId));
  }

  /** Mulberry32 step returning float in [0, 1). */
  next(): number {
    this.calls += 1;
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Inclusive integer in [min, max]. */
  int(min: number, max: number): number {
    if (max <= min) {
      return min;
    }
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) {
      throw new Error('Cannot pick from empty array');
    }
    return arr[Math.floor(this.next() * arr.length)]!;
  }

  getState(): RngSnapshot {
    return { state: this.state, calls: this.calls };
  }

  setState(snapshot: RngSnapshot): void {
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls;
  }
}

export function createStreamRng(
  masterSeed: number,
  streamName: string,
  paramVariantId: string,
): SeededRng {
  return SeededRng.fromStream(masterSeed, streamName, paramVariantId);
}
