import { crc32 } from "node:zlib";

const SIGNATURE_LENGTH = 8;

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function uint16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value);
  return bytes;
}

export function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
}

function chunksOf(png) {
  const chunks = [];
  let offset = SIGNATURE_LENGTH;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    chunks.push({ type, data: png.subarray(offset + 8, offset + 8 + length) });
    offset += length + 12;
  }
  return chunks;
}

export function animate(frames, delayMs) {
  const [first] = frames;
  const header = chunksOf(first).find(({ type }) => type === "IHDR").data;
  let sequence = 0;
  const next = () => {
    sequence += 1;
    return uint32(sequence - 1);
  };
  const body = frames.flatMap((frame, index) => {
    const control = Buffer.concat([
      next(),
      header.subarray(0, 8),
      uint32(0),
      uint32(0),
      uint16(delayMs),
      uint16(1000),
      Buffer.from([0, 0]),
    ]);
    const data = chunksOf(frame)
      .filter(({ type }) => type === "IDAT")
      .map((part) => (index === 0 ? chunk("IDAT", part.data) : chunk("fdAT", Buffer.concat([next(), part.data]))));
    return [chunk("fcTL", control), ...data];
  });
  return Buffer.concat([
    first.subarray(0, SIGNATURE_LENGTH),
    chunk("IHDR", header),
    chunk("acTL", Buffer.concat([uint32(frames.length), uint32(0)])),
    ...body,
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
