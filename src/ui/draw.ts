import type { Effects } from "./effects.ts";
import type { Roamer } from "./roamer.ts";
import { BODY, FIERCE_BODY, PALETTE, pixels } from "./sprite.ts";

const SCALE = 4;
const SPRITE_CENTER = 7;
const LEG_HEIGHT = 3;
const TOP = -BODY.length - LEG_HEIGHT;
const UWU = pixels(BODY, TOP);
const FIERCE = pixels(FIERCE_BODY, TOP);
const HAIR = PALETTE.h ?? "";
const HAIR_SHADE = PALETTE.H ?? "";
const SKIN = PALETTE.s ?? "";
const TROUSERS = PALETTE.j ?? "";

function drawLegs(context: CanvasRenderingContext2D, roamer: Roamer): void {
  const airborne = roamer.mode !== "ground";
  for (const side of [-1, 1]) {
    const swing = roamer.moving ? Math.sin(roamer.stride) * side * 2 : 0;
    const spread = airborne ? side * 1.5 : swing;
    const lift = roamer.moving ? Math.max(0, Math.cos(roamer.stride) * side) : 0;
    const left = side * 2.5 - 1.5;
    context.fillStyle = TROUSERS;
    context.fillRect(left + spread * 0.5, -LEG_HEIGHT - lift, 3, 2.1);
    context.fillStyle = HAIR_SHADE;
    context.fillRect(left + spread, -1 - lift, 4, 1);
  }
}

function drawTail(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const wag = Math.sin(time * (roamer.moving ? 11 : 4));
  for (let joint = 0; joint < 9; joint += 1) {
    const x = -5 - joint * 0.75;
    const y = -5 - joint * joint * 0.11 + wag * joint * 0.22;
    context.fillStyle = joint > 6 ? HAIR_SHADE : HAIR;
    context.fillRect(x, y, 1.8, 1.8);
  }
}

function drawFigure(context: CanvasRenderingContext2D, roamer: Roamer, time: number): void {
  const breath = roamer.moving ? Math.abs(Math.sin(roamer.stride)) * 0.6 : Math.sin(time * 3) * 0.2;
  const lean = roamer.moving ? 0.06 : 0;
  const striking = roamer.strikeTime !== null;
  context.save();
  context.translate(roamer.x, roamer.y);
  context.scale(roamer.facing * SCALE * (1 + roamer.squash * 0.25), SCALE * (1 - roamer.squash * 0.25));
  drawTail(context, roamer, time);
  drawLegs(context, roamer);
  context.rotate(striking ? 0.12 : lean);
  context.translate(-SPRITE_CENTER, -breath);
  for (const { x, y, color } of striking ? FIERCE : UWU) {
    context.fillStyle = color;
    context.fillRect(x, y, 1.25, 1.25);
  }
  context.restore();
}

function drawWhip(context: CanvasRenderingContext2D, roamer: Roamer): void {
  const { hand, rope, x, y, facing } = roamer;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = PALETTE.d ?? "";
  context.lineWidth = 8;
  context.beginPath();
  context.moveTo(x + facing * 16, y - 26);
  context.lineTo(hand.x, hand.y);
  context.stroke();
  context.fillStyle = SKIN;
  context.fillRect(hand.x - 4, hand.y - 4, 8, 8);
  rope.slice(1).forEach((point, index) => {
    const from = rope[index] ?? point;
    context.strokeStyle = index < 2 ? "#5b311a" : "#c98548";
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

export function draw(
  context: CanvasRenderingContext2D,
  roamer: Roamer,
  effects: Effects,
  time: number,
  width: number,
): void {
  if (roamer.mode === "ground") {
    context.fillStyle = "rgb(0 0 0 / 30%)";
    context.beginPath();
    context.ellipse(roamer.x, roamer.y, 26, 4, 0, 0, Math.PI * 2);
    context.fill();
  }
  drawFigure(context, roamer, time);
  drawWhip(context, roamer);
  drawEffects(context, effects, width);
}
