import { PALETTE, pixels } from "./sprite.ts";
import { NAME_PIXELS, type Figure, type Troupe } from "./troupe.ts";

const CELL = 4;
const WIDE = 8;
const BODY = pixels([
  ".T....T.",
  ".TTTTTT.",
  "TTTTTTTT",
  "TssssssT",
  "TskssksT",
  "TssssssT",
  ".TTTTTT.",
  "sTTTTTTs",
]);
const LEGS = 2;
const HEIGHT = (8 + LEGS) * CELL;
const TINTED = PALETTE.T;
const LEG = PALETTE.K ?? "";
const OUTLINE = "#2a1a2c";

function label(context: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
  context.strokeText(text, x, y);
  context.fillStyle = color;
  context.fillText(text, x, y);
}

function drawOne(context: CanvasRenderingContext2D, figure: Figure, floor: number): void {
  const left = figure.x - (WIDE * CELL) / 2;
  const top = floor - HEIGHT - figure.lift;
  context.fillStyle = "rgb(0 0 0 / 30%)";
  context.fillRect(figure.x - 14, floor - 2, 28, 3);
  for (const { x, y, color } of BODY) {
    context.fillStyle = color === TINTED ? figure.tint : color;
    context.fillRect(left + x * CELL, top + y * CELL, CELL, CELL);
  }
  context.fillStyle = LEG;
  const swing = Math.sin(figure.stride) * CELL;
  context.fillRect(figure.x - CELL * 2 + swing / 2, top + 8 * CELL, CELL, LEGS * CELL);
  context.fillRect(figure.x + CELL - swing / 2, top + 8 * CELL, CELL, LEGS * CELL);
}

export function drawTroupe(context: CanvasRenderingContext2D, troupe: Troupe, floor: number, width: number, scale: number): void {
  const size = NAME_PIXELS / scale;
  const baseline = floor - HEIGHT - 3 / scale;
  context.save();
  context.font = `700 ${size}px ui-monospace, Consolas, monospace`;
  context.textAlign = "center";
  context.lineJoin = "round";
  context.lineWidth = 3 / scale;
  context.strokeStyle = OUTLINE;
  for (const group of [troupe.walkers, troupe.standing]) {
    for (const figure of group) {
      if (!Number.isNaN(figure.x)) {
        drawOne(context, figure, floor);
        label(context, figure.name, figure.x, baseline - figure.lift - figure.tier * size, "#ffffff");
      }
    }
  }
  for (const figure of troupe.standing) {
    label(context, "?", figure.x + WIDE * CELL * 0.75, floor - HEIGHT / 2, "#ffd447");
  }
  if (troupe.hidden > 0) {
    label(context, `+${troupe.hidden}`, width - 22, baseline, "#ffffff");
  }
  context.restore();
}
