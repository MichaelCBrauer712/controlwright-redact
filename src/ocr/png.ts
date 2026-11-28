import { deflateSync } from 'node:zlib';
import type { RawImage } from '../pdf/images.js';

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  const t = new TextEncoder().encode(type);
  out.set(t, 4);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32([t, body]));
  return out;
}

/** Eight bit gray or RGB pixels for a picture, so the encoder only has two shapes to write. */
function toPixels(img: RawImage): { channels: 1 | 3; data: Uint8Array } {
  const { width: w, height: h, data } = img;
  if (img.kind === 1) {
    const out = new Uint8Array(w * h);
    const stride = Math.ceil(w / 8);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = data[y * stride + (x >> 3)] & (0x80 >> (x & 7)) ? 255 : 0;
    return { channels: 1, data: out };
  }
  if (img.kind === 2) return { channels: 3, data: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, w * h * 3) };
  // RGBA: lay the picture over white, as a printed page would look.
  const out = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < w * h; i++, j += 3) {
    const a = data[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) out[j + c] = Math.round(data[i * 4 + c] * a + 255 * (1 - a));
  }
  return { channels: 3, data: out };
}

/** Write a picture as a PNG file, which any image reader accepts. */
export function toPng(img: RawImage): Uint8Array {
  const { channels, data } = toPixels(img);
  const { width: w, height: h } = img;
  const rows = new Uint8Array((w * channels + 1) * h);
  for (let y = 0; y < h; y++) {
    rows[y * (w * channels + 1)] = 0; // no filter
    rows.set(data.subarray(y * w * channels, (y + 1) * w * channels), y * (w * channels + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = channels === 1 ? 0 : 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 3 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
