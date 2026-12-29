'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { resolveFfmpegBinary } = require('../music/stream');

const DEFAULT_FONT_PATH = path.resolve(__dirname, '..', '..', 'assets', 'fonts', 'PlusJakartaSans-Bold.ttf');
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CARD_W = 360;
const CARD_H = 124;
const AVATAR_SIZE = 98; // radius 49
const RING_CX = 64;
const RING_CY = 62;
const RING_OUTER_R = 54;
const RING_INNER_R = 49;

const CARD_X0 = 64;
const CARD_X1 = 352;
const CARD_Y0 = 14;
const CARD_Y1 = 110;
const CARD_RADIUS = 6;

const DEFAULT_ACCENT = [240, 178, 50]; // #F0B232 warm gold
const MAKI_RING_PALETTE = [
  '#E8853D', // tangerine
  '#EB789A', // rose pink
  '#62C8E8', // sky cyan
  '#D9B66C', // champagne gold
  '#57D19A', // mint green
  '#A78BFA', // soft violet
  '#F26D6D', // coral red
  '#58B9FF', // azure blue
];

function pickLevelRingHex({ roleHex = null, userId = '', level = 1 } = {}) {
  if (roleHex && typeof roleHex === 'string') {
    const clean = roleHex.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(clean) && clean !== '000000') {
      return `#${clean.toUpperCase()}`;
    }
  }
  const key = `${userId}:${level}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return MAKI_RING_PALETTE[hash % MAKI_RING_PALETTE.length];
}
const BG_COLOR = [35, 38, 44]; // #23262C Discord dark slate
const BORDER_COLOR = [46, 50, 58]; // #2E323A subtle hairline
const TEXT_COLOR = [242, 243, 245]; // #F2F3F5 crisp off-white

// Precompute IEEE CRC32 lookup table for PNG chunk encoding
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter type None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseHexRgb(hex) {
  if (!hex || typeof hex !== 'string') return DEFAULT_ACCENT;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return DEFAULT_ACCENT;
  const intVal = Number.parseInt(clean, 16);
  if (intVal === 0) return DEFAULT_ACCENT;
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function blendPixel(rgba, w, x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= w || alpha <= 0) return;
  const i = (y * w + x) * 4;
  const a = clamp01(alpha);
  const da = rgba[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  rgba[i] = Math.round((r * a + rgba[i] * da * (1 - a)) / outA);
  rgba[i + 1] = Math.round((g * a + rgba[i + 1] * da * (1 - a)) / outA);
  rgba[i + 2] = Math.round((b * a + rgba[i + 2] * da * (1 - a)) / outA);
  rgba[i + 3] = Math.round(outA * 255);
}

function sdRoundRect(px, py, x0, y0, x1, y1, radius) {
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const hx = (x1 - x0) * 0.5 - radius;
  const hy = (y1 - y0) * 0.5 - radius;
  const dx = Math.abs(px - cx) - hx;
  const dy = Math.abs(py - cy) - hy;
  const ox = dx > 0 ? dx : 0;
  const oy = dy > 0 ? dy : 0;
  const outside = Math.hypot(ox, oy);
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

// Segment distance helper for crisp vector/SDF glyph strokes
function distSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-6) return Math.hypot(px - x1, py - y1);
  const t = clamp01(((px - x1) * vx + (py - y1) * vy) / len2);
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function distArc(px, py, cx, cy, r, aStart, aEnd) {
  const ang = Math.atan2(py - cy, px - cx);
  // Normalize angle difference within [0, 2*PI)
  const twoPi = Math.PI * 2;
  let rel = (ang - aStart) % twoPi;
  if (rel < 0) rel += twoPi;
  let span = (aEnd - aStart) % twoPi;
  if (span < 0) span += twoPi;
  if (span === 0 || rel <= span) {
    return Math.abs(Math.hypot(px - cx, py - cy) - r);
  }
  const ex1 = cx + Math.cos(aStart) * r;
  const ey1 = cy + Math.sin(aStart) * r;
  const ex2 = cx + Math.cos(aEnd) * r;
  const ey2 = cy + Math.sin(aEnd) * r;
  return Math.min(Math.hypot(px - ex1, py - ey1), Math.hypot(px - ex2, py - ey2));
}

// Clean geometric bold glyph definitions in normalized box [0..advance, 0..1] (y=0 top, y=1 bottom)
const GLYPHS = {
  l: { w: 0.28, sdf: (x, y) => distSegment(x, y, 0.14, 0.04, 0.14, 0.94) },
  e: {
    w: 0.62,
    sdf: (x, y) => {
      const cx = 0.31;
      const cy = 0.64;
      const r = 0.27;
      // Full round bowl minus lower-right opening (0.28 to 1.05 rad)
      const bowl = distArc(x, y, cx, cy, r, 0.95, Math.PI * 2 + 0.04);
      const bar = distSegment(x, y, cx - r, cy - 0.02, cx + r, cy - 0.02);
      return Math.min(bowl, bar);
    },
  },
  v: {
    w: 0.62,
    sdf: (x, y) => Math.min(
      distSegment(x, y, 0.07, 0.38, 0.31, 0.93),
      distSegment(x, y, 0.55, 0.38, 0.31, 0.93)
    ),
  },
  ' ': { w: 0.34, sdf: () => 99 },
  0: {
    w: 0.66,
    sdf: (x, y) => Math.abs(distSegment(x, y, 0.33, 0.29, 0.33, 0.69) - 0.24),
  },
};
GLYPHS['1'] = {
  w: 0.44,
  sdf: (x, y) => Math.min(
    distSegment(x, y, 0.27, 0.08, 0.27, 0.93),
    distSegment(x, y, 0.10, 0.24, 0.27, 0.08)
  ),
};
GLYPHS['2'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distArc(x, y, 0.32, 0.30, 0.23, Math.PI * 1.05, Math.PI * 2 + 0.35),
    distSegment(x, y, 0.52, 0.39, 0.10, 0.92),
    distSegment(x, y, 0.10, 0.92, 0.56, 0.92)
  ),
};
GLYPHS['3'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distArc(x, y, 0.31, 0.28, 0.22, -Math.PI * 0.92, Math.PI * 0.5),
    distArc(x, y, 0.31, 0.72, 0.23, -Math.PI * 0.5, Math.PI * 0.92)
  ),
};
GLYPHS['4'] = {
  w: 0.66,
  sdf: (x, y) => Math.min(
    distSegment(x, y, 0.46, 0.08, 0.46, 0.93),
    distSegment(x, y, 0.46, 0.08, 0.08, 0.68),
    distSegment(x, y, 0.08, 0.68, 0.58, 0.68)
  ),
};
GLYPHS['5'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distSegment(x, y, 0.14, 0.09, 0.54, 0.09),
    distSegment(x, y, 0.14, 0.09, 0.12, 0.48),
    distArc(x, y, 0.31, 0.69, 0.25, -Math.PI * 0.78, Math.PI * 0.85)
  ),
};
GLYPHS['6'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distArc(x, y, 0.32, 0.68, 0.25, 0, Math.PI * 2),
    distArc(x, y, 0.37, 0.46, 0.30, Math.PI * 0.95, Math.PI * 1.56)
  ),
};
GLYPHS['7'] = {
  w: 0.62,
  sdf: (x, y) => Math.min(
    distSegment(x, y, 0.08, 0.09, 0.55, 0.09),
    distSegment(x, y, 0.55, 0.09, 0.23, 0.93)
  ),
};
GLYPHS['8'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distArc(x, y, 0.32, 0.29, 0.20, 0, Math.PI * 2),
    distArc(x, y, 0.32, 0.71, 0.23, 0, Math.PI * 2)
  ),
};
GLYPHS['9'] = {
  w: 0.64,
  sdf: (x, y) => Math.min(
    distArc(x, y, 0.32, 0.32, 0.24, 0, Math.PI * 2),
    distArc(x, y, 0.27, 0.54, 0.29, -Math.PI * 0.05, Math.PI * 0.56)
  ),
};

function drawSdfText(rgba, w, h, text, centerX, centerY, glyphHeight, strokeNorm, color) {
  const gap = 0.085;
  const chars = [...String(text || '')].map((ch) => GLYPHS[ch] || GLYPHS[' ']);
  const totalNormW = chars.reduce((s, g) => s + g.w, 0) + Math.max(0, chars.length - 1) * gap;
  const totalPxW = totalNormW * glyphHeight;
  let cursorX = centerX - totalPxW * 0.5;
  const topY = centerY - glyphHeight * 0.5;
  const halfStroke = strokeNorm * 0.5;
  const aaNorm = 1.15 / glyphHeight;

  for (const glyph of chars) {
    const gwPx = glyph.w * glyphHeight;
    const xMin = Math.max(0, Math.floor(cursorX - glyphHeight * 0.2));
    const xMax = Math.min(w - 1, Math.ceil(cursorX + gwPx + glyphHeight * 0.2));
    const yMin = Math.max(0, Math.floor(topY - glyphHeight * 0.15));
    const yMax = Math.min(h - 1, Math.ceil(topY + glyphHeight * 1.15));

    for (let y = yMin; y <= yMax; y += 1) {
      const ny = (y + 0.5 - topY) / glyphHeight;
      for (let x = xMin; x <= xMax; x += 1) {
        const nx = (x + 0.5 - cursorX) / glyphHeight;
        const d = glyph.sdf(nx, ny) - halfStroke;
        if (d < aaNorm) {
          const cov = 1 - smoothstep(-aaNorm * 0.65, aaNorm, d);
          if (cov > 0.01) blendPixel(rgba, w, x, y, color[0], color[1], color[2], cov);
        }
      }
    }
    cursorX += (glyph.w + gap) * glyphHeight;
  }
}

function decodeAvatarToRawRgba(imageBuffer, size = AVATAR_SIZE, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const ffmpegBin = resolveFfmpegBinary();
    const proc = spawn(
      ffmpegBin,
      [
        '-loglevel', 'error',
        '-i', 'pipe:0',
        '-vf', `scale=${size}:${size}:flags=lanczos`,
        '-frames:v', '1',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const chunks = [];
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      finish(null);
    }, timeoutMs);
    timer.unref?.();

    proc.stdout.on('data', (chunk) => chunks.push(chunk));
    proc.stdin.on('error', () => {});
    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      if (code !== 0) return finish(null);
      const out = Buffer.concat(chunks);
      const expected = size * size * 4;
      finish(out.length >= expected ? out.subarray(0, expected) : null);
    });
    proc.stdin.end(imageBuffer);
  });
}

async function fetchAvatarRgba(avatarUrl) {
  if (!avatarUrl || !/^https?:\/\//i.test(avatarUrl)) return null;
  try {
    const res = await fetch(avatarUrl, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (!arr || arr.byteLength === 0) return null;
    return await decodeAvatarToRawRgba(Buffer.from(arr), AVATAR_SIZE);
  } catch {
    return null;
  }
}

function escapeFfmpegFilterPath(filePath) {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function escapeFfmpegDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function renderTextWithFfmpeg(rgba, label, fontPath = DEFAULT_FONT_PATH, timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!fontPath || !fs.existsSync(fontPath)) return resolve(null);
    const ffmpegBin = resolveFfmpegBinary();
    const fontSize = label.length >= 11 ? 26 : label.length >= 9 ? 30 : 34;
    const escapedFont = escapeFfmpegFilterPath(fontPath);
    const escapedText = escapeFfmpegDrawtext(label);
    const vf = `drawtext=fontfile='${escapedFont}':text='${escapedText}':fontcolor=0xF2F3F5:fontsize=${fontSize}:x=234-tw/2:y=62-th/2:shadowcolor=0x000000@0.35:shadowx=0:shadowy=2`;

    const proc = spawn(
      ffmpegBin,
      [
        '-loglevel', 'error',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', `${CARD_W}x${CARD_H}`,
        '-i', 'pipe:0',
        '-vf', vf,
        '-frames:v', '1',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    );

    const chunks = [];
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      finish(null);
    }, timeoutMs);
    timer.unref?.();

    proc.stdout.on('data', (chunk) => chunks.push(chunk));
    proc.stdin.on('error', () => {});
    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      if (code !== 0) return finish(null);
      const out = Buffer.concat(chunks);
      if (out.length < 24 || !out.subarray(0, 8).equals(PNG_SIGNATURE)) return finish(null);
      finish(out);
    });
    proc.stdin.end(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength));
  });
}

async function renderLevelUpCard({ avatarUrl = null, level = 1, accentHex = '#F0B232', fontPath = DEFAULT_FONT_PATH } = {}) {
  const safeLevel = Math.max(0, Math.floor(Number(level) || 0));
  const accent = parseHexRgb(accentHex);
  const rgba = new Uint8Array(CARD_W * CARD_H * 4);

  // 1. Right dark rounded rectangle card
  for (let y = CARD_Y0 - 2; y <= CARD_Y1 + 2; y += 1) {
    for (let x = CARD_X0 - 2; x <= CARD_X1 + 2; x += 1) {
      const d = sdRoundRect(x + 0.5, y + 0.5, CARD_X0, CARD_Y0, CARD_X1, CARD_Y1, CARD_RADIUS);
      if (d < 1.0) {
        const cov = 1 - smoothstep(-0.7, 0.9, d);
        if (d > -1.35) {
          blendPixel(rgba, CARD_W, x, y, BORDER_COLOR[0], BORDER_COLOR[1], BORDER_COLOR[2], cov);
        }
        const fillCov = 1 - smoothstep(-1.1, -0.3, d);
        if (fillCov > 0) {
          blendPixel(rgba, CARD_W, x, y, BG_COLOR[0], BG_COLOR[1], BG_COLOR[2], fillCov);
        }
      }
    }
  }

  // 2. Fetch avatar (graceful fallback if unavailable)
  const avatarRgba = await fetchAvatarRgba(avatarUrl);

  // 3. Draw circular avatar + accent ring overlapping left edge of card
  const minX = Math.max(0, RING_CX - RING_OUTER_R - 2);
  const maxX = Math.min(CARD_W - 1, RING_CX + RING_OUTER_R + 2);
  const minY = Math.max(0, RING_CY - RING_OUTER_R - 2);
  const maxY = Math.min(CARD_H - 1, RING_CY + RING_OUTER_R + 2);

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dist = Math.hypot(x + 0.5 - RING_CX, y + 0.5 - RING_CY);
      if (dist > RING_OUTER_R + 1.0) continue;

      const outerCov = 1 - smoothstep(RING_OUTER_R - 0.7, RING_OUTER_R + 0.9, dist);
      blendPixel(rgba, CARD_W, x, y, accent[0], accent[1], accent[2], outerCov);

      if (dist < RING_INNER_R + 0.9) {
        const innerCov = 1 - smoothstep(RING_INNER_R - 0.7, RING_INNER_R + 0.9, dist);
        if (avatarRgba) {
          const ax = Math.min(AVATAR_SIZE - 1, Math.max(0, x - (RING_CX - RING_INNER_R)));
          const ay = Math.min(AVATAR_SIZE - 1, Math.max(0, y - (RING_CY - RING_INNER_R)));
          const si = (ay * AVATAR_SIZE + ax) * 4;
          blendPixel(rgba, CARD_W, x, y, avatarRgba[si], avatarRgba[si + 1], avatarRgba[si + 2], innerCov);
        } else {
          // Subtle gradient dark fallback circle
          const t = clamp01((y - (RING_CY - RING_INNER_R)) / AVATAR_SIZE);
          const fr = Math.round(48 + t * (accent[0] - 48) * 0.25);
          const fg = Math.round(52 + t * (accent[1] - 52) * 0.25);
          const fb = Math.round(62 + t * (accent[2] - 62) * 0.25);
          blendPixel(rgba, CARD_W, x, y, fr, fg, fb, innerCov);
        }
      }
    }
  }

  // 4. Crisp centered "level <N>" typography inside right card panel
  const label = `level ${safeLevel}`;
  const ffmpegPng = await renderTextWithFfmpeg(rgba, label, fontPath);
  if (ffmpegPng) return ffmpegPng;

  // Fallback: built-in SDF stroke font if ffmpeg drawtext or font file is unavailable
  const glyphH = label.length >= 11 ? 28 : label.length >= 9 ? 32 : 36;
  drawSdfText(rgba, CARD_W, CARD_H, label, 234, 62, glyphH, 0.145, TEXT_COLOR);

  return encodeRgbaToPng(CARD_W, CARD_H, rgba);
}

module.exports = {
  CARD_H,
  CARD_W,
  DEFAULT_FONT_PATH,
  MAKI_RING_PALETTE,
  encodeRgbaToPng,
  parseHexRgb,
  pickLevelRingHex,
  renderLevelUpCard,
};
