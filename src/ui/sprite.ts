export const PALETTE: Readonly<Record<string, string>> = {
  h: "#f5a3c7",
  H: "#d8739f",
  e: "#ffe0ec",
  s: "#ffe3cf",
  S: "#f2c4a6",
  k: "#3a2a44",
  w: "#ffffff",
  c: "#ff9fb2",
  m: "#b5475f",
  r: "#d81b47",
  v: "#7a4fd1",
  t: "#e8336b",
  T: "#a51f4b",
  d: "#39415f",
  D: "#2a3048",
  n: "#2b2236",
};

const FACE_TOP = 7;

const HAIR: readonly string[] = [
  "..h........h..",
  ".heh......heh.",
  ".heehhhhhheeh.",
  ".hhhhhhhhhhhh.",
  "hhhhhhhhhhhhhh",
  "hhheeehhhhhhhh",
  "hhshhsshhsshhh",
];

const OPEN_FACE: readonly string[] = [
  "hhsssssssssshh",
  "hhkkksssskkkhh",
  "hhsvwssssvwshh",
  "hhccsssssscchh",
  "hHssssrrssssHh",
];

const WINK_FACE: readonly string[] = [
  "hhssssssssskhh",
  "hhssssssskkkhh",
  "hhskkssssvwshh",
  "hhccssssmscchh",
  "hHssssrrssssHh",
];

const FIERCE_FACE: readonly string[] = [
  "hhksssssssskhh",
  "hhskksssskkshh",
  "hhsvwssssvwshh",
  "hhccssssmscchh",
  "hHssssrrssssHh",
];

const OUTFIT: readonly string[] = [
  "hhh...ss...hhh",
  "hhssttttttsshh",
  "hhsttttttttshh",
  "hhsTTTTTTTTshh",
  "hhs.ssssss..hh",
  "hhs..ssss...hh",
  ".hs..ssss...h.",
  "..sDDDDDDDD...",
  "..dDdDdDdDdD..",
  ".dDdDdDdDdDdD.",
];

const HAND_ON_HIP: readonly string[] = ["hS..ssssss..hh", "hhSSSssss...hh", ".h...ssss...h.", "...DDDDDDDD..."];
const OUTFIT_HIP: readonly string[] = [...OUTFIT.slice(0, 4), ...HAND_ON_HIP, ...OUTFIT.slice(8)];
const NECK = HAIR.length + OPEN_FACE.length;
const HEM = NECK + OUTFIT.length - 2;

export const BODY: readonly string[] = [...HAIR, ...OPEN_FACE, ...OUTFIT];
export const HIP_BODY: readonly string[] = [...HAIR, ...OPEN_FACE, ...OUTFIT_HIP];
export const FIERCE_BODY: readonly string[] = [...HAIR, ...FIERCE_FACE, ...OUTFIT];
export const FACE_ROWS = { top: FACE_TOP, open: OPEN_FACE, wink: WINK_FACE, fierce: FIERCE_FACE } as const;
export const HEART: readonly string[] = ["r.r", "rrr", ".r."];
const STOCKING: readonly string[] = ["ss", "ss", "HH", "nn", "nn", "nn", "nn", "nn", "TTT"];
export const LEFT_LEG: readonly string[] = STOCKING.map((row) => `....${row}`);
export const RIGHT_LEG: readonly string[] = STOCKING.map((row) => `........${row}`);
export const LEG_HEIGHT = STOCKING.length;
export const SHOULDER = { x: 11.5, y: NECK + 1.5 } as const;

export interface Pixel {
  readonly x: number;
  readonly y: number;
  readonly color: string;
}

export function pixels(rows: readonly string[], top = 0): readonly Pixel[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((cell, x) => {
      const color = PALETTE[cell];
      return color === undefined ? [] : [{ x, y: y + top, color }];
    }),
  );
}

export interface Layers {
  readonly still: readonly Pixel[];
  readonly hair: readonly Pixel[];
  readonly hem: readonly Pixel[];
}

export function layers(rows: readonly string[], top = 0): Layers {
  const all = pixels(rows, top);
  const isHair = ({ y, color }: Pixel) => y - top >= NECK && (color === PALETTE.h || color === PALETTE.H);
  const isHem = ({ y }: Pixel) => y - top >= HEM;
  return {
    still: all.filter((pixel) => !isHair(pixel) && !isHem(pixel)),
    hair: all.filter(isHair),
    hem: all.filter(isHem),
  };
}
