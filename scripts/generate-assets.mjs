import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'public', 'assets');

// ============================================================================
// Deterministic PRNG (Mulberry32) - Zero Math.random()
// ============================================================================
function createRng(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(min, max) {
      return Math.floor(this.next() * (max - min + 1)) + min;
    },
    chance(p) {
      return this.next() < p;
    },
  };
}

// ============================================================================
// PNG Encoder (Pure Node.js + zlib)
// ============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgbaData) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0
    rgbaData.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(relPath, canvas) {
  const fullPath = path.join(ASSETS_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const buf = encodePng(canvas.width, canvas.height, canvas.data);
  fs.writeFileSync(fullPath, buf);
}

// ============================================================================
// Pixel Canvas & Drawing Primitives
// ============================================================================
function hex(str, alpha = 255) {
  const clean = str.startsWith('#') ? str.slice(1) : str;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : alpha;
  return [r, g, b, a];
}

function lerpColor(c1, c2, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * k),
    Math.round(c1[1] + (c2[1] - c1[1]) * k),
    Math.round(c1[2] + (c2[2] - c1[2]) * k),
    Math.round(c1[3] + (c2[3] - c1[3]) * k),
  ];
}

class PixelCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4);
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getPixel(x, y) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return [0, 0, 0, 0];
    const idx = (iy * this.width + ix) * 4;
    return [this.data[idx], this.data[idx + 1], this.data[idx + 2], this.data[idx + 3]];
  }

  setPixel(x, y, color) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return;
    const [r, g, b, a] = color;
    if (a === 0) return;
    const idx = (iy * this.width + ix) * 4;
    if (a === 255 || this.data[idx + 3] === 0) {
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = a;
    } else {
      const sa = a / 255;
      const da = this.data[idx + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) return;
      this.data[idx] = Math.round((r * sa + this.data[idx] * da * (1 - sa)) / outA);
      this.data[idx + 1] = Math.round((g * sa + this.data[idx + 1] * da * (1 - sa)) / outA);
      this.data[idx + 2] = Math.round((b * sa + this.data[idx + 2] * da * (1 - sa)) / outA);
      this.data[idx + 3] = Math.round(outA * 255);
    }
  }

  fillRect(x, y, w, h, color) {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = x0 + Math.round(w);
    const y1 = y0 + Math.round(h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, color);
      }
    }
  }

  clearRect(x, y, w, h) {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = x0 + Math.round(w);
    const y1 = y0 + Math.round(h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if (this.inBounds(px, py)) {
          const idx = (py * this.width + px) * 4;
          this.data[idx] = 0;
          this.data[idx + 1] = 0;
          this.data[idx + 2] = 0;
          this.data[idx + 3] = 0;
        }
      }
    }
  }

  clearEllipse(cx, cy, rx, ry) {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / Math.max(0.5, rx);
        const dy = (y - cy) / Math.max(0.5, ry);
        if (dx * dx + dy * dy <= 1.0 && this.inBounds(x, y)) {
          const idx = (y * this.width + x) * 4;
          this.data[idx] = 0;
          this.data[idx + 1] = 0;
          this.data[idx + 2] = 0;
          this.data[idx + 3] = 0;
        }
      }
    }
  }

  fillEllipse(cx, cy, rx, ry, color) {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / Math.max(0.5, rx);
        const dy = (y - cy) / Math.max(0.5, ry);
        if (dx * dx + dy * dy <= 1.0) {
          this.setPixel(x, y, color);
        }
      }
    }
  }

  drawLine(x0, y0, x1, y1, color, thickness = 1) {
    const ix0 = Math.round(x0);
    const iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    let x = ix0;
    let y = iy0;
    while (true) {
      if (thickness <= 1) {
        this.setPixel(x, y, color);
      } else {
        const r = Math.floor(thickness / 2);
        this.fillRect(x - r, y - r, thickness, thickness, color);
      }
      if (x === ix1 && y === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
  }

  fillPolygon(points, color) {
    if (points.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    minY = Math.max(0, Math.floor(minY));
    maxY = Math.min(this.height - 1, Math.ceil(maxY));
    for (let y = minY; y <= maxY; y++) {
      const intersections = [];
      for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const t = (y - y1) / (y2 - y1);
          intersections.push(x1 + t * (x2 - x1));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i < intersections.length - 1; i += 2) {
        const startX = Math.max(0, Math.ceil(intersections[i]));
        const endX = Math.min(this.width - 1, Math.floor(intersections[i + 1]));
        for (let x = startX; x <= endX; x++) {
          this.setPixel(x, y, color);
        }
      }
    }
  }

  blit(src, dstX, dstY) {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const c = src.getPixel(x, y);
        if (c[3] > 0) {
          this.setPixel(dstX + x, dstY + y, c);
        }
      }
    }
  }

  applyOutline(outlineColor) {
    const copy = Buffer.from(this.data);
    const w = this.width;
    const h = this.height;
    const isOpaque = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return copy[(y * w + x) * 4 + 3] > 100;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isOpaque(x, y)) {
          if (isOpaque(x - 1, y) || isOpaque(x + 1, y) || isOpaque(x, y - 1) || isOpaque(x, y + 1)) {
            this.setPixel(x, y, outlineColor);
          }
        }
      }
    }
  }

  applyRimHighlight(highlightColor) {
    const copy = Buffer.from(this.data);
    const w = this.width;
    const h = this.height;
    const isSolid = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return copy[(y * w + x) * 4 + 3] > 180;
    };
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (isSolid(x, y) && !isSolid(x, y - 1) && !isSolid(x - 1, y)) {
          const idx = (y * w + x) * 4;
          const orig = [copy[idx], copy[idx + 1], copy[idx + 2], copy[idx + 3]];
          this.setPixel(x, y, lerpColor(orig, highlightColor, 0.38));
        }
      }
    }
  }

  tintOverlay(color, strength) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const idx = (y * this.width + x) * 4;
        if (this.data[idx + 3] > 20) {
          const c = [this.data[idx], this.data[idx + 1], this.data[idx + 2], this.data[idx + 3]];
          const mixed = lerpColor(c, [color[0], color[1], color[2], c[3]], strength);
          this.data[idx] = mixed[0];
          this.data[idx + 1] = mixed[1];
          this.data[idx + 2] = mixed[2];
        }
      }
    }
  }
}

// ============================================================================
// Shared Gothic Dark Fantasy Palette
// ============================================================================
const PAL = {
  outline: hex('#0b0910'),
  voidBlack: hex('#09070d'),
  ashDark: hex('#1d1a24'),
  ashMid: hex('#343040'),
  ashLight: hex('#565066'),
  steelDark: hex('#2a2f3d'),
  steelMid: hex('#556078'),
  steelLight: hex('#8a98b3'),
  steelRim: hex('#cfd9eb'),
  cloakDark: hex('#3a1019'),
  cloakMid: hex('#6e1928'),
  cloakLight: hex('#a62839'),
  crimsonGlow: hex('#e83b4a'),
  emberDark: hex('#a83b14'),
  emberMid: hex('#eb6f24'),
  emberBright: hex('#ffbe4f'),
  emberWhite: hex('#fff0b8'),
  goldDark: hex('#5e4518'),
  goldMid: hex('#a67e2e'),
  goldLight: hex('#e0b753'),
  boneDark: hex('#595248'),
  boneMid: hex('#998e7c'),
  boneLight: hex('#cfc3ae'),
  shadowPurple: hex('#432459'),
  shadowGlow: hex('#9f5ce6'),
  emeraldHeal: hex('#52d681'),
  mossDark: hex('#1f3827'),
  mossLight: hex('#3c6343'),
};

function drawShadedSword(c, x1, y1, x2, y2, bladeDark, bladeLight, hiltGold, thickness = 2) {
  c.drawLine(x1, y1, x2, y2, bladeDark, thickness + 1);
  c.drawLine(x1, y1, x2, y2, bladeLight, Math.max(1, thickness - 1));
  c.setPixel(x2, y2, PAL.steelRim);
  // Crossguard perpendicular-ish
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(1, Math.hypot(dx, dy));
  const px = (-dy / len) * 3;
  const py = (dx / len) * 3;
  const gx = x1 + (dx / len) * 3;
  const gy = y1 + (dy / len) * 3;
  c.drawLine(gx - px, gy - py, gx + px, gy + py, hiltGold, 2);
  c.fillRect(x1 - 1, y1 - 1, 2, 2, PAL.goldDark);
}

// ============================================================================
// 1. Player Sprite Sheet (48x48, 8 cols x 6 rows = 48 frames)
// ============================================================================
function generatePlayerSheet() {
  const fw = 48;
  const fh = 48;
  const cols = 8;
  const rows = 6;
  const sheet = new PixelCanvas(fw * cols, fh * rows);

  // Frame mapping:
  // 0..3 Idle, 4..11 Run, 12..13 Jump, 14..15 Fall, 16..17 Land,
  // 18..21 LightAttack, 22..26 HeavyAttack, 27..30 Dodge, 31..32 Block,
  // 33..34 Hit, 35..39 Death, 40..43 Heal, 44..47 AbilityAction/ShadowDash
  for (let idx = 0; idx < 48; idx++) {
    const f = new PixelCanvas(fw, fh);
    const cx = 24;
    const groundY = 42;

    let bobY = 0;
    let leanX = 0;
    let cloakWave = 0;
    let legL = -3;
    let legR = 3;
    let legLY = 0;
    let legRY = 0;
    let crouch = 0;
    let swordMode = 'rest';
    let swordPhase = 0;
    let shieldUp = false;
    let isShadow = false;
    let isHeal = false;
    let isHit = false;
    let deathStage = -1;

    if (idx <= 3) {
      // Idle
      bobY = idx === 1 || idx === 2 ? 1 : 0;
      cloakWave = idx % 2 === 0 ? 0 : -1;
    } else if (idx <= 11) {
      // Run (8 frames)
      const p = idx - 4;
      const cycle = Math.sin((p / 8) * Math.PI * 2);
      const cycle2 = Math.cos((p / 8) * Math.PI * 2);
      bobY = Math.abs(cycle2) > 0.7 ? -1 : 1;
      leanX = 2;
      legL = Math.round(cycle * 6);
      legR = Math.round(-cycle * 6);
      legLY = cycle < -0.3 ? -2 : 0;
      legRY = cycle > 0.3 ? -2 : 0;
      cloakWave = -3 - (p % 3);
      swordMode = 'carry';
    } else if (idx <= 13) {
      // Jump
      bobY = -4 - (idx - 12);
      leanX = 1;
      legL = -2;
      legR = 2;
      legLY = -3;
      legRY = -1;
      cloakWave = -2;
    } else if (idx <= 15) {
      // Fall
      bobY = -2;
      legL = -4;
      legR = 4;
      legLY = -2;
      legRY = -2;
      cloakWave = -4;
    } else if (idx <= 17) {
      // Land
      crouch = idx === 16 ? 4 : 2;
      legL = -5;
      legR = 5;
      cloakWave = -2;
    } else if (idx <= 21) {
      // LightAttack (4 frames)
      swordMode = 'light';
      swordPhase = idx - 18;
      leanX = swordPhase >= 1 ? 3 : -1;
      legL = -4;
      legR = 5;
      cloakWave = -3;
    } else if (idx <= 26) {
      // HeavyAttack (5 frames)
      swordMode = 'heavy';
      swordPhase = idx - 22;
      leanX = swordPhase === 0 ? -3 : swordPhase >= 2 ? 4 : 0;
      crouch = swordPhase >= 2 ? 2 : 0;
      legL = -5;
      legR = 6;
      cloakWave = -4;
    } else if (idx <= 30) {
      // Dodge (4 frames)
      const p = idx - 27;
      leanX = 4;
      crouch = p === 1 || p === 2 ? 6 : 3;
      legL = -6;
      legR = 5;
      cloakWave = -7;
      swordMode = 'tucked';
    } else if (idx <= 32) {
      // Block (2 frames)
      shieldUp = true;
      crouch = 1;
      legL = -4;
      legR = 4;
      swordMode = 'guard';
    } else if (idx <= 34) {
      // Hit (2 frames)
      isHit = true;
      leanX = -3;
      bobY = -1;
      legL = -3;
      legR = 4;
    } else if (idx <= 39) {
      // Death (5 frames)
      deathStage = idx - 35;
    } else if (idx <= 43) {
      // Heal (4 frames)
      isHeal = true;
      swordPhase = idx - 40;
      crouch = 2;
      swordMode = 'sheathed';
    } else {
      // AbilityAction / ShadowDash (4 frames)
      isShadow = true;
      swordPhase = idx - 44;
      leanX = 6;
      crouch = 4;
      cloakWave = -8;
      swordMode = 'dash';
    }

    if (deathStage >= 0) {
      // Articulated kneeling -> toppling -> fallen collapse anchored on groundY
      f.fillEllipse(cx - 1, groundY - 2, 10 + deathStage * 2, 3, PAL.cloakDark);
      f.fillEllipse(cx, groundY - 3, 7 + deathStage, 2, PAL.cloakMid);
      if (deathStage < 3) {
        const slump = deathStage * 3;
        // Kneeling greaves resting on ground
        f.fillRect(cx - 6, groundY - 6, 12, 4, PAL.steelDark);
        // Slumping armored torso connected to knees
        f.fillRect(cx - 5 - deathStage, groundY - 15 + slump, 10, 10 - Math.floor(slump / 2), PAL.steelDark);
        f.fillRect(cx - 4 - deathStage, groundY - 14 + slump, 8, 6, PAL.steelMid);
        // Drooping knight helm
        f.fillRect(cx - 3 - deathStage, groundY - 21 + slump + 1, 7, 7, PAL.steelMid);
        f.setPixel(cx + 2 - deathStage, groundY - 17 + slump, PAL.crimsonGlow);
        // Dropped sword beside knee
        drawShadedSword(f, cx + 4, groundY - 4, cx + 13, groundY - 8 + slump, PAL.steelDark, PAL.steelLight, PAL.goldDark, 1);
      } else {
        // Fallen helm & fallen sword
        f.fillRect(cx - 10, groundY - 6, 12, 5, PAL.steelDark);
        f.fillRect(cx + 2, groundY - 7, 7, 6, PAL.steelMid);
        f.fillRect(cx + 4, groundY - 5, 3, 2, PAL.ashDark);
        drawShadedSword(f, cx - 12, groundY - 3, cx + 14, groundY - 2, PAL.steelDark, PAL.steelMid, PAL.goldDark, 1);
      }
      if (deathStage <= 2) {
        // Ash embers rising
        f.setPixel(cx - 4, groundY - 14 - deathStage * 3, PAL.emberMid);
        f.setPixel(cx + 5, groundY - 12 - deathStage * 4, PAL.emberBright);
      }
    } else {
      const torsoY = groundY - 16 + bobY + crouch;
      const headY = torsoY - 9;
      const bx = cx + leanX;

      // Flowing crimson/ash cloak behind body
      f.fillPolygon(
        [
          [bx - 3, torsoY + 1],
          [bx - 11 + cloakWave, torsoY + 12],
          [bx - 6 + Math.floor(cloakWave / 2), groundY - 2],
          [bx + 2, torsoY + 11],
        ],
        PAL.cloakDark
      );
      f.fillPolygon(
        [
          [bx - 2, torsoY + 2],
          [bx - 8 + cloakWave, torsoY + 10],
          [bx - 4 + Math.floor(cloakWave / 2), groundY - 4],
          [bx + 1, torsoY + 9],
        ],
        PAL.cloakMid
      );

      // Legs & greaves
      const hipY = torsoY + 10;
      f.drawLine(bx - 2, hipY, bx + legL, groundY + legLY - 2, PAL.steelDark, 3);
      f.drawLine(bx - 2, hipY, bx + legL, groundY + legLY - 2, PAL.steelMid, 1);
      f.fillRect(bx + legL - 2, groundY + legLY - 3, 4, 3, PAL.ashDark);

      f.drawLine(bx + 2, hipY, bx + legR, groundY + legRY - 2, PAL.steelDark, 3);
      f.drawLine(bx + 2, hipY, bx + legR, groundY + legRY - 2, PAL.steelLight, 1);
      f.fillRect(bx + legR - 2, groundY + legRY - 3, 4, 3, PAL.ashMid);

      // Torso armor & surcoat
      f.fillRect(bx - 5, torsoY, 10, 11, PAL.steelDark);
      f.fillRect(bx - 4, torsoY + 1, 8, 8, PAL.steelMid);
      f.fillRect(bx - 2, torsoY + 2, 5, 5, PAL.steelLight);
      // Belt & crimson sash
      f.fillRect(bx - 5, torsoY + 8, 10, 2, PAL.goldDark);
      f.fillRect(bx - 1, torsoY + 8, 3, 3, PAL.cloakLight);
      // Pauldron
      f.fillRect(bx - 6, torsoY, 5, 4, PAL.steelLight);
      f.fillRect(bx + 2, torsoY, 5, 4, PAL.steelMid);

      // Knight Helmet (Pointed Gothic Sallet / Visor)
      f.fillRect(bx - 4, headY, 8, 9, PAL.steelDark);
      f.fillRect(bx - 3, headY + 1, 6, 7, PAL.steelMid);
      f.fillRect(bx - 2, headY, 4, 2, PAL.steelRim); // crest
      // Plume / tattered helm ribbon
      f.drawLine(bx - 4, headY + 1, bx - 9 + Math.floor(cloakWave / 2), headY + 3, PAL.cloakLight, 2);
      // Visor slit & ember eye
      f.fillRect(bx, headY + 4, 4, 2, PAL.voidBlack);
      f.setPixel(bx + 2, headY + 4, isShadow ? PAL.shadowGlow : PAL.emberBright);

      // Sword / Shield / FX poses
      if (swordMode === 'rest') {
        drawShadedSword(f, bx + 4, torsoY + 5, bx + 12, torsoY - 5, PAL.steelDark, PAL.steelRim, PAL.goldMid, 2);
      } else if (swordMode === 'carry') {
        drawShadedSword(f, bx + 3, torsoY + 6, bx - 9, torsoY + 1, PAL.steelDark, PAL.steelLight, PAL.goldMid, 2);
      } else if (swordMode === 'tucked') {
        drawShadedSword(f, bx - 2, torsoY + 5, bx - 14, torsoY + 7, PAL.steelDark, PAL.steelMid, PAL.goldDark, 2);
      } else if (swordMode === 'guard') {
        drawShadedSword(f, bx + 2, torsoY + 5, bx + 6, torsoY - 8, PAL.steelDark, PAL.steelRim, PAL.goldLight, 2);
      } else if (swordMode === 'dash') {
        drawShadedSword(f, bx + 4, torsoY + 4, bx + 20, torsoY + 2, PAL.shadowPurple, PAL.shadowGlow, PAL.steelRim, 2);
      } else if (swordMode === 'light') {
        if (swordPhase === 0) {
          // Windup back
          drawShadedSword(f, bx + 2, torsoY + 2, bx - 10, torsoY - 11, PAL.steelDark, PAL.steelLight, PAL.goldMid, 2);
        } else if (swordPhase === 1 || swordPhase === 2) {
          // Slash forward + glowing arc
          drawShadedSword(f, bx + 4, torsoY + 4, bx + 20, torsoY + 3, PAL.steelMid, PAL.steelRim, PAL.goldLight, 2);
          f.drawLine(bx + 8, torsoY - 9, bx + 21, torsoY + 2, PAL.emberBright, 2);
          f.drawLine(bx + 18, torsoY + 4, bx + 10, torsoY + 12, PAL.emberMid, 2);
        } else {
          // Follow through
          drawShadedSword(f, bx + 4, torsoY + 6, bx + 16, torsoY + 13, PAL.steelDark, PAL.steelMid, PAL.goldMid, 2);
        }
      } else if (swordMode === 'heavy') {
        if (swordPhase <= 1) {
          // Overhead charge
          drawShadedSword(f, bx, torsoY - 2, bx - 8, torsoY - 18, PAL.steelMid, PAL.emberBright, PAL.goldLight, 3);
          if (swordPhase === 1) {
            f.fillEllipse(bx - 8, torsoY - 18, 3, 3, PAL.emberBright);
          }
        } else if (swordPhase === 2 || swordPhase === 3) {
          // Crushing overhead cleave
          drawShadedSword(f, bx + 4, torsoY + 3, bx + 21, torsoY + 10, PAL.steelLight, PAL.emberWhite, PAL.goldLight, 3);
          f.drawLine(bx + 4, torsoY - 15, bx + 21, torsoY + 2, PAL.crimsonGlow, 3);
          f.drawLine(bx + 19, torsoY + 3, bx + 13, torsoY + 15, PAL.emberBright, 2);
        } else {
          drawShadedSword(f, bx + 4, torsoY + 7, bx + 18, torsoY + 15, PAL.steelDark, PAL.steelLight, PAL.goldMid, 2);
        }
      }

      if (shieldUp) {
        // Kite Shield in front
        f.fillPolygon(
          [
            [bx + 4, torsoY - 2],
            [bx + 11, torsoY - 1],
            [bx + 10, torsoY + 9],
            [bx + 7, torsoY + 14],
            [bx + 4, torsoY + 9],
          ],
          PAL.steelDark
        );
        f.fillRect(bx + 5, torsoY, 4, 8, PAL.steelLight);
        f.fillRect(bx + 6, torsoY + 2, 2, 5, PAL.goldLight);
      }

      if (isHeal) {
        // Glowing emerald/ember flask raised + rising particles
        f.fillRect(bx + 5, torsoY - 2, 4, 5, PAL.emberMid);
        f.setPixel(bx + 6, torsoY - 3, PAL.emeraldHeal);
        const rise = swordPhase * 3;
        f.setPixel(bx - 6, torsoY + 6 - rise, PAL.emeraldHeal);
        f.setPixel(bx + 8, torsoY + 4 - rise, PAL.emberBright);
        f.setPixel(bx + 1, torsoY - 6 - rise, PAL.emeraldHeal);
      }

      if (isShadow) {
        // Shadow wisps trailing left
        for (let s = 0; s < 5; s++) {
          f.fillRect(bx - 12 - s * 3, torsoY + (s % 3) * 3, 5, 2, s % 2 === 0 ? PAL.shadowGlow : PAL.shadowPurple);
        }
      }
    }

    f.applyOutline(PAL.outline);
    if (isHit) {
      f.tintOverlay(PAL.crimsonGlow, 0.55);
    }
    f.applyRimHighlight(PAL.steelRim);

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    sheet.blit(f, col * fw, row * fh);
  }

  writePng('sprites/player.png', sheet);
}

// ============================================================================
// 2. Normal Enemies (48x48, 6 cols x 3 rows = 18 frames each)
// Rows/Groups: 0..2 Idle, 3..5 Walk/Run, 6..8 Telegraph, 9..11 Attack, 12..14 Hit, 15..17 Death
// ============================================================================
function generateHollowSoldierSheet() {
  const fw = 48, fh = 48, cols = 6, rows = 3;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 18; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 3); // 0 idle, 1 walk, 2 tele, 3 atk, 4 hit, 5 death
    const sub = idx % 3;
    const cx = 24;
    const gy = 42;

    if (group === 5) {
      // Death
      const drop = sub * 5;
      f.fillEllipse(cx, gy - 3, 8 + sub * 2, 3, PAL.ashDark);
      if (sub < 2) {
        f.fillRect(cx - 4, gy - 16 + drop, 8, 9, PAL.steelDark);
        f.fillRect(cx - 3, gy - 22 + drop, 6, 6, PAL.boneMid);
      } else {
        f.fillRect(cx - 9, gy - 5, 11, 4, PAL.steelDark);
        f.fillRect(cx + 3, gy - 6, 5, 5, PAL.boneDark);
      }
    } else {
      const bob = group === 0 ? (sub === 1 ? 1 : 0) : group === 1 ? (sub === 1 ? -1 : 1) : 0;
      const lean = group === 2 ? -3 : group === 3 ? 4 : group === 4 ? -3 : 0;
      const stride = group === 1 ? (sub === 0 ? -4 : sub === 2 ? 4 : 0) : 0;
      const bx = cx + lean;
      const ty = gy - 16 + bob;

      // Ragged cloak
      f.fillPolygon([[bx - 3, ty + 2], [bx - 9, ty + 14], [bx - 2, ty + 13]], PAL.ashDark);
      // Legs
      f.drawLine(bx - 2, ty + 10, bx - 3 + stride, gy - 1, PAL.ashMid, 2);
      f.drawLine(bx + 2, ty + 10, bx + 3 - stride, gy - 1, PAL.ashDark, 2);
      // Rusted armor torso
      f.fillRect(bx - 4, ty, 8, 10, PAL.steelDark);
      f.fillRect(bx - 3, ty + 1, 6, 5, PAL.ashLight);
      // Skull / Hollow Helm
      f.fillRect(bx - 3, ty - 8, 7, 8, PAL.boneDark);
      f.fillRect(bx - 2, ty - 7, 5, 5, PAL.boneMid);
      f.setPixel(bx + 2, ty - 4, group === 2 ? PAL.crimsonGlow : PAL.emberMid); // glowing hollow eye

      // Rusted sword
      if (group === 2) {
        drawShadedSword(f, bx - 1, ty + 3, bx - 12, ty - 10, PAL.ashDark, PAL.boneLight, PAL.ashMid, 2);
        if (sub >= 1) f.fillEllipse(bx - 12, ty - 10, 2, 2, PAL.crimsonGlow);
      } else if (group === 3) {
        drawShadedSword(f, bx + 3, ty + 3, bx + 18, ty + 4, PAL.steelDark, PAL.steelLight, PAL.ashMid, 2);
        f.drawLine(bx + 10, ty - 8, bx + 19, ty + 3, PAL.crimsonGlow, 2);
      } else {
        drawShadedSword(f, bx + 3, ty + 5, bx + 11, ty - 2, PAL.ashDark, PAL.steelMid, PAL.ashDark, 2);
      }
    }

    f.applyOutline(PAL.outline);
    if (group === 4) f.tintOverlay(PAL.crimsonGlow, 0.5);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/hollow_soldier.png', sheet);
}

function generateCursedArcherSheet() {
  const fw = 48, fh = 48, cols = 6, rows = 3;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 18; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 3);
    const sub = idx % 3;
    const cx = 24;
    const gy = 42;

    if (group === 5) {
      const drop = sub * 5;
      f.fillEllipse(cx, gy - 2, 9 + sub * 2, 3, PAL.cloakDark);
      if (sub < 2) {
        f.fillRect(cx - 4, gy - 15 + drop, 8, 9, PAL.ashDark);
        f.fillRect(cx - 3, gy - 22 + drop, 6, 7, PAL.cloakDark);
      } else {
        f.drawLine(cx - 10, gy - 4, cx + 10, gy - 4, PAL.ashMid, 3);
      }
    } else {
      const bob = group === 1 ? (sub === 1 ? -1 : 1) : sub === 1 ? 1 : 0;
      const lean = group === 2 ? -2 : group === 4 ? -3 : 0;
      const stride = group === 1 ? (sub === 0 ? -4 : sub === 2 ? 4 : 0) : 0;
      const bx = cx + lean;
      const ty = gy - 16 + bob;

      // Hooded cloak
      f.fillPolygon([[bx - 4, ty - 7], [bx + 3, ty - 8], [bx + 5, ty + 11], [bx - 7, ty + 12]], PAL.cloakDark);
      f.fillRect(bx - 3, ty + 1, 6, 8, PAL.ashDark);
      f.drawLine(bx - 2, ty + 10, bx - 3 + stride, gy - 1, PAL.ashMid, 2);
      f.drawLine(bx + 2, ty + 10, bx + 3 - stride, gy - 1, PAL.ashDark, 2);
      // Pointed hood & glowing eyes
      f.fillPolygon([[bx - 5, ty - 1], [bx - 1, ty - 10], [bx + 4, ty - 2]], PAL.cloakMid);
      f.fillRect(bx, ty - 5, 3, 3, PAL.voidBlack);
      f.setPixel(bx + 2, ty - 4, PAL.crimsonGlow);

      // Curved bone/obsidian bow
      const bowX = bx + 6;
      const bowY = ty + 3;
      f.drawLine(bowX - 2, bowY - 8, bowX + 2, bowY, PAL.boneMid, 2);
      f.drawLine(bowX + 2, bowY, bowX - 2, bowY + 8, PAL.boneMid, 2);
      const drawPull = group === 2 ? -4 - sub : group === 3 ? 1 : -1;
      f.drawLine(bowX - 2, bowY - 8, bowX + drawPull, bowY, PAL.boneLight, 1);
      f.drawLine(bowX + drawPull, bowY, bowX - 2, bowY + 8, PAL.boneLight, 1);

      if (group === 2) {
        // Cursed bolt loaded & glowing
        f.drawLine(bowX + drawPull, bowY, bowX + 7, bowY, PAL.crimsonGlow, 2);
        f.setPixel(bowX + 8, bowY, PAL.emberWhite);
      } else if (group === 3 && sub === 0) {
        f.drawLine(bowX + 2, bowY, bowX + 16, bowY, PAL.crimsonGlow, 2);
      }
    }

    f.applyOutline(PAL.outline);
    if (group === 4) f.tintOverlay(PAL.crimsonGlow, 0.5);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/cursed_archer.png', sheet);
}

function generateGraveHoundSheet() {
  const fw = 48, fh = 48, cols = 6, rows = 3;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 18; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 3);
    const sub = idx % 3;
    const cx = 24;
    const gy = 42;

    if (group === 5) {
      const drop = sub * 3;
      f.fillEllipse(cx, gy - 5 + drop, 11, 4, PAL.ashDark);
      f.fillRect(cx + 5, gy - 8 + drop, 6, 4, PAL.boneDark);
    } else {
      const crouchY = group === 2 ? 4 : group === 3 ? -5 : 0;
      const stride = group === 1 ? (sub === 0 ? -5 : sub === 2 ? 5 : 0) : group === 3 ? 6 : 0;
      const bodyY = gy - 11 + crouchY;

      // Beast ribcage / hunched back
      f.fillEllipse(cx - 1, bodyY, 10, 5, PAL.ashDark);
      f.fillEllipse(cx, bodyY - 1, 8, 3, PAL.ashMid);
      // Exposed bone spine/ribs
      f.setPixel(cx - 4, bodyY - 3, PAL.boneMid);
      f.setPixel(cx - 1, bodyY - 3, PAL.boneLight);
      f.setPixel(cx + 2, bodyY - 3, PAL.boneMid);
      // Tail
      f.drawLine(cx - 10, bodyY - 1, cx - 15, bodyY - 4 - (sub % 2), PAL.ashMid, 2);
      // Legs
      f.drawLine(cx - 7, bodyY + 3, cx - 9 - stride, gy - 1, PAL.ashMid, 2);
      f.drawLine(cx + 6, bodyY + 3, cx + 8 + stride, gy - 1, PAL.ashMid, 2);
      // Skull wolf head
      const hx = cx + 9;
      const hy = bodyY - 3;
      f.fillRect(hx - 2, hy - 3, 9, 6, PAL.boneMid);
      f.fillRect(hx + 3, hy - 1, 5, 3, PAL.boneLight); // snout
      // Ears
      f.drawLine(hx, hy - 3, hx - 2, hy - 7, PAL.ashLight, 2);
      // Glowing eye & crimson fangs on telegraph/pounce
      f.setPixel(hx + 3, hy - 2, group === 2 || group === 3 ? PAL.crimsonGlow : PAL.emberBright);
      if (group === 2 || group === 3) {
        f.setPixel(hx + 6, hy + 2, PAL.crimsonGlow);
      }
    }

    f.applyOutline(PAL.outline);
    if (group === 4) f.tintOverlay(PAL.crimsonGlow, 0.5);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/grave_hound.png', sheet);
}

function generateCathedralKnightSheet() {
  const fw = 48, fh = 48, cols = 6, rows = 3;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 18; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 3);
    const sub = idx % 3;
    const cx = 24;
    const gy = 43;

    if (group === 5) {
      const drop = sub * 6;
      f.fillEllipse(cx, gy - 3, 10 + sub * 2, 3, PAL.steelDark);
      if (sub < 2) {
        f.fillRect(cx - 6, gy - 20 + drop, 12, 12, PAL.steelDark);
      } else {
        f.fillRect(cx - 11, gy - 6, 20, 5, PAL.steelDark);
        f.fillRect(cx - 6, gy - 7, 10, 4, PAL.goldDark);
      }
    } else {
      const bob = group === 1 ? (sub === 1 ? -1 : 1) : 0;
      const lean = group === 2 ? -2 : group === 3 ? 4 : group === 4 ? -3 : 0;
      const stride = group === 1 ? (sub === 0 ? -4 : sub === 2 ? 4 : 0) : 0;
      const bx = cx + lean;
      const ty = gy - 20 + bob;

      // Broad crimson surcoat & heavy plate
      f.fillPolygon([[bx - 5, ty + 2], [bx - 10, gy - 3], [bx + 7, gy - 3], [bx + 5, ty + 2]], PAL.cloakDark);
      f.drawLine(bx - 3, ty + 13, bx - 4 + stride, gy - 1, PAL.steelDark, 3);
      f.drawLine(bx + 3, ty + 13, bx + 4 - stride, gy - 1, PAL.steelMid, 3);

      // Heavy breastplate + gold cathedral trim
      f.fillRect(bx - 7, ty, 14, 13, PAL.steelDark);
      f.fillRect(bx - 5, ty + 1, 10, 10, PAL.steelMid);
      f.fillRect(bx - 1, ty + 2, 3, 8, PAL.goldMid);
      // Heavy pauldrons
      f.fillRect(bx - 9, ty - 1, 5, 6, PAL.steelLight);
      f.fillRect(bx + 4, ty - 1, 5, 6, PAL.steelLight);

      // Greathelm + tall plume
      f.fillRect(bx - 4, ty - 9, 8, 9, PAL.steelDark);
      f.fillRect(bx - 3, ty - 8, 6, 7, PAL.steelLight);
      f.fillRect(bx - 1, ty - 5, 5, 2, PAL.voidBlack);
      f.setPixel(bx + 2, ty - 5, PAL.emberBright);
      f.drawLine(bx - 2, ty - 9, bx - 7, ty - 14, PAL.cloakLight, 2);

      // Long Halberd
      if (group === 2) {
        drawShadedSword(f, bx - 2, ty + 6, bx - 10, ty - 18, PAL.ashDark, PAL.steelRim, PAL.goldLight, 2);
        f.fillRect(bx - 13, ty - 18, 6, 6, PAL.crimsonGlow);
      } else if (group === 3) {
        drawShadedSword(f, bx + 2, ty + 6, bx + 21, ty + 5, PAL.ashDark, PAL.steelRim, PAL.goldLight, 2);
        f.fillRect(bx + 17, ty + 1, 5, 7, PAL.steelRim);
        f.drawLine(bx + 10, ty - 12, bx + 22, ty + 4, PAL.emberBright, 2);
      } else {
        drawShadedSword(f, bx + 5, ty + 12, bx + 7, ty - 16, PAL.ashDark, PAL.steelMid, PAL.goldMid, 2);
        f.fillRect(bx + 5, ty - 15, 5, 6, PAL.steelLight);
      }
    }

    f.applyOutline(PAL.outline);
    if (group === 4) f.tintOverlay(PAL.crimsonGlow, 0.5);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/cathedral_knight.png', sheet);
}

// ============================================================================
// 3. Boss 1: Crimson Paladin (80x80, 6 cols x 4 rows = 24 frames)
// 0..3 Idle, 4..7 Stride, 8..11 Telegraph Glow, 12..15 Cleave/Lunge, 16..19 Phase2 Roar/Plunge, 20..23 Death
// ============================================================================
function generateCrimsonPaladinSheet() {
  const fw = 80, fh = 80, cols = 6, rows = 4;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 24; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 4); // 0..5
    const sub = idx % 4;
    const cx = 40;
    const gy = 72;

    if (group === 5) {
      // Articulated kneeling -> collapse anchored on gy
      f.fillEllipse(cx, gy - 4, 18 + sub * 3, 5, PAL.cloakDark);
      if (sub < 3) {
        const slump = sub * 6;
        f.fillRect(cx - 10, gy - 12, 20, 8, PAL.steelDark);
        f.fillRect(cx - 11 - sub, gy - 32 + slump, 22, 22 - Math.floor(slump * 0.4), PAL.steelDark);
        f.fillRect(cx - 8 - sub, gy - 30 + slump, 16, 14 - Math.floor(slump * 0.3), PAL.cloakMid);
        f.fillRect(cx - 6 - sub, gy - 43 + slump, 12, 12, PAL.steelMid);
        f.setPixel(cx + 2 - sub, gy - 38 + slump, PAL.crimsonGlow);
        drawShadedSword(f, cx + 8, gy - 8, cx + 24, gy - 14 + slump, PAL.steelDark, PAL.steelLight, PAL.goldMid, 3);
      } else {
        f.fillRect(cx - 18, gy - 10, 32, 8, PAL.steelDark);
        f.fillRect(cx - 8, gy - 12, 16, 6, PAL.cloakMid);
        f.setPixel(cx - 5, gy - 20, PAL.emberBright);
        f.setPixel(cx + 8, gy - 25, PAL.crimsonGlow);
      }
    } else {
      const bob = group === 0 ? (sub % 2 === 0 ? 0 : 1) : group === 1 ? (sub % 2 === 0 ? -2 : 1) : 0;
      const lean = group === 2 ? -4 : group === 3 ? 2 : 0;
      const jumpOff = group === 4 && sub >= 2 ? -12 : 0;
      const stride = group === 1 ? Math.round(Math.sin((sub / 4) * Math.PI * 2) * 7) : 0;
      const bx = cx + lean;
      const ty = gy - 36 + bob + jumpOff;

      // Flowing Sanctified Crimson Cape
      f.fillPolygon(
        [
          [bx - 8, ty + 2],
          [bx - 22 - (sub % 2) * 3, gy - 4 + jumpOff],
          [bx + 4, gy - 6 + jumpOff],
          [bx + 8, ty + 4],
        ],
        PAL.cloakDark
      );
      f.fillPolygon(
        [
          [bx - 6, ty + 4],
          [bx - 16 - (sub % 2) * 2, gy - 7 + jumpOff],
          [bx + 2, gy - 9 + jumpOff],
          [bx + 5, ty + 6],
        ],
        PAL.cloakMid
      );

      // Greaves
      f.drawLine(bx - 5, ty + 22, bx - 6 + stride, gy - 2 + jumpOff, PAL.steelDark, 5);
      f.drawLine(bx + 5, ty + 22, bx + 6 - stride, gy - 2 + jumpOff, PAL.steelMid, 5);

      // Ornate Crimson-Steel Breastplate
      f.fillRect(bx - 11, ty, 22, 22, PAL.steelDark);
      f.fillRect(bx - 9, ty + 2, 18, 17, PAL.steelMid);
      f.fillRect(bx - 3, ty + 3, 6, 14, PAL.cloakLight);
      f.fillRect(bx - 11, ty + 17, 22, 3, PAL.goldMid);
      // Horned Pauldrons
      f.fillPolygon([[bx - 16, ty + 4], [bx - 14, ty - 5], [bx - 7, ty + 2]], PAL.steelLight);
      f.fillPolygon([[bx + 16, ty + 4], [bx + 14, ty - 5], [bx + 7, ty + 2]], PAL.steelLight);

      // Winged Crimson Crown Helm
      f.fillRect(bx - 6, ty - 14, 12, 14, PAL.steelDark);
      f.fillRect(bx - 5, ty - 13, 10, 11, PAL.steelLight);
      f.drawLine(bx - 6, ty - 10, bx - 12, ty - 20, PAL.goldLight, 2);
      f.drawLine(bx + 6, ty - 10, bx + 12, ty - 20, PAL.goldLight, 2);
      f.fillRect(bx - 2, ty - 8, 7, 3, PAL.voidBlack);
      f.setPixel(bx + 2, ty - 7, PAL.crimsonGlow);

      // Massive Crimson Greatsword
      if (group === 2) {
        // Telegraph aura + raised greatsword
        drawShadedSword(f, bx - 2, ty + 4, bx - 18, ty - 28, PAL.cloakMid, PAL.crimsonGlow, PAL.goldLight, 4);
        f.fillEllipse(bx - 18, ty - 28, 4 + sub, 4 + sub, PAL.crimsonGlow);
      } else if (group === 3) {
        // Cleave / Lunge (kept strictly within 80x80 frame)
        drawShadedSword(f, bx + 4, ty + 8, bx + 29, ty + 10, PAL.cloakMid, PAL.emberWhite, PAL.goldLight, 4);
        f.drawLine(bx + 10, ty - 20, bx + 31, ty + 8, PAL.crimsonGlow, 3);
        f.drawLine(bx + 29, ty + 10, bx + 15, ty + 24, PAL.emberBright, 2);
      } else if (group === 4) {
        // Phase 2 Roar / Plunge shockwave
        drawShadedSword(f, bx + 4, ty - 4, bx + 6, ty - 34, PAL.cloakLight, PAL.emberWhite, PAL.goldLight, 4);
        if (sub <= 1) {
          f.fillEllipse(bx, ty - 2, 16 + sub * 3, 16 + sub * 3, hex('#e83b4a', 90));
        } else {
          f.drawLine(bx - 24, gy - 3, bx + 24, gy - 3, PAL.crimsonGlow, 3);
        }
      } else {
        drawShadedSword(f, bx + 6, ty + 10, bx + 22, ty - 14, PAL.steelDark, PAL.steelRim, PAL.goldMid, 4);
      }
    }

    f.applyOutline(PAL.outline);
    f.applyRimHighlight(PAL.goldLight);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/crimson_paladin.png', sheet);
}

// ============================================================================
// 4. Final Boss: Ashen King (96x96, 6 cols x 4 rows = 24 frames)
// 0..3 Idle/Cape, 4..7 Stride, 8..11 Greatsword Telegraph, 12..15 Swing/Thrust, 16..19 Phase2 Ember Cast/Nova, 20..23 Death
// ============================================================================
function generateAshenKingSheet() {
  const fw = 96, fh = 96, cols = 6, rows = 4;
  const sheet = new PixelCanvas(fw * cols, fh * rows);
  for (let idx = 0; idx < 24; idx++) {
    const f = new PixelCanvas(fw, fh);
    const group = Math.floor(idx / 4);
    const sub = idx % 4;
    const cx = 48;
    const gy = 88;

    if (group === 5) {
      f.fillEllipse(cx, gy - 5, 22 + sub * 4, 6, PAL.ashDark);
      if (sub < 3) {
        const slump = sub * 7;
        f.fillRect(cx - 12, gy - 14, 24, 9, PAL.ashDark);
        f.fillRect(cx - 13 - sub, gy - 38 + slump, 26, 26 - Math.floor(slump * 0.4), PAL.ashMid);
        f.fillRect(cx - 5 - sub, gy - 34 + slump, 10, 14, PAL.emberDark);
        f.fillRect(cx - 7 - sub, gy - 50 + slump, 14, 13, PAL.steelDark);
        f.fillPolygon([[cx - 7 - sub, gy - 50 + slump], [cx - sub, gy - 58 + slump], [cx + 7 - sub, gy - 50 + slump]], PAL.goldMid);
      } else {
        // Crown & ash pile
        f.fillEllipse(cx, gy - 6, 24, 6, PAL.ashDark);
        f.fillRect(cx - 6, gy - 14, 12, 6, PAL.goldMid);
        f.setPixel(cx - 3, gy - 16, PAL.goldLight);
        f.setPixel(cx + 3, gy - 16, PAL.goldLight);
        f.setPixel(cx - 10, gy - 20, PAL.emberBright);
        f.setPixel(cx + 12, gy - 24, PAL.emberMid);
      }
    } else {
      const bob = group === 0 ? (sub % 2 === 0 ? 0 : 1) : group === 1 ? (sub % 2 === 0 ? -2 : 1) : 0;
      const lean = group === 2 ? -5 : group === 3 ? 2 : 0;
      const stride = group === 1 ? Math.round(Math.sin((sub / 4) * Math.PI * 2) * 8) : 0;
      const bx = cx + lean;
      const ty = gy - 44 + bob;

      // Towering Ashen Mantle / Tattered Royal Cloak
      f.fillPolygon(
        [
          [bx - 10, ty],
          [bx - 28 - (sub % 2) * 4, gy - 3],
          [bx + 6, gy - 5],
          [bx + 10, ty + 2],
        ],
        PAL.ashDark
      );
      f.fillPolygon(
        [
          [bx - 7, ty + 3],
          [bx - 20 - (sub % 2) * 3, gy - 7],
          [bx + 2, gy - 8],
          [bx + 7, ty + 5],
        ],
        PAL.ashMid
      );
      // Burning hem embers
      for (let e = 0; e < 4; e++) {
        f.setPixel(bx - 20 + e * 6, gy - 6 - ((sub + e) % 3) * 2, PAL.emberMid);
      }

      // Armored legs
      f.drawLine(bx - 6, ty + 26, bx - 7 + stride, gy - 2, PAL.ashDark, 6);
      f.drawLine(bx + 6, ty + 26, bx + 7 - stride, gy - 2, PAL.steelDark, 6);

      // Black-Iron & Gold Royal Armor
      f.fillRect(bx - 13, ty, 26, 26, PAL.ashDark);
      f.fillRect(bx - 10, ty + 2, 20, 20, PAL.steelDark);
      f.fillRect(bx - 4, ty + 4, 8, 16, PAL.emberDark);
      f.fillRect(bx - 1, ty + 6, 2, 12, PAL.emberBright); // glowing ash core
      // Gilded Collar & Pauldrons
      f.fillRect(bx - 16, ty - 2, 8, 9, PAL.goldDark);
      f.fillRect(bx + 8, ty - 2, 8, 9, PAL.goldDark);
      f.fillRect(bx - 15, ty - 1, 6, 4, PAL.goldLight);
      f.fillRect(bx + 9, ty - 1, 6, 4, PAL.goldLight);

      // Ashen King Crowned Visor (jagged gothic iron-gold crown)
      f.fillRect(bx - 7, ty - 15, 14, 15, PAL.ashDark);
      f.fillRect(bx - 5, ty - 14, 10, 12, PAL.steelDark);
      f.fillRect(bx - 7, ty - 17, 14, 3, PAL.goldDark);
      f.fillPolygon([[bx - 7, ty - 16], [bx - 6, ty - 24], [bx - 3, ty - 16]], PAL.goldMid);
      f.fillPolygon([[bx - 3, ty - 16], [bx, ty - 28], [bx + 3, ty - 16]], PAL.goldLight);
      f.fillPolygon([[bx + 3, ty - 16], [bx + 6, ty - 24], [bx + 7, ty - 16]], PAL.goldMid);
      f.setPixel(bx, ty - 21, PAL.crimsonGlow);
      f.fillRect(bx - 2, ty - 9, 8, 3, PAL.voidBlack);
      f.setPixel(bx + 3, ty - 8, PAL.emberBright);

      // Royal Ember Greatsword
      if (group === 2) {
        drawShadedSword(f, bx - 4, ty + 6, bx - 22, ty - 34, PAL.emberDark, PAL.emberBright, PAL.goldLight, 5);
        f.fillEllipse(bx - 22, ty - 34, 5 + sub, 5 + sub, PAL.emberBright);
      } else if (group === 3) {
        drawShadedSword(f, bx + 6, ty + 10, bx + 36, ty + 12, PAL.emberDark, PAL.emberWhite, PAL.goldLight, 5);
        f.drawLine(bx + 12, ty - 24, bx + 38, ty + 10, PAL.emberBright, 4);
        f.drawLine(bx + 36, ty + 12, bx + 18, ty + 28, PAL.crimsonGlow, 3);
      } else if (group === 4) {
        // Phase 2 Ember Cast / Cinder Nova
        drawShadedSword(f, bx + 6, ty + 4, bx + 8, ty - 36, PAL.emberDark, PAL.emberWhite, PAL.goldLight, 4);
        const r = 12 + sub * 6;
        f.fillEllipse(bx, ty + 8, r, Math.floor(r * 0.6), hex('#eb6f24', 110));
        f.fillEllipse(bx, ty + 8, Math.floor(r * 0.6), Math.floor(r * 0.35), hex('#ffbe4f', 150));
      } else {
        drawShadedSword(f, bx + 8, ty + 12, bx + 28, ty - 20, PAL.ashMid, PAL.steelRim, PAL.goldLight, 4);
      }
    }

    f.applyOutline(PAL.outline);
    f.applyRimHighlight(PAL.emberBright);
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }
  writePng('sprites/ashen_king.png', sheet);
}

// ============================================================================
// 5. NPCs & Interactive Props (32x32, 8 cols x 2 rows = 16 frames)
// 0: cp_unlit, 1: cp_lit_a, 2: cp_lit_b, 3: lore_tablet, 4: lever_off, 5: lever_on,
// 6: ability_shrine, 7: crimson_relic, 8: ember_flask_relic, 9: pilgrim_elara,
// 10: ashen_scribe, 11: hollow_knight_npc, 12: shadow_veil_barrier, 13: secret_alcove,
// 14: candelabra, 15: royal_oath_altar
// ============================================================================
function generateNpcsPropsSheet() {
  const fw = 32, fh = 32, cols = 8, rows = 2;
  const sheet = new PixelCanvas(fw * cols, fh * rows);

  for (let idx = 0; idx < 16; idx++) {
    const f = new PixelCanvas(fw, fh);
    if (idx === 0 || idx === 1 || idx === 2) {
      // Ashen Bonfire / Checkpoint Altar
      f.fillRect(6, 26, 20, 5, PAL.ashMid);
      f.fillRect(9, 23, 14, 4, PAL.ashLight);
      f.fillEllipse(16, 22, 6, 3, PAL.ashDark);
      drawShadedSword(f, 16, 22, 16, 7, PAL.steelDark, PAL.steelLight, PAL.goldMid, 2);
      if (idx > 0) {
        const flicker = idx === 1 ? 0 : 2;
        f.fillEllipse(16, 20 - flicker, 5, 6, PAL.emberMid);
        f.fillEllipse(16, 19 - flicker, 3, 4, PAL.emberBright);
        f.setPixel(15, 11 - flicker, PAL.emberWhite);
        f.setPixel(18, 13 + flicker, PAL.emberBright);
      }
    } else if (idx === 3) {
      // Lore Tablet
      f.fillRect(7, 26, 18, 5, PAL.ashMid);
      f.fillPolygon([[9, 26], [10, 8], [16, 5], [22, 8], [23, 26]], PAL.steelDark);
      f.fillRect(11, 10, 10, 14, PAL.ashLight);
      f.drawLine(12, 13, 19, 13, PAL.emberBright, 1);
      f.drawLine(12, 16, 18, 16, PAL.emberMid, 1);
      f.drawLine(12, 19, 19, 19, PAL.emberBright, 1);
    } else if (idx === 4 || idx === 5) {
      // Shortcut Lever (off / on)
      f.fillRect(8, 25, 16, 6, PAL.steelDark);
      f.fillRect(12, 22, 8, 4, PAL.goldDark);
      if (idx === 4) {
        f.drawLine(16, 23, 9, 10, PAL.steelLight, 2);
        f.fillEllipse(9, 10, 2, 2, PAL.crimsonGlow);
      } else {
        f.drawLine(16, 23, 23, 10, PAL.steelLight, 2);
        f.fillEllipse(23, 10, 2, 2, PAL.emeraldHeal);
      }
    } else if (idx === 6) {
      // Ability Shrine (Winged Ash)
      f.fillRect(5, 26, 22, 5, PAL.steelDark);
      f.fillRect(10, 12, 12, 14, PAL.ashMid);
      f.fillPolygon([[10, 14], [4, 6], [11, 10]], PAL.boneLight);
      f.fillPolygon([[22, 14], [28, 6], [21, 10]], PAL.boneLight);
      f.fillEllipse(16, 14, 4, 5, PAL.emberBright);
      f.fillEllipse(16, 14, 2, 3, PAL.emberWhite);
    } else if (idx === 7) {
      // Crimson Heart Relic
      f.fillEllipse(16, 18, 6, 7, PAL.cloakMid);
      f.fillEllipse(16, 17, 4, 5, PAL.crimsonGlow);
      f.fillRect(14, 9, 4, 4, PAL.goldLight);
      f.setPixel(14, 15, PAL.emberWhite);
    } else if (idx === 8) {
      // Ember Flask Relic
      f.fillRect(13, 8, 6, 4, PAL.goldLight);
      f.fillEllipse(16, 19, 6, 7, PAL.goldDark);
      f.fillEllipse(16, 19, 4, 5, PAL.emberBright);
      f.setPixel(15, 16, PAL.emberWhite);
    } else if (idx === 9) {
      // Pilgrim Elara
      f.fillPolygon([[10, 30], [12, 12], [20, 12], [22, 30]], PAL.cloakDark);
      f.fillPolygon([[12, 14], [14, 6], [19, 6], [20, 14]], PAL.boneMid);
      f.fillRect(14, 9, 4, 3, PAL.voidBlack);
      f.setPixel(17, 10, PAL.emberBright);
      f.drawLine(21, 29, 23, 8, PAL.goldMid, 2);
    } else if (idx === 10) {
      // Ashen Scribe
      f.fillPolygon([[9, 30], [11, 11], [21, 11], [23, 30]], PAL.ashMid);
      f.fillRect(12, 5, 8, 7, PAL.shadowPurple);
      f.fillRect(14, 8, 5, 3, PAL.voidBlack);
      f.setPixel(17, 9, PAL.shadowGlow);
      f.fillRect(18, 16, 6, 7, PAL.boneLight); // tome
    } else if (idx === 11) {
      // Hollow Knight NPC (friendly weary knight)
      f.fillRect(11, 14, 10, 16, PAL.steelDark);
      f.fillRect(12, 15, 8, 10, PAL.steelMid);
      f.fillRect(12, 7, 8, 8, PAL.steelLight);
      f.fillRect(15, 10, 4, 2, PAL.voidBlack);
      f.setPixel(17, 10, PAL.emberMid);
      drawShadedSword(f, 9, 29, 9, 12, PAL.steelDark, PAL.steelMid, PAL.goldDark, 2);
    } else if (idx === 12) {
      // Shadow Veil Barrier
      for (let y = 0; y < 32; y++) {
        const wave = Math.round(Math.sin(y * 0.4) * 2);
        f.fillRect(12 + wave, y, 8, 1, y % 3 === 0 ? PAL.shadowGlow : PAL.shadowPurple);
        f.setPixel(15 - wave, y, PAL.voidBlack);
      }
    } else if (idx === 13) {
      // Cracked Secret Alcove Marker
      f.fillRect(2, 2, 28, 28, PAL.ashDark);
      f.fillRect(4, 4, 24, 24, PAL.ashMid);
      f.drawLine(8, 5, 14, 15, PAL.voidBlack, 2);
      f.drawLine(14, 15, 10, 26, PAL.voidBlack, 2);
      f.drawLine(14, 15, 24, 18, PAL.voidBlack, 2);
      f.setPixel(15, 15, PAL.emberMid);
    } else if (idx === 14) {
      // Gothic Candelabra
      f.fillRect(14, 10, 4, 20, PAL.goldDark);
      f.fillRect(9, 14, 14, 2, PAL.goldMid);
      f.fillRect(10, 29, 12, 2, PAL.goldDark);
      f.setPixel(9, 11, PAL.emberBright);
      f.setPixel(16, 7, PAL.emberWhite);
      f.setPixel(22, 11, PAL.emberBright);
    } else {
      // Royal Oath Altar / Crown Seal
      f.fillRect(4, 24, 24, 7, PAL.ashMid);
      f.fillRect(9, 14, 14, 10, PAL.goldDark);
      f.fillEllipse(16, 13, 6, 4, PAL.emberBright);
      f.fillRect(13, 8, 6, 4, PAL.goldLight);
    }

    if (idx !== 12 && idx !== 13) {
      f.applyOutline(PAL.outline);
    }
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }

  writePng('sprites/npcs_props.png', sheet);
}

// ============================================================================
// 6. FX Sheet (32x32, 8 cols x 2 rows = 16 frames)
// 0..1 slash arc, 2..3 heavy cleave, 4..5 shadow afterimage, 6..7 blood orb,
// 8..9 cursed bolt, 10..11 cinder wave, 12..13 ember spear, 14..15 heal sparkles
// ============================================================================
function generateFxSheet() {
  const fw = 32, fh = 32, cols = 8, rows = 2;
  const sheet = new PixelCanvas(fw * cols, fh * rows);

  for (let idx = 0; idx < 16; idx++) {
    const f = new PixelCanvas(fw, fh);
    if (idx === 0 || idx === 1) {
      const r = idx === 0 ? 11 : 13;
      for (let a = -70; a <= 70; a += 4) {
        const rad = (a * Math.PI) / 180;
        const x = 10 + Math.cos(rad) * r;
        const y = 16 + Math.sin(rad) * r;
        f.fillEllipse(x, y, 2, 2, idx === 0 ? PAL.steelRim : PAL.emberBright);
      }
    } else if (idx === 2 || idx === 3) {
      const r = idx === 2 ? 12 : 14;
      for (let a = -80; a <= 80; a += 3) {
        const rad = (a * Math.PI) / 180;
        const x = 8 + Math.cos(rad) * r;
        const y = 16 + Math.sin(rad) * r;
        f.fillEllipse(x, y, 3, 2, PAL.crimsonGlow);
        f.setPixel(x, y, PAL.emberWhite);
      }
    } else if (idx === 4 || idx === 5) {
      // Shadow afterimage
      f.fillEllipse(16, 16, 6, 10, hex('#432459', idx === 4 ? 190 : 120));
      f.fillEllipse(17, 13, 3, 4, hex('#9f5ce6', 200));
    } else if (idx === 6 || idx === 7) {
      // Blood orb projectile
      f.fillEllipse(16, 16, 8 + (idx - 6), 8 + (idx - 6), PAL.cloakMid);
      f.fillEllipse(16, 16, 5, 5, PAL.crimsonGlow);
      f.fillEllipse(15, 15, 2, 2, PAL.emberWhite);
    } else if (idx === 8 || idx === 9) {
      // Cursed bolt
      f.drawLine(4, 16, 26, 16, PAL.crimsonGlow, 3);
      f.drawLine(14, 16, 28, 16, PAL.emberWhite, 1);
      f.fillPolygon([[22, 11], [30, 16], [22, 21]], PAL.crimsonGlow);
    } else if (idx === 10 || idx === 11) {
      // Cinder wave
      const h = idx === 10 ? 18 : 22;
      f.fillPolygon([[6, 30], [16, 30 - h], [26, 30]], PAL.emberDark);
      f.fillPolygon([[10, 30], [16, 30 - h + 4], [22, 30]], PAL.emberBright);
      f.setPixel(16, 30 - h + 6, PAL.emberWhite);
    } else if (idx === 12 || idx === 13) {
      // Ember spear (vertical drop)
      f.fillPolygon([[11, 6], [16, 29], [21, 6], [16, 2]], PAL.emberMid);
      f.drawLine(16, 4, 16, 27, PAL.emberWhite, 2);
    } else {
      // Heal sparkles
      const off = idx === 14 ? 0 : 2;
      const pts = [[10, 22 - off], [16, 10 - off], [22, 18 - off], [13, 15 + off], [20, 9 + off]];
      for (const [px, py] of pts) {
        f.setPixel(px, py, PAL.emeraldHeal);
        f.setPixel(px - 1, py, PAL.emberWhite);
        f.setPixel(px + 1, py, PAL.emeraldHeal);
        f.setPixel(px, py - 1, PAL.emeraldHeal);
        f.setPixel(px, py + 1, PAL.emeraldHeal);
      }
    }
    sheet.blit(f, (idx % cols) * fw, Math.floor(idx / cols) * fh);
  }

  writePng('sprites/fx_sheet.png', sheet);
}

// ============================================================================
// 7. Gothic Tileset (32x32 tiles, 8 cols x 4 rows = 32 tiles)
// Row 0: Forgotten Village (mossy slate), Row 1: Ashen Chapel (sacred marble),
// Row 2: Crimson Cathedral (obsidian + crimson trim) & Silent Catacombs (bone stone),
// Row 3: Ashen Castle (gilded obsidian), One-way rafters, Shadow Veil gate, Secret cracked wall
// ============================================================================
function drawBrickTile(c, rng, base, dark, light, accent, options = {}) {
  c.fillRect(0, 0, 32, 32, dark);
  // Brick courses
  for (let row = 0; row < 4; row++) {
    const y = row * 8;
    const offset = (row % 2) * 8;
    for (let col = -1; col < 3; col++) {
      const x = col * 16 + offset;
      const bx = Math.max(0, x + 1);
      const bw = Math.min(32, x + 15) - bx;
      if (bw <= 0) continue;
      c.fillRect(bx, y + 1, bw, 6, base);
      c.fillRect(bx, y + 1, bw, 1, light);
      for (let py = y + 2; py < y + 7; py++) {
        for (let px = bx; px < bx + bw; px++) {
          if (rng.chance(0.14)) c.setPixel(px, py, dark);
          else if (rng.chance(0.08)) c.setPixel(px, py, light);
        }
      }
    }
  }
  if (options.topCap) {
    c.fillRect(0, 0, 32, 4, light);
    c.fillRect(0, 0, 32, 1, accent);
    for (let x = 0; x < 32; x++) {
      if (rng.chance(0.35)) c.fillRect(x, 0, 1, rng.int(2, 5), accent);
    }
  }
  if (options.trim) {
    c.fillRect(0, 2, 32, 3, accent);
  }
  if (options.cracked) {
    c.drawLine(6, 3, 15, 14, PAL.voidBlack, 2);
    fLineCrack(c, 15, 14, 11, 28);
    fLineCrack(c, 15, 14, 26, 20);
  }
}

function fLineCrack(c, x0, y0, x1, y1) {
  c.drawLine(x0, y0, x1, y1, PAL.voidBlack, 2);
  c.setPixel(Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2), PAL.emberDark);
}

function generateTileset() {
  const tw = 32, th = 32, cols = 8, rows = 4;
  const sheet = new PixelCanvas(tw * cols, th * rows);
  const rng = createRng(9001);

  const regionPalettes = [
    // 0: Forgotten Village (mossy slate)
    { base: hex('#2f3540'), dark: hex('#1b1f26'), light: hex('#4c5566'), accent: PAL.mossLight },
    // 1: Ashen Chapel (sacred marble/ash)
    { base: hex('#4d4957'), dark: hex('#2a2730'), light: hex('#736e82'), accent: hex('#a89e8c') },
    // 2: Crimson Cathedral (obsidian + crimson trim)
    { base: hex('#2b202b'), dark: hex('#160f17'), light: hex('#4a3447'), accent: PAL.cloakLight },
    // 3: Silent Catacombs (bone-vault stone)
    { base: hex('#3b3733'), dark: hex('#1f1c19'), light: hex('#5e574e'), accent: PAL.boneMid },
    // 4: Ashen Castle (gilded obsidian)
    { base: hex('#242633'), dark: hex('#12131c'), light: hex('#42475e'), accent: PAL.goldMid },
  ];

  // Tiles 0..19: 4 tiles per region (0: top ground, 1: solid stone, 2: pillar/wall, 3: trim/arch)
  for (let r = 0; r < 5; r++) {
    const pal = regionPalettes[r];
    for (let v = 0; v < 4; v++) {
      const idx = r * 4 + v;
      const t = new PixelCanvas(tw, th);
      if (v === 0) {
        drawBrickTile(t, rng, pal.base, pal.dark, pal.light, pal.accent, { topCap: true });
      } else if (v === 1) {
        drawBrickTile(t, rng, pal.base, pal.dark, pal.light, pal.accent, {});
      } else if (v === 2) {
        // Gothic Pillar
        t.fillRect(4, 0, 24, 32, pal.dark);
        t.fillRect(6, 0, 20, 32, pal.base);
        t.fillRect(9, 0, 4, 32, pal.light);
        t.fillRect(19, 0, 4, 32, pal.light);
        t.fillRect(2, 0, 28, 4, pal.accent);
        t.fillRect(2, 28, 28, 4, pal.accent);
      } else {
        // Decorative Arch / Trim Block
        drawBrickTile(t, rng, pal.base, pal.dark, pal.light, pal.accent, { trim: true });
        if (r === 2) {
          // Stained crimson slit
          t.fillRect(13, 8, 6, 18, PAL.cloakMid);
          t.fillRect(15, 10, 2, 14, PAL.crimsonGlow);
        } else if (r === 3) {
          // Ossuary skull niche
          t.fillRect(10, 10, 12, 14, PAL.voidBlack);
          t.fillEllipse(16, 17, 4, 4, PAL.boneMid);
        }
      }
      sheet.blit(t, (idx % cols) * tw, Math.floor(idx / cols) * th);
    }
  }

  // Tile 20: Wooden one-way rafter platform
  {
    const t = new PixelCanvas(tw, th);
    t.fillRect(0, 0, 32, 8, hex('#4a3121'));
    t.fillRect(0, 0, 32, 2, hex('#7a5338'));
    t.fillRect(0, 7, 32, 2, hex('#24160e'));
    t.fillRect(3, 2, 4, 5, PAL.steelDark);
    t.fillRect(25, 2, 4, 5, PAL.steelDark);
    t.fillRect(4, 9, 4, 8, hex('#332014'));
    t.fillRect(24, 9, 4, 8, hex('#332014'));
    sheet.blit(t, (20 % cols) * tw, Math.floor(20 / cols) * th);
  }

  // Tile 21: Iron cathedral one-way platform
  {
    const t = new PixelCanvas(tw, th);
    t.fillRect(0, 0, 32, 7, PAL.steelDark);
    t.fillRect(0, 0, 32, 2, PAL.steelLight);
    for (let x = 2; x < 30; x += 6) {
      t.fillRect(x, 2, 3, 4, PAL.voidBlack);
    }
    t.fillRect(0, 7, 32, 2, PAL.goldDark);
    sheet.blit(t, (21 % cols) * tw, Math.floor(21 / cols) * th);
  }

  // Tile 22: Shadow Veil Gate Tile
  {
    const t = new PixelCanvas(tw, th);
    t.fillRect(0, 0, 32, 32, hex('#130b1c'));
    for (let x = 4; x < 28; x += 6) {
      t.fillRect(x, 0, 3, 32, PAL.shadowPurple);
      t.fillRect(x + 1, 0, 1, 32, PAL.shadowGlow);
    }
    for (let y = 0; y < 32; y += 8) {
      t.drawLine(0, y, 31, y + 4, PAL.shadowGlow, 1);
    }
    sheet.blit(t, (22 % cols) * tw, Math.floor(22 / cols) * th);
  }

  // Tile 23: Cracked Hidden Wall Tile
  {
    const t = new PixelCanvas(tw, th);
    const pal = regionPalettes[3];
    drawBrickTile(t, rng, pal.base, pal.dark, pal.light, pal.accent, { cracked: true });
    sheet.blit(t, (23 % cols) * tw, Math.floor(23 / cols) * th);
  }

  // Tiles 24..31: Spikes, chains, stained glass, bridge stones, torches, banners
  for (let idx = 24; idx < 32; idx++) {
    const t = new PixelCanvas(tw, th);
    if (idx === 24) {
      // Gothic iron fence / balustrade
      t.fillRect(0, 26, 32, 6, PAL.ashDark);
      for (let x = 3; x < 30; x += 6) {
        t.fillRect(x, 8, 2, 18, PAL.steelMid);
        t.fillPolygon([[x - 1, 8], [x + 1, 3], [x + 3, 8]], PAL.steelLight);
      }
      t.fillRect(0, 14, 32, 2, PAL.steelDark);
    } else if (idx === 25) {
      // Hanging iron chains
      for (let y = 0; y < 32; y += 4) {
        t.fillRect(14, y, 4, 3, PAL.steelDark);
        t.fillRect(15, y + 1, 2, 2, PAL.steelLight);
      }
    } else if (idx === 26) {
      // Crimson Cathedral Stained Glass Window
      t.fillRect(2, 2, 28, 28, PAL.steelDark);
      t.fillPolygon([[6, 28], [6, 12], [16, 4], [26, 12], [26, 28]], PAL.cloakDark);
      t.fillPolygon([[9, 26], [9, 13], [16, 7], [23, 13], [23, 26]], PAL.cloakLight);
      t.fillRect(15, 6, 2, 22, PAL.steelDark);
      t.fillRect(6, 16, 20, 2, PAL.steelDark);
    } else if (idx === 27) {
      // Broken bridge deck (Ashen Castle)
      drawBrickTile(t, rng, regionPalettes[4].base, regionPalettes[4].dark, regionPalettes[4].light, PAL.goldLight, { topCap: true });
      t.fillRect(0, 16, 32, 16, [0, 0, 0, 0]);
      // Clear bottom half cleanly
      for (let py = 16; py < 32; py++) {
        for (let px = 0; px < 32; px++) {
          const i = (py * 32 + px) * 4;
          t.data[i] = t.data[i + 1] = t.data[i + 2] = t.data[i + 3] = 0;
        }
      }
    } else if (idx === 28) {
      // Wall Torch / Sconce
      t.fillRect(14, 16, 4, 10, PAL.steelDark);
      t.fillRect(12, 14, 8, 3, PAL.goldMid);
      t.fillEllipse(16, 10, 4, 5, PAL.emberMid);
      fEllipseGlow(t, 16, 9, 2, 3, PAL.emberWhite);
    } else if (idx === 29) {
      // Tattered Crimson Banner
      t.fillRect(4, 2, 24, 3, PAL.goldMid);
      t.fillPolygon([[7, 5], [25, 5], [25, 29], [16, 24], [7, 29]], PAL.cloakMid);
      t.fillRect(14, 7, 4, 14, PAL.goldLight);
    } else if (idx === 30) {
      // Boss Gate Sealed Iron Bars
      for (let x = 2; x < 30; x += 7) {
        t.fillRect(x, 0, 3, 32, PAL.steelDark);
        t.fillRect(x + 1, 0, 1, 32, PAL.crimsonGlow);
      }
      t.fillRect(0, 14, 32, 4, PAL.goldDark);
    } else {
      // Deep Void Background Stone
      drawBrickTile(t, rng, hex('#16141c'), hex('#0b090f'), hex('#221f2b'), hex('#2c2736'), {});
    }
    sheet.blit(t, (idx % cols) * tw, Math.floor(idx / cols) * th);
  }

  writePng('tiles/tileset_gothic.png', sheet);
}

function fEllipseGlow(c, cx, cy, rx, ry, color) {
  c.fillEllipse(cx, cy, rx, ry, color);
}

// ============================================================================
// 8. Parallax Backgrounds (480x270) & Menu Background (960x540)
// ============================================================================
function generateBackgrounds() {
  // bg_far.png: 480x270 seamless night sky, eclipse moon, stars, far peaks
  {
    const w = 480, h = 270;
    const c = new PixelCanvas(w, h);
    const rng = createRng(101);
    const skyTop = hex('#08070f');
    const skyBot = hex('#1d1426');
    for (let y = 0; y < h; y++) {
      const col = lerpColor(skyTop, skyBot, y / h);
      c.fillRect(0, y, w, 1, col);
    }
    // Stars
    for (let i = 0; i < 95; i++) {
      const sx = rng.int(0, w - 1);
      const sy = rng.int(4, 165);
      c.setPixel(sx, sy, i % 5 === 0 ? PAL.emberBright : PAL.steelRim);
    }
    // Pale Ashen Moon with crimson halo
    c.fillEllipse(340, 62, 34, 34, hex('#591b27', 90));
    c.fillEllipse(340, 62, 23, 23, PAL.boneMid);
    c.fillEllipse(337, 60, 20, 20, PAL.boneLight);
    c.fillEllipse(345, 58, 16, 16, hex('#2b2536', 85));

    // Seamless mountain ridge (periodic sin harmonics so x=0 matches x=479)
    for (let x = 0; x < w; x++) {
      const t = (x / w) * Math.PI * 2;
      const peak = 178 + Math.round(Math.sin(t * 2) * 18 + Math.cos(t * 5) * 9 + Math.sin(t * 9) * 4);
      c.fillRect(x, peak, 1, h - peak, hex('#120e1a'));
    }
    writePng('backgrounds/bg_far.png', c);
  }

  // bg_mid.png: 480x270 seamless gothic ruined spires, flying buttresses & arched viaduct
  {
    const w = 480, h = 270;
    const c = new PixelCanvas(w, h);
    const rng = createRng(202);
    const spires = [34, 102, 174, 246, 322, 396, 456];
    for (let i = 0; i < spires.length; i++) {
      const sx = spires[i];
      const sw = 26 + (i % 3) * 8;
      const sh = 112 + (i % 4) * 26;
      const topY = h - sh;
      // Main tower masonry + stepped buttress wings
      c.fillRect(sx - Math.floor(sw / 2), topY + 34, sw, sh, hex('#171220'));
      c.fillRect(sx - Math.floor(sw / 2) - 5, topY + 62, 5, sh - 62, hex('#130f1b'));
      c.fillRect(sx + Math.floor(sw / 2), topY + 62, 5, sh - 62, hex('#130f1b'));
      // Crenellations
      for (let bx = sx - Math.floor(sw / 2); bx < sx + Math.floor(sw / 2); bx += 5) {
        c.fillRect(bx, topY + 30, 3, 4, hex('#1d1728'));
      }
      // Steep gothic spire + side pinnacles + cross finial
      c.fillPolygon([[sx - Math.floor(sw / 2) - 1, topY + 32], [sx, topY + 4], [sx + Math.floor(sw / 2) + 1, topY + 32]], hex('#1e182b'));
      c.drawLine(sx, topY - 4, sx, topY + 6, hex('#2e253d'), 1);
      c.drawLine(sx - 2, topY - 1, sx + 2, topY - 1, hex('#2e253d'), 1);
      c.fillPolygon([[sx - Math.floor(sw / 2) - 4, topY + 62], [sx - Math.floor(sw / 2) - 2, topY + 48], [sx - Math.floor(sw / 2), topY + 62]], hex('#1e182b'));
      c.fillPolygon([[sx + Math.floor(sw / 2), topY + 62], [sx + Math.floor(sw / 2) + 2, topY + 48], [sx + Math.floor(sw / 2) + 4, topY + 62]], hex('#1e182b'));
      // Stone brick highlights
      for (let by = topY + 40; by < h - 45; by += 8) {
        if (rng.chance(0.6)) c.fillRect(sx - 6, by, 12, 1, hex('#251e33'));
      }
      // Lit gothic lancet windows
      c.fillRect(sx - 2, topY + 42, 4, 16, i % 2 === 0 ? PAL.cloakMid : PAL.emberDark);
      c.fillRect(sx - 1, topY + 44, 2, 12, i % 2 === 0 ? PAL.crimsonGlow : PAL.emberMid);
    }
    // Connecting ruined gothic viaduct with carved-out arches
    c.fillRect(0, 214, w, 56, hex('#130f1a'));
    for (let x = 0; x < w; x += 24) {
      c.clearEllipse(x + 12, 248, 7, 13);
      c.clearRect(x + 5, 248, 14, 22);
      if (rng.chance(0.55)) c.fillRect(x + 3, 210, 6, 4, hex('#1c1726'));
    }
    writePng('backgrounds/bg_mid.png', c);
  }

  // bg_near.png: 480x270 seamless foreground gothic arches, dead trees & drifting embers
  {
    const w = 480, h = 270;
    const c = new PixelCanvas(w, h);
    const rng = createRng(303);
    // Low mist band at bottom
    for (let y = 215; y < h; y++) {
      const a = Math.round(((y - 215) / 55) * 140);
      c.fillRect(0, y, w, 1, [20, 15, 28, a]);
    }
    // Dead twisted trees & iron columns
    for (const tx of [60, 190, 320, 440]) {
      c.drawLine(tx, h, tx - 3, 195, hex('#0f0c16'), 4);
      c.drawLine(tx - 3, 195, tx - 18, 170, hex('#0f0c16'), 2);
      c.drawLine(tx - 2, 198, tx + 16, 175, hex('#0f0c16'), 2);
    }
    // Embers
    for (let i = 0; i < 36; i++) {
      c.setPixel(rng.int(0, w - 1), rng.int(120, 260), i % 3 === 0 ? PAL.emberBright : PAL.emberMid);
    }
    writePng('backgrounds/bg_near.png', c);
  }

  // menu_bg.png: 960x540 dramatic dark gothic citadel + crimson moon + kneeling knight silhouette
  {
    const w = 960, h = 540;
    const c = new PixelCanvas(w, h);
    const rng = createRng(404);
    const skyTop = hex('#09070f');
    const skyMid = hex('#241221');
    const skyBot = hex('#3b1822');
    for (let y = 0; y < h; y++) {
      const t = y / h;
      const col = t < 0.55 ? lerpColor(skyTop, skyMid, t / 0.55) : lerpColor(skyMid, skyBot, (t - 0.55) / 0.45);
      c.fillRect(0, y, w, 1, col);
    }
    // Stars
    for (let i = 0; i < 160; i++) {
      c.setPixel(rng.int(0, w - 1), rng.int(0, 310), i % 7 === 0 ? PAL.emberBright : PAL.steelRim);
    }
    // Giant Crimson Eclipse with dithered atmospheric glow
    c.fillEllipse(480, 210, 142, 142, hex('#4f1320', 60));
    c.fillEllipse(480, 210, 112, 112, hex('#7d1d2d', 100));
    c.fillEllipse(480, 210, 88, 88, hex('#b8303e', 140));
    c.fillEllipse(480, 210, 74, 74, hex('#ffbe4f', 70));
    c.fillEllipse(480, 210, 70, 70, hex('#120c18'));

    // Far jagged mountain silhouettes
    for (let x = 0; x < w; x++) {
      const m = 370 + Math.round(Math.sin(x * 0.015) * 28 + Math.cos(x * 0.04) * 14);
      c.fillRect(x, m, 1, h - m, hex('#110d17'));
    }

    // Grand Gothic Citadel with flying buttresses, crenellations, pinnacles & rose window
    const towerXs = [235, 330, 480, 630, 725];
    const towerHs = [235, 305, 385, 305, 235];
    for (let i = 0; i < towerXs.length; i++) {
      const tx = towerXs[i];
      const th = towerHs[i];
      const tw = i === 2 ? 104 : 52;
      const top = h - th;
      c.fillRect(tx - tw / 2, top + 72, tw, th, hex('#130e19'));
      // Stepped buttresses
      c.fillRect(tx - tw / 2 - 10, top + 120, 10, th - 120, hex('#0e0b13'));
      c.fillRect(tx + tw / 2, top + 120, 10, th - 120, hex('#0e0b13'));
      // Battlements
      for (let bx = tx - tw / 2; bx < tx + tw / 2; bx += 8) {
        c.fillRect(bx, top + 66, 5, 6, hex('#1a1423'));
      }
      // Steep spire & flanking pinnacles
      c.fillPolygon([[tx - tw / 2 - 2, top + 72], [tx, top + 12], [tx + tw / 2 + 2, top + 72]], hex('#171120'));
      c.drawLine(tx, top, tx, top + 16, hex('#2c223b'), 2);
      c.drawLine(tx - 5, top + 6, tx + 5, top + 6, hex('#2c223b'), 2);
      c.fillPolygon([[tx - tw / 2 - 8, top + 120], [tx - tw / 2 - 5, top + 92], [tx - tw / 2, top + 120]], hex('#171120'));
      c.fillPolygon([[tx + tw / 2, top + 120], [tx + tw / 2 + 5, top + 92], [tx + tw / 2 + 8, top + 120]], hex('#171120'));
      // Lancet or Rose window
      if (i === 2) {
        c.fillEllipse(tx, top + 108, 16, 16, PAL.cloakDark);
        c.fillEllipse(tx, top + 108, 11, 11, PAL.crimsonGlow);
        c.fillRect(tx - 1, top + 92, 2, 32, hex('#130e19'));
        c.fillRect(tx - 16, top + 107, 32, 2, hex('#130e19'));
      } else {
        c.fillRect(tx - 4, top + 96, 8, 28, PAL.emberDark);
        c.fillRect(tx - 2, top + 100, 4, 20, PAL.emberBright);
      }
    }
    // Connecting gothic bridge/wall between towers
    c.fillRect(235, 365, 490, 90, hex('#0f0b15'));
    for (let x = 250; x < 710; x += 40) {
      c.fillEllipse(x + 12, 405, 10, 20, hex('#1a111d'));
    }
    // Ruined bridge / foreground cliff
    c.fillPolygon([[0, 440], [380, 430], [580, 448], [960, 435], [960, 540], [0, 540]], hex('#0b0910'));
    // Kneeling Knight silhouette with planted greatsword on cliff (right of center)
    const kx = 710, ky = 432;
    c.fillPolygon([[kx - 28, ky], [kx - 10, ky - 34], [kx + 12, ky - 28], [kx + 22, ky]], hex('#17121e'));
    c.fillRect(kx - 7, ky - 46, 14, 14, hex('#1c1624'));
    c.setPixel(kx + 2, ky - 40, PAL.emberBright);
    drawShadedSword(c, kx + 18, ky + 4, kx + 20, ky - 56, PAL.steelDark, PAL.steelLight, PAL.goldMid, 3);

    // Floating embers across foreground
    for (let i = 0; i < 140; i++) {
      const ex = rng.int(0, w - 1);
      const ey = rng.int(180, h - 10);
      const col = i % 3 === 0 ? PAL.emberWhite : i % 2 === 0 ? PAL.emberBright : PAL.crimsonGlow;
      c.fillRect(ex, ey, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1, col);
    }
    writePng('backgrounds/menu_bg.png', c);
  }
}

// ============================================================================
// 9. UI Logo (420x128) & UI Icons (24x24, 8 cols x 1 row)
// ============================================================================
const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function generateLogo() {
  const w = 420, h = 128;
  const c = new PixelCanvas(w, h);

  // Ornamental Gothic Heraldic Banner & Vertical Greatsword Crest behind Title
  c.fillPolygon([[28, 36], [392, 36], [408, 64], [392, 96], [28, 96], [12, 64]], hex('#110d17', 210));
  c.fillPolygon([[34, 40], [386, 40], [398, 64], [386, 92], [34, 92], [22, 64]], hex('#1b1524', 215));
  c.drawLine(24, 64, 396, 64, PAL.goldDark, 4);
  c.drawLine(34, 64, 386, 64, PAL.steelMid, 2);
  // Central vertical greatsword & diamond crest
  drawShadedSword(c, 210, 118, 210, 8, PAL.steelDark, PAL.steelRim, PAL.goldLight, 4);
  c.fillPolygon([[210, 14], [234, 64], [210, 114], [186, 64]], PAL.cloakDark);
  c.fillPolygon([[210, 22], [226, 64], [210, 106], [194, 64]], PAL.goldDark);
  c.fillPolygon([[210, 28], [220, 64], [210, 100], [200, 64]], PAL.emberDark);

  // Render "ASHEN OATH" in crisp pixel blocks (scale=5, serif accents)
  const text = 'ASHEN OATH';
  const scale = 5;
  const charStep = 6 * scale + 4; // 34px
  const totalW = text.length * charStep - 4;
  const startX = Math.floor((w - totalW) / 2);
  const startY = 38;

  for (let i = 0; i < text.length; i++) {
    const glyph = PIXEL_FONT_5X7[text[i]];
    const gx = startX + i * charStep;
    for (let ry = 0; ry < 7; ry++) {
      for (let rx = 0; rx < 5; rx++) {
        if (glyph[ry][rx] === '1') {
          const px = gx + rx * scale;
          const py = startY + ry * scale;
          // Drop shadow
          c.fillRect(px + 2, py + 3, scale, scale, PAL.voidBlack);
          // Gradient fill from boneLight/goldLight top to emberMid/crimson bottom
          const t = ry / 6;
          const col = t < 0.45
            ? lerpColor(PAL.emberWhite, PAL.goldLight, t / 0.45)
            : lerpColor(PAL.goldLight, PAL.crimsonGlow, (t - 0.45) / 0.55);
          c.fillRect(px, py, scale, scale, col);
          if (ry === 0) c.fillRect(px, py, scale, 1, PAL.emberWhite);
        }
      }
    }
  }

  // Ornamental rune border bar & embers beneath title
  c.fillRect(68, 86, 284, 3, PAL.goldMid);
  c.fillRect(110, 92, 200, 2, PAL.crimsonGlow);
  for (let x = 76; x <= 344; x += 16) {
    c.fillRect(x, 85, 4, 5, PAL.emberBright);
  }
  c.applyOutline(PAL.outline);
  writePng('ui/logo_ashen_oath.png', c);
}

function generateUiIcons() {
  const fw = 24, fh = 24, cols = 8;
  const sheet = new PixelCanvas(fw * cols, fh);

  for (let idx = 0; idx < 8; idx++) {
    const f = new PixelCanvas(fw, fh);
    if (idx === 0) {
      // 0: Heart
      f.fillEllipse(8, 9, 5, 5, PAL.crimsonGlow);
      f.fillEllipse(16, 9, 5, 5, PAL.crimsonGlow);
      f.fillPolygon([[3, 10], [21, 10], [12, 20]], PAL.cloakMid);
      f.fillRect(6, 7, 4, 4, PAL.emberWhite);
    } else if (idx === 1) {
      // 1: Stamina (Lightning / Ember Crest)
      f.fillPolygon([[13, 2], [6, 13], [12, 13], [10, 22], [18, 10], [12, 10]], PAL.emeraldHeal);
      f.fillRect(11, 7, 3, 5, PAL.emberWhite);
    } else if (idx === 2) {
      // 2: Ember Flask
      f.fillRect(9, 3, 6, 3, PAL.goldLight);
      f.fillRect(10, 6, 4, 3, PAL.goldMid);
      f.fillEllipse(12, 15, 6, 6, PAL.emberDark);
      f.fillEllipse(12, 15, 4, 4, PAL.emberBright);
      f.setPixel(10, 12, PAL.emberWhite);
    } else if (idx === 3) {
      // 3: Shadow Dash icon
      f.fillPolygon([[3, 12], [13, 5], [13, 9], [21, 12], [13, 15], [13, 19]], PAL.shadowGlow);
      f.drawLine(3, 8, 10, 8, PAL.shadowPurple, 2);
      f.drawLine(3, 16, 10, 16, PAL.shadowPurple, 2);
    } else if (idx === 4) {
      // 4: Ashen Leap (Winged Up Arrow)
      f.fillPolygon([[12, 3], [5, 11], [9, 11], [9, 20], [15, 20], [15, 11], [19, 11]], PAL.emberBright);
      f.drawLine(3, 16, 8, 12, PAL.boneLight, 2);
      f.drawLine(21, 16, 16, 12, PAL.boneLight, 2);
    } else if (idx === 5) {
      // 5: Sword
      drawShadedSword(f, 5, 19, 19, 5, PAL.steelDark, PAL.steelRim, PAL.goldLight, 2);
    } else if (idx === 6) {
      // 6: Shield
      f.fillPolygon([[5, 4], [19, 4], [18, 14], [12, 21], [6, 14]], PAL.steelMid);
      f.fillRect(11, 6, 2, 12, PAL.goldLight);
      f.fillRect(7, 10, 10, 2, PAL.goldLight);
    } else {
      // 7: Skull
      f.fillEllipse(12, 10, 7, 6, PAL.boneLight);
      f.fillRect(8, 15, 8, 4, PAL.boneMid);
      f.fillRect(8, 9, 3, 3, PAL.voidBlack);
      f.fillRect(13, 9, 3, 3, PAL.voidBlack);
      f.setPixel(9, 10, PAL.crimsonGlow);
      f.setPixel(14, 10, PAL.crimsonGlow);
    }
    f.applyOutline(PAL.outline);
    sheet.blit(f, idx * fw, 0);
  }
  writePng('ui/ui_icons.png', sheet);
}

// ============================================================================
// 10. Local 22050Hz 16-bit PCM WAV Audio Synthesis
// ============================================================================
const SAMPLE_RATE = 22050;

function writeWav(relPath, samplesFloat) {
  const numSamples = samplesFloat.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format = 1
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samplesFloat[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  const fullPath = path.join(ASSETS_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buf);
}

function synthBgmLoop(durationSec, generatorFn) {
  const n = Math.floor(SAMPLE_RATE * durationSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    let s = generatorFn(t, durationSec);
    // Seamless short loop crossfade window at edges (20ms)
    const fadeSamples = Math.floor(SAMPLE_RATE * 0.02);
    if (i < fadeSamples) s *= i / fadeSamples;
    else if (i > n - fadeSamples) s *= (n - i) / fadeSamples;
    out[i] = Math.tanh(s * 0.85) * 0.65;
  }
  return out;
}

function generateAudioFiles() {
  // BGM Menu: 8s D-minor gothic organ/choir drone loop (Dm -> Bb -> Gm -> A)
  const menuChords = [
    [146.83, 220.0, 261.63, 349.23],
    [116.54, 174.61, 233.08, 293.66],
    [98.0, 146.83, 196.0, 233.08],
    [110.0, 164.81, 220.0, 277.18],
  ];
  writeWav(
    'audio/bgm_menu.wav',
    synthBgmLoop(8.0, (t) => {
      const bar = Math.floor(t / 2.0) % 4;
      const chord = menuChords[bar];
      const barFrac = (t % 2.0) / 2.0;
      const env = Math.sin(barFrac * Math.PI) * 0.35 + 0.65;
      let s = 0;
      for (let k = 0; k < chord.length; k++) {
        const f = chord[k];
        s += (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.18) * (0.28 / chord.length);
      }
      // Subtle bell chime every 2s
      const chimeEnv = Math.exp(-(t % 2.0) * 3.5);
      s += Math.sin(2 * Math.PI * chord[3] * 2 * t) * chimeEnv * 0.14;
      return s * env;
    })
  );

  // BGM Explore: 8s dark ambient pulse + minor arpeggio
  const arpNotes = [146.83, 174.61, 220.0, 261.63, 220.0, 174.61, 164.81, 130.81];
  writeWav(
    'audio/bgm_explore.wav',
    synthBgmLoop(8.0, (t) => {
      const step = Math.floor(t / 0.5) % arpNotes.length;
      const stepT = t % 0.5;
      const noteFreq = arpNotes[step];
      const drone = Math.sin(2 * Math.PI * 73.42 * t) * 0.25 + Math.sin(2 * Math.PI * 110.0 * t) * 0.15;
      const pluck = Math.sin(2 * Math.PI * noteFreq * t) * Math.exp(-stepT * 5.0) * 0.28;
      const pulse = Math.sin(2 * Math.PI * 0.25 * t) * 0.15 + 0.85;
      return (drone + pluck) * pulse;
    })
  );

  // BGM Boss: 8s urgent driving D-minor bass ostinato + choir brass
  const bassSeq = [73.42, 73.42, 87.31, 73.42, 98.0, 73.42, 110.0, 82.41];
  writeWav(
    'audio/bgm_boss.wav',
    synthBgmLoop(8.0, (t) => {
      const beat = Math.floor(t / 0.25) % bassSeq.length;
      const beatT = t % 0.25;
      const bf = bassSeq[beat];
      const saw = ((t * bf) % 1) * 2 - 1;
      const bass = (Math.sin(2 * Math.PI * bf * t) * 0.5 + saw * 0.25) * Math.exp(-beatT * 6.0) * 0.45;
      const bar = Math.floor(t / 2.0) % 4;
      const leadFreq = [293.66, 349.23, 329.63, 277.18][bar];
      const choir = (Math.sin(2 * Math.PI * leadFreq * t) + Math.sin(2 * Math.PI * (leadFreq * 1.5) * t) * 0.4) * 0.18;
      return bass + choir;
    })
  );

  // Helper for SFX
  const makeSfx = (dur, fn) => {
    const n = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(n);
    const rng = createRng(Math.round(dur * 10000));
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      out[i] = Math.tanh(fn(t, dur, rng) * 0.9) * 0.85;
    }
    return out;
  };

  // sfx_slash
  writeWav('audio/sfx_slash.wav', makeSfx(0.18, (t, d, rng) => {
    const env = Math.exp(-t * 22);
    const noise = (rng.next() * 2 - 1) * 0.55;
    const sweep = Math.sin(2 * Math.PI * (650 - (t / d) * 480) * t) * 0.45;
    return (noise + sweep) * env;
  }));

  // sfx_heavy
  writeWav('audio/sfx_heavy.wav', makeSfx(0.32, (t, d, rng) => {
    const env = Math.exp(-t * 11);
    const noise = (rng.next() * 2 - 1) * 0.5;
    const sub = Math.sin(2 * Math.PI * (220 - (t / d) * 160) * t) * 0.7;
    return (noise + sub) * env;
  }));

  // sfx_hit
  writeWav('audio/sfx_hit.wav', makeSfx(0.2, (t, _d, rng) => {
    const env = Math.exp(-t * 24);
    const thud = Math.sin(2 * Math.PI * (140 * Math.exp(-t * 10)) * t) * 0.8;
    const crunch = (rng.next() * 2 - 1) * 0.45;
    return (thud + crunch) * env;
  }));

  // sfx_dodge
  writeWav('audio/sfx_dodge.wav', makeSfx(0.16, (t, d, rng) => {
    const env = Math.sin((t / d) * Math.PI);
    const whoosh = (rng.next() * 2 - 1) * 0.45;
    const tone = Math.sin(2 * Math.PI * (240 + (t / d) * 180) * t) * 0.3;
    return (whoosh + tone) * env;
  }));

  // sfx_block (metallic clang / parry ring)
  writeWav('audio/sfx_block.wav', makeSfx(0.28, (t) => {
    const env = Math.exp(-t * 12);
    return (
      Math.sin(2 * Math.PI * 520 * t) * 0.45 +
      Math.sin(2 * Math.PI * 845 * t) * 0.35 +
      Math.sin(2 * Math.PI * 1310 * t) * 0.2
    ) * env;
  }));

  // sfx_heal (warm ascending chime)
  writeWav('audio/sfx_heal.wav', makeSfx(0.45, (t) => {
    const env = Math.sin(Math.min(1, t / 0.08) * (Math.PI / 2)) * Math.exp(-t * 4.5);
    return (
      Math.sin(2 * Math.PI * 440 * t) * 0.35 +
      Math.sin(2 * Math.PI * 554.37 * t) * 0.3 +
      Math.sin(2 * Math.PI * 659.25 * t) * 0.25 +
      Math.sin(2 * Math.PI * 880 * t) * 0.2
    ) * env;
  }));

  // sfx_death (low descending toll)
  writeWav('audio/sfx_death.wav', makeSfx(0.75, (t, d, rng) => {
    const env = Math.exp(-t * 3.5);
    const f = 146.83 * Math.exp(-t * 1.4);
    const toll = Math.sin(2 * Math.PI * f * t) * 0.55 + Math.sin(2 * Math.PI * f * 0.5 * t) * 0.45;
    const ash = (rng.next() * 2 - 1) * 0.15 * (1 - t / d);
    return (toll + ash) * env;
  }));

  // sfx_telegraph (sharp metallic glint)
  writeWav('audio/sfx_telegraph.wav', makeSfx(0.24, (t, d) => {
    const env = Math.sin((t / d) * Math.PI) * Math.exp(-t * 4);
    return (Math.sin(2 * Math.PI * (780 + (t / d) * 420) * t) * 0.5 + Math.sin(2 * Math.PI * 1560 * t) * 0.25) * env;
  }));

  // sfx_ability (arcane shadow/ember surge)
  writeWav('audio/sfx_ability.wav', makeSfx(0.42, (t, d, rng) => {
    const env = Math.exp(-t * 5.5);
    const f = 220 + (t / d) * 440;
    const shimmer = Math.sin(2 * Math.PI * f * t) * 0.45 + Math.sin(2 * Math.PI * f * 1.5 * t) * 0.25;
    const hiss = (rng.next() * 2 - 1) * 0.2;
    return (shimmer + hiss) * env;
  }));

  // sfx_checkpoint (sanctified ember ignition)
  writeWav('audio/sfx_checkpoint.wav', makeSfx(0.55, (t, _d, rng) => {
    const env = Math.exp(-t * 4.2);
    const chord = Math.sin(2 * Math.PI * 293.66 * t) * 0.35 + Math.sin(2 * Math.PI * 440 * t) * 0.3 + Math.sin(2 * Math.PI * 587.33 * t) * 0.25;
    const crackle = (rng.next() * 2 - 1) * 0.2 * Math.exp(-t * 10);
    return (chord + crackle) * env;
  }));

  // sfx_victory (noble D-minor->D-major fanfare resolve)
  writeWav('audio/sfx_victory.wav', makeSfx(0.95, (t) => {
    const env = Math.min(1, t / 0.05) * Math.exp(-t * 2.2);
    const third = t < 0.35 ? 349.23 : 369.99; // F -> F# Picardy third
    return (
      Math.sin(2 * Math.PI * 293.66 * t) * 0.35 +
      Math.sin(2 * Math.PI * third * t) * 0.3 +
      Math.sin(2 * Math.PI * 440.0 * t) * 0.3 +
      Math.sin(2 * Math.PI * 587.33 * t) * 0.25
    ) * env;
  }));
}

// ============================================================================
// Main Execution
// ============================================================================
function main() {
  console.log('[generate-assets] Generating ASHEN OATH Gothic Pixel Art & WAV Audio...');
  generatePlayerSheet();
  generateHollowSoldierSheet();
  generateCursedArcherSheet();
  generateGraveHoundSheet();
  generateCathedralKnightSheet();
  generateCrimsonPaladinSheet();
  generateAshenKingSheet();
  generateNpcsPropsSheet();
  generateFxSheet();
  generateTileset();
  generateBackgrounds();
  generateLogo();
  generateUiIcons();
  generateAudioFiles();
  console.log('[generate-assets] Complete. All assets written to public/assets/.');
}

main();
