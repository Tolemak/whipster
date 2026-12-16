export const PALETTE: Readonly<Record<string, string>> = {
  h: "#f5a3c7",
  H: "#d8739f",
  e: "#ffe0ec",
  s: "#ffe3cf",
  k: "#3a2a44",
  w: "#ffffff",
  c: "#ff9fb2",
  m: "#b5475f",
  d: "#39415f",
  D: "#2a3048",
  y: "#ffd447",
  j: "#6b78a8",
};

export const HEAD_ROWS = 12;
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

const UWU_FACE: readonly string[] = [
  "hhsssssssssshh",
  "hhksksssskskhh",
  "hhsksssssskshh",
  "hhccsmssmscchh",
  "hHssssmmssssHh",
];

const FIERCE_FACE: readonly string[] = [
  "hhksssssssskhh",
  "hhskksssskkshh",
  "hhswksssskwshh",
  "hhccssmmsscchh",
  "hHssssmmssssHh",
];

const HOODIE: readonly string[] = [
  ".H.dddyyddd.H.",
  "..dddddddddd..",
  ".sddddyydddd..",
  ".sddddDDdddd..",
  "..dddddddddd..",
];

export const BODY: readonly string[] = [...HAIR, ...UWU_FACE, ...HOODIE];
export const FIERCE_BODY: readonly string[] = [...HAIR, ...FIERCE_FACE, ...HOODIE];
export const FACE_ROWS = { top: FACE_TOP, uwu: UWU_FACE, fierce: FIERCE_FACE } as const;
export const LEFT_LEG: readonly string[] = ["...jjj", "...jjj", "...HHHH"];
export const RIGHT_LEG: readonly string[] = ["........jjj", "........jjj", "........HHHH"];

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
