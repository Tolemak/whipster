import { useEffect, useRef } from "react";
import type { AppState } from "../core/types.ts";
import type { Messages } from "../i18n.ts";
import { playCrack } from "./crack-sound.ts";
import { draw, drawBubble } from "./draw.ts";
import { Effects } from "./effects.ts";
import { HEAD_HEIGHT, Roamer, type Ground, type Point } from "./roamer.ts";
import "./Overseer.css";

const IN_PANEL = { scale: 0.5, foot: 14 } as const;
const ON_DESKTOP = { scale: 1, foot: 3 } as const;
const CLICK_SLOP_PX = 5;
const GRAB_HALF_WIDTH = 30;

export interface Hit {
  readonly session: string;
  readonly real: boolean;
}

export interface Desktop {
  readonly catchMouse: (caught: boolean) => void;
  readonly poke: () => void;
}

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly onHit: (hit: Hit) => void;
  readonly desktop?: Desktop;
}

interface Stage extends Ground {
  readonly left: number;
  readonly top: number;
}

function measure(canvas: HTMLCanvasElement, { scale, foot }: typeof IN_PANEL | typeof ON_DESKTOP): Stage {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return { left, top, width: width / scale, floor: height / scale - foot };
}

function fitCanvas(canvas: HTMLCanvasElement, wide: number, high: number): void {
  const [width, height] = [Math.round(wide * devicePixelRatio), Math.round(high * devicePixelRatio)];
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function isOver(roamer: Roamer, { x, y }: Point): boolean {
  return Math.abs(x - roamer.x) <= GRAB_HALF_WIDTH && y <= roamer.y && y >= roamer.y - HEAD_HEIGHT;
}

export function Overseer({ state, text, onHit, desktop }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ state, text, onHit });
  const roamerRef = useRef<Roamer | null>(null);
  const seenCracks = useRef(state.cracks);

  useEffect(() => {
    latest.current = { state, text, onHit };
  }, [state, text, onHit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const place = desktop === undefined ? IN_PANEL : ON_DESKTOP;
    const { scale, foot } = place;
    const roamer = new Roamer();
    const effects = new Effects();
    const context = canvas.getContext("2d");
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let last = performance.now();
    let frame = 0;
    let caught = false;
    let pointer: Point = { x: -1, y: -1 };
    let grabbedAt = pointer;
    roamerRef.current = roamer;

    const watchMouse = () => {
      const wanted = roamer.mode === "held" || isOver(roamer, pointer);
      if (desktop !== undefined && wanted !== caught) {
        caught = wanted;
        desktop.catchMouse(wanted);
      }
    };

    const move = (dt: number, stage: Stage) => {
      const { state: current, text: words, onHit: report } = latest.current;
      if (current.settings.walking && !calm.matches) {
        roamer.wander(current.sessions.filter((session) => session.state === "working" && session.inactive !== true).map(({ id }) => id));
      }
      for (const event of roamer.step(dt, stage)) {
        if (event.type === "land") {
          effects.dust(event.x, event.y);
          continue;
        }
        const shout = words.shouts[Math.floor(Math.random() * words.shouts.length)] ?? "";
        effects.sparks(event.x, event.y, event.real);
        effects.shout(event.x, event.y - 30, shout, event.real);
        if (event.session !== null) {
          report({ session: event.session, real: event.real });
        }
      }
      effects.step(dt);
    };

    const paint = (now: number, { width, floor }: Stage) => {
      if (context === null) {
        return;
      }
      const { state: current, text: words } = latest.current;
      const height = floor + foot;
      fitCanvas(canvas, width * scale, height * scale);
      context.setTransform(devicePixelRatio * scale, 0, 0, devicePixelRatio * scale, 0, 0);
      context.clearRect(0, 0, width, height);
      draw(context, roamer, effects, now / 1000, width);
      if (desktop !== undefined && current.approvals.length > 0) {
        drawBubble(context, roamer, `${words.approvals}: ${current.approvals.length}`, width);
      }
    };

    const tick = (now: number) => {
      const stage = measure(canvas, place);
      move(Math.max(0, now - last) / 1000, stage);
      last = now;
      paint(now, stage);
      watchMouse();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const pointOf = (event: PointerEvent): Point => {
      const { left, top } = measure(canvas, place);
      return { x: (event.clientX - left) / scale, y: (event.clientY - top) / scale };
    };
    const onDown = (event: PointerEvent) => {
      const point = pointOf(event);
      if (event.button === 0 && isOver(roamer, point)) {
        event.preventDefault();
        grabbedAt = point;
        roamer.grab();
      }
    };
    const onMove = (event: PointerEvent) => {
      pointer = pointOf(event);
      if (roamer.mode === "held") {
        roamer.drag(pointer.x, pointer.y + HEAD_HEIGHT / 2, measure(canvas, place).floor);
      }
    };
    const onUp = (event: PointerEvent) => {
      if (roamer.mode === "held") {
        const { x, y } = pointOf(event);
        roamer.release();
        if (event.type === "pointerup" && Math.hypot(x - grabbedAt.x, y - grabbedAt.y) < CLICK_SLOP_PX) {
          desktop?.poke();
        }
      }
    };
    addEventListener("pointerdown", onDown);
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointerdown", onDown);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
    };
  }, [desktop]);

  useEffect(() => {
    const struck = state.cracks > seenCracks.current;
    seenCracks.current = state.cracks;
    if (struck && state.settings.sound) {
      playCrack();
    }
    if (struck && state.whipped !== null) {
      roamerRef.current?.send({ ratio: 0.4, strike: true, real: true, session: state.whipped });
    }
  }, [state.cracks, state.whipped, state.settings.sound]);

  return <canvas ref={canvasRef} className={desktop === undefined ? "overseer" : "overseer desktop"} aria-hidden="true" />;
}
