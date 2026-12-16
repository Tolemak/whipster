import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { BODY, HEAD_ROWS, pixels } from "../src/ui/sprite.ts";

const SIZE = 256;
const SCALE = 18;
const LEFT = 2;
const TOP = 20;
const STRIDE = SIZE * 4 + 1;

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

const image = Buffer.alloc(SIZE * STRIDE);
const cells = pixels(BODY.slice(0, HEAD_ROWS));
for (const { x, y, color } of cells) {
  const strip = Buffer.from(`${color.slice(1)}ff`.repeat(SCALE), "hex");
  for (let row = 0; row < SCALE; row += 1) {
    strip.copy(image, (TOP + y * SCALE + row) * STRIDE + 1 + (LEFT + x * SCALE) * 4);
  }
}

const header = Buffer.concat([uint32(SIZE), uint32(SIZE), Buffer.from([8, 6, 0, 0, 0])]);
writeFileSync(
  new URL("../public/icon.png", import.meta.url),
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(image)),
    chunk("IEND", Buffer.alloc(0)),
  ]),
);
