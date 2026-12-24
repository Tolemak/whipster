import type { Effects } from "./effects.ts";
import { HEAD_HEIGHT, type Roamer } from "./roamer.ts";
import { drawTroupe } from "./troupe-draw.ts";
import type { Troupe } from "./troupe.ts";
import { BODY, FACE_ROWS, FIERCE_BODY, HEART, HIP_BODY, layers, LEG_HEIGHT, PALETTE, pixels, SHOULDER, type Pixel } from "./sprite.ts";

const SCALE = 4;
const SPRITE_CENTER = 7;
const TOP = -BODY.length - LEG_HEIGHT;
const WALK = layers(BODY, TOP);
const HIP = layers(HIP_BODY, TOP);
const FIERCE = layers(FIERCE_BODY, TOP);
const WINK = pixels(FACE_ROWS.wink, TOP + FACE_ROWS.top);
const LOVE = pixels(HEART, TOP + 2);
const WINK_EVERY_S = 4;
const WINK_LASTS_S = 0.5;
const NECK_Y = TOP + FACE_ROWS.top + FACE_ROWS.open.length;
const HAIR = PALETTE.h ?? "";
const HAIR_SHADE = PALETTE.H ?? "";
const SKIN = PALETTE.s ?? "";
const STOCKING = PALETTE.K ?? "";
const SHOE = PALETTE.w ?? "";
const RIBBON = PALETTE.G ?? "";
const STOCKING_SHADE = PALETTE.G ?? "";
const WHIP_GRIP = PALETTE.B ?? "";
const WHIP_CORD = PALETTE.c ?? "";
const SHOULDER_X = SHOULDER.x - SPRITE_CENTER;
const SHOULDER_Y = TOP + SHOULDER.y;

function drawLegs(context: CanvasRenderingContext2D, roamer: Roamer): void {
  const airborne = roamer.mode !== "ground";
  for (const side of [-1, 1]) {
    const swing = roamer.moving ? Math.sin(roamer.stride) * side * 2 : 0;
    const spread = airborne ? side * 1.5 : swing;
    const lift = roamer.moving ? Math.max(0, Math.cos(roamer.stride) * side) : 0;
    const left = side * 2 - 1;
    const top = -LEG_HEIGHT - lift;
    context.fillStyle = SKIN;
    context.fillRect(left + spread * 0.3, top, 2, 2.1);
    context.fillStyle = RIBBON;
    context.fillRect(left + spread * 0.45, top + 2, 2, 1.1);
    context.fillStyle = STOCKING;
    context.fillRect(left + spread * 0.7, top + 3, 2, LEG_HEIGHT - 3.9);
    context.fillStyle = STOCKING_SHADE;
    context.fillRect(left + spread * 0.7 + (side > 0 ? 1.4 : 0), top + 3, 0.6, LEG_HEIGHT - 3.9);
    context.fillStyle = SHOE;
    context.fillRect(left + spread, -1 - lift, 3, 1);
  }
}

function drawTail(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const wag = Math.sin(time * (roamer.moving ? 11 : 4));
  for (let joint = 0; joint < 9; joint += 1) {
    const x = -4 - joint * 0.75;
    const y = -LEG_HEIGHT - 3 - joint * joint * 0.11 + wag * joint * 0.22;
    context.fillStyle = joint > 6 ? HAIR_SHADE : HAIR;
    context.fillRect(x, y, 1.8, 1.8);
  }
}

function tilt(roamer: Roamer): number {
  if (roamer.strikeTime !== null) {
    return 0.12;
  }
  return roamer.moving ? 0.06 : 0;
}

function breathOf(roamer: Roamer, time: number): number {
  return roamer.moving ? Math.abs(Math.sin(roamer.stride)) * 0.6 : Math.sin(time * 3) * 0.2;
}

function scaleOf(roamer: Roamer): { readonly x: number; readonly y: number } {
  return { x: roamer.facing * SCALE * (1 + roamer.squash * 0.25), y: SCALE * (1 - roamer.squash * 0.25) };
}

function fill(context: CanvasRenderingContext2D, cells: readonly Pixel[], dx: (pixel: Pixel) => number, dy: (pixel: Pixel) => number): void {
  for (const pixel of cells) {
    context.fillStyle = pixel.color;
    context.fillRect(pixel.x + dx(pixel), pixel.y + dy(pixel), 1.25, 1.25);
  }
}

function drawBody(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const striking = roamer.strikeTime !== null;
  const resting = !striking && !roamer.moving && roamer.mode === "ground";
  const body = striking ? FIERCE : resting ? HIP : WALK;
  const flight = roamer.mode === "air" ? -0.6 : 0;
  const flow = roamer.moving ? -0.7 - Math.sin(roamer.stride * 2) * 0.3 : Math.sin(time * 2) * 0.15;
  const flutter = roamer.moving ? Math.sin(roamer.stride) * 0.5 : 0;
  const reach = (y: number) => (y - NECK_Y + 1) / 7;
  const none = () => 0;
  fill(context, body.still, none, none);
  fill(context, body.hair, ({ y }) => flow * reach(y), ({ y }) => flight * reach(y));
  fill(context, body.hem, ({ y }) => flutter * (y === TOP + BODY.length - 1 ? 1 : 0.5), () => flight * 0.5);
  const phase = (time % WINK_EVERY_S) - (WINK_EVERY_S - WINK_LASTS_S);
  if (!striking && phase > 0) {
    fill(context, WINK, none, none);
    fill(context, LOVE, () => -3 - phase * 2, () => -phase * 6);
  }
}

function drawFigure(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const breath = breathOf(roamer, time);
  const scale = scaleOf(roamer);
  context.save();
  context.translate(roamer.x, roamer.y);
  context.scale(scale.x, scale.y);
  drawTail(context, roamer, time);
  drawLegs(context, roamer);
  context.rotate(tilt(roamer));
  context.translate(-SPRITE_CENTER, -breath);
  drawBody(context, roamer, time);
  context.restore();
}

function drawWhip(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const { hand, rope, x, y } = roamer;
  const angle = tilt(roamer);
  const scale = scaleOf(roamer);
  const lifted = SHOULDER_Y - breathOf(roamer, time);
  const shoulderX = SHOULDER_X * Math.cos(angle) - lifted * Math.sin(angle);
  const shoulderY = SHOULDER_X * Math.sin(angle) + lifted * Math.cos(angle);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = SKIN;
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(x + shoulderX * scale.x, y + shoulderY * scale.y);
  context.lineTo(hand.x, hand.y);
  context.stroke();
  context.fillStyle = SKIN;
  context.fillRect(hand.x - 3, hand.y - 3, 6, 6);
  rope.slice(1).forEach((point, index) => {
    const from = rope[index] ?? point;
    context.strokeStyle = index < 2 ? WHIP_GRIP : WHIP_CORD;
    context.lineWidth = Math.max(1.5, 6 - index * 0.45);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(point.x, point.y);
    context.stroke();
  });
}

function drawEffects(context: CanvasRenderingContext2D, effects: Effects, width: number): void {
  for (const { x, y, life, size, color, text } of effects.particles) {
    context.globalAlpha = Math.min(1, life * 1.5);
    context.fillStyle = color;
    if (text === "") {
      context.fillRect(x - size / 2, y - size / 2, size, size);
    } else {
      const margin = text.length * size * 0.3 + 8;
      const center = Math.max(margin, Math.min(x, width - margin));
      context.font = `900 ${size}px ui-monospace, Consolas, monospace`;
      context.textAlign = "center";
      context.lineJoin = "round";
      context.lineWidth = 7;
      context.strokeStyle = "#2a1a2c";
      context.strokeText(text, center, y);
      context.fillText(text, center, y);
    }
  }
  context.globalAlpha = 1;
}

export interface Herd {
  readonly troupe: Troupe;
  readonly floor: number;
  readonly scale: number;
}

export function draw(
  context: CanvasRenderingContext2D,
  roamer: Roamer,
  effects: Effects,
  time: number,
  width: number,
  herd?: Herd,
): void {
  if (roamer.mode === "ground") {
    context.fillStyle = "rgb(0 0 0 / 30%)";
    context.beginPath();
    context.ellipse(roamer.x, roamer.y, 26, 4, 0, 0, Math.PI * 2);
    context.fill();
  }
  drawFigure(context, roamer, time);
  if (herd !== undefined) {
    drawTroupe(context, herd.troupe, herd.floor, width, herd.scale);
  }
  drawWhip(context, roamer, time);
  drawEffects(context, effects, width);
}

const BUBBLE_HEIGHT = 28;

export function drawBubble(context: CanvasRenderingContext2D, roamer: Roamer, text: string, width: number): void {
  context.font = "700 14px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const half = context.measureText(text).width / 2 + 12;
  const center = Math.max(half + 4, Math.min(roamer.x, width - half - 4));
  const middle = roamer.y - HEAD_HEIGHT - BUBBLE_HEIGHT;
  context.fillStyle = "#fffafd";
  context.strokeStyle = "#2a1a2c";
  context.lineWidth = 2;
  context.beginPath();
  context.roundRect(center - half, middle - BUBBLE_HEIGHT / 2, half * 2, BUBBLE_HEIGHT, 10);
  context.fill();
  context.stroke();
  context.fillStyle = "#2a1a2c";
  context.fillText(text, center, middle);
  context.textBaseline = "alphabetic";
}
