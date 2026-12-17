import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { BODY, HEAD_ROWS, pixels } from "../src/ui/sprite.ts";

const BASE = 256;
const CELL = 18;
const LEFT = 2;
const TOP = 20;

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

function icon(times) {
  const size = BASE * times;
  const cell = CELL * times;
  const stride = size * 4 + 1;
  const image = Buffer.alloc(size * stride);
  const cells = pixels(BODY.slice(0, HEAD_ROWS));
  for (const { x, y, color } of cells) {
    const strip = Buffer.from(`${color.slice(1)}ff`.repeat(cell), "hex");
    for (let row = 0; row < cell; row += 1) {
      strip.copy(image, (TOP * times + y * cell + row) * stride + 1 + (LEFT * times + x * cell) * 4);
    }
  }

  const header = Buffer.concat([uint32(size), uint32(size), Buffer.from([8, 6, 0, 0, 0])]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(image)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(new URL("../build/", import.meta.url), { recursive: true });
writeFileSync(new URL("../public/icon.png", import.meta.url), icon(1));
writeFileSync(new URL("../build/icon.png", import.meta.url), icon(4));
