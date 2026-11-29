/**
 * Pure-JS PNG rasterizer for SVG path strings ("M x y L x y ...").
 * Used as fallback if react-native-svg's native toDataURL() is unavailable,
 * guaranteeing that the uploaded signature PNG matches the user's drawn strokes.
 */

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (a << 16) | (b << 8) | c;
    out += BASE64_CHARS[(triplet >> 18) & 63];
    out += BASE64_CHARS[(triplet >> 12) & 63];
    out += i + 1 < len ? BASE64_CHARS[(triplet >> 6) & 63] : '=';
    out += i + 2 < len ? BASE64_CHARS[triplet & 63] : '=';
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function encodeRgbaToPngDataUrl(rgba: Uint8Array, width: number, height: number): string {
  const rowBytes = width * 4 + 1;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const rawRowStart = y * rowBytes;
    raw[rawRowStart] = 0; // PNG filter type 0 (None)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rawRowStart + 1);
  }

  // Zlib stream with uncompressed DEFLATE stored blocks (max 65535 bytes each)
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const zlibData = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  let pos = 0;
  zlibData[pos++] = 0x78;
  zlibData[pos++] = 0x01;

  for (let offset = 0; offset < raw.length || offset === 0; offset += MAX_BLOCK) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    const isFinal = offset + len >= raw.length ? 1 : 0;
    const nlen = ~len & 0xffff;
    zlibData[pos++] = isFinal;
    zlibData[pos++] = len & 0xff;
    zlibData[pos++] = (len >>> 8) & 0xff;
    zlibData[pos++] = nlen & 0xff;
    zlibData[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      zlibData.set(raw.subarray(offset, offset + len), pos);
      pos += len;
    }
    if (raw.length === 0) break;
  }

  writeU32BE(zlibData, pos, adler32(raw));

  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, width);
  writeU32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', zlibData);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let p = 0;
  png.set(signature, p);
  p += signature.length;
  png.set(ihdr, p);
  p += ihdr.length;
  png.set(idat, p);
  p += idat.length;
  png.set(iend, p);

  return `data:image/png;base64,${encodeUint8ArrayToBase64(png)}`;
}

function drawBrushPoint(
  rgba: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number
) {
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));
  const rSq = radius * radius;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= rSq) {
        const idx = (y * width + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
}

export function rasterizeSignaturePathsToPngDataUrl(
  pathData: string,
  canvasWidth = 340,
  canvasHeight = 140
): string {
  const w = Math.max(60, Math.min(800, Math.round(canvasWidth || 340)));
  const h = Math.max(40, Math.min(400, Math.round(canvasHeight || 140)));

  const rgba = new Uint8Array(w * h * 4);
  // Fill pure white (#FFFFFF) background
  rgba.fill(255);

  // Parse SVG commands M x y / L x y
  const tokens = pathData.match(/[MLml]|-?\d*\.?\d+/g) || [];
  let cmd = '';
  let prevX: number | null = null;
  let prevY: number | null = null;
  let i = 0;
  const radius = 1.6;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t === 'M' || t === 'm' || t === 'L' || t === 'l') {
      cmd = t;
      i++;
      continue;
    }
    const x = parseFloat(tokens[i]);
    const y = parseFloat(tokens[i + 1]);
    i += 2;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    if (cmd === 'M' || cmd === 'm' || prevX === null || prevY === null) {
      drawBrushPoint(rgba, w, h, x, y, radius, 15, 23, 42);
      prevX = x;
      prevY = y;
      if (cmd === 'M') cmd = 'L';
      if (cmd === 'm') cmd = 'l';
    } else {
      const dx = x - prevX;
      const dy = y - prevY;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 2));
      for (let s = 0; s <= steps; s++) {
        const px = prevX + (dx * s) / steps;
        const py = prevY + (dy * s) / steps;
        drawBrushPoint(rgba, w, h, px, py, radius, 15, 23, 42);
      }
      prevX = x;
      prevY = y;
    }
  }

  return encodeRgbaToPngDataUrl(rgba, w, h);
}
