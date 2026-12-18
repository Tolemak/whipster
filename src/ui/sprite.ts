export const PALETTE: Readonly<Record<string, string>> = {
  h: "#ffb8d9",
  H: "#f08cbb",
  e: "#fff0f7",
  s: "#ffeadf",
  S: "#f7cfbb",
  k: "#4a3352",
  w: "#ffffff",
  c: "#ffadc8",
  m: "#c75b80",
  r: "#ff6f9f",
  v: "#9c7ce6",
  t: "#cdbdff",
  T: "#a993f0",
  b: "#ff86b4",
  B: "#e2588f",
  d: "#fff7fb",
  D: "#f9cfe3",
  n: "#fffafd",
  K: "#1d1a24",
  G: "#3b3547",
};

const FACE_TOP = 7;

const HAIR: readonly string[] = [
  "..h........h..",
  ".hch......hch.",
  ".hcchhhhhbBbh.",
  ".hhhhhhhhbhbh.",
  "hhhhhhhhhhhhhh",
  "hhheeehhhhhhhh",
  "hhshhsshhsshhh",
];

const OPEN_FACE: readonly string[] = [
  "hhsssssssssshh",
  "hhskksssskkshh",
  "hhsvwssssvwshh",
  "hhcvvssssvvchh",
  "hHscssmmsscsHh",
];

const WINK_FACE: readonly string[] = [
  "hhsssssssssshh",
  "hhskkssssssshh",
  "hhsvwsssskkshh",
  "hhcvvsssksskhh",
  "hHscssmmsscsHh",
];

const FIERCE_FACE: readonly string[] = [
  "hhksssssssskhh",
  "hhskksssskkshh",
  "hhsvwssssvwshh",
  "hhcvvssssvvchh",
  "hHscsmmmmscsHh",
];

const OUTFIT: readonly string[] = [
  "hhh...ss...hhh",
  "hhssKssssKsshh",
  "hhsKKKKKKKKshh",
  "hhsKGKKKKGKshh",
  "hhs.KKKKKK..hh",
  "hhs.sssSss..hh",
  ".hsKKKKKKKKsh.",
  "..KGKKKKKKGK..",
  "..KGKKKKKKGK..",
  "...KKK..KKK...",
];

const HAND_ON_HIP: readonly string[] = ["hS..KKKKKK..hh", "hhSSSssSss..hh", ".h.KKKKKKKKKh.", "..KGKKKKKKGK.."];
const OUTFIT_HIP: readonly string[] = [...OUTFIT.slice(0, 4), ...HAND_ON_HIP, ...OUTFIT.slice(8)];
const NECK = HAIR.length + OPEN_FACE.length;
const HEM = NECK + OUTFIT.length - 2;

export const BODY: readonly string[] = [...HAIR, ...OPEN_FACE, ...OUTFIT];
export const HIP_BODY: readonly string[] = [...HAIR, ...OPEN_FACE, ...OUTFIT_HIP];
export const FIERCE_BODY: readonly string[] = [...HAIR, ...FIERCE_FACE, ...OUTFIT];
export const FACE_ROWS = { top: FACE_TOP, open: OPEN_FACE, wink: WINK_FACE, fierce: FIERCE_FACE } as const;
export const HEART: readonly string[] = ["r.r", "rrr", ".r."];
export const LEG_HEIGHT = 9;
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
