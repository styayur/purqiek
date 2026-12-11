import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "src", "assets");
mkdirSync(outDir, { recursive: true });

const ACCENT = [49, 92, 71];
const PAPER = [247, 246, 241];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width * 4; x += 1) raw[y * (width * 4 + 1) + 1 + x] = rgba[y * width * 4 + x];
  }
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function drawIcon(size) {
  const scale = 4;
  const s = size * scale;
  const pixels = new Uint8Array(s * s * 4);
  const radius = Math.round(s * 0.22);
  const inset = Math.round(s * 0.06);
  const left = inset;
  const top = inset;
  const right = s - inset;
  const bottom = s - inset;
  const bandBottom = top + Math.round((bottom - top) * 0.26);
  const cell = (bottom - bandBottom) / 3;
  const gridLeft = left + (right - left) * 0.18;
  const gridRight = right - (right - left) * 0.18;

  const insideRounded = (x, y) => {
    if (x < left || x >= right || y < top || y >= bottom) return false;
    const cx = x < left + radius ? left + radius : x > right - radius ? right - radius : x;
    const cy = y < top + radius ? top + radius : y > bottom - radius ? bottom - radius : y;
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2 || (x >= left + radius && x <= right - radius) || (y >= top + radius && y <= bottom - radius);
  };

  for (let y = 0; y < s; y += 1) {
    for (let x = 0; x < s; x += 1) {
      if (!insideRounded(x, y)) continue;
      let color = ACCENT;
      if (y <= bandBottom) color = PAPER;
      const inGridRow = y > bandBottom + cell * 0.35 && y < bandBottom + cell * 0.55;
      const inGridRow2 = y > bandBottom + cell * 1.35 && y < bandBottom + cell * 1.55;
      const inGridRow3 = y > bandBottom + cell * 2.35 && y < bandBottom + cell * 2.55;
      if ((inGridRow || inGridRow2 || inGridRow3) && x >= gridLeft && x <= gridRight) color = PAPER;
      const dotX = Math.round(gridLeft + (gridRight - gridLeft) * 0.12);
      if (y > bandBottom + cell * 0.9 && y < bandBottom + cell * 1.1 && Math.abs(x - dotX) < cell * 0.09) color = PAPER;
      const index = (y * s + x) * 4;
      pixels[index] = color[0];
      pixels[index + 1] = color[1];
      pixels[index + 2] = color[2];
      pixels[index + 3] = 255;
    }
  }

  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const index = ((y * scale + sy) * s + (x * scale + sx)) * 4;
          r += pixels[index];
          g += pixels[index + 1];
          b += pixels[index + 2];
          a += pixels[index + 3];
        }
      }
      const count = scale * scale;
      const out = (y * size + x) * 4;
      rgba[out] = Math.round(r / count);
      rgba[out + 1] = Math.round(g / count);
      rgba[out + 2] = Math.round(b / count);
      rgba[out + 3] = Math.round(a / count);
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const target = resolve(outDir, `icon-${size}.png`);
  writeFileSync(target, drawIcon(size));
  console.log(`wrote ${target}`);
}
