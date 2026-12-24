import { useEffect, useRef } from "react";
import type { AppState } from "../core/types.ts";
import type { Messages } from "../i18n.ts";
import { playCrack } from "./crack-sound.ts";
import { draw, drawBubble } from "./draw.ts";
import { Effects } from "./effects.ts";
import { HEAD_HEIGHT, Roamer, type Platform } from "./roamer.ts";
import "./Overseer.css";

const FLOOR_OFFSET = 31;
const DESKTOP_FLOOR_OFFSET = 3;
const CLICK_SLOP_PX = 5;
const GRAB_HALF_WIDTH = 30;
const CONTROLS = "button, input, select, textarea, label, a, tolemak-bar, .approval, .provider";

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

function measure(floorOffset: number): readonly Platform[] {
  const floor = { id: "floor", left: 0, right: innerWidth, top: innerHeight - floorOffset, session: null };
  const shelves = [...document.querySelectorAll<HTMLElement>("[data-platform]")].map((element) => {
    const { left, right, top } = element.getBoundingClientRect();
    return { id: element.dataset.platform ?? "", left, right, top, session: element.dataset.session ?? null };
  });
  return [...shelves.filter(({ top }) => top > HEAD_HEIGHT && top < floor.top - 10), floor];
}

function fitCanvas(canvas: HTMLCanvasElement): void {
  const width = Math.round(innerWidth * devicePixelRatio);
  const height = Math.round(innerHeight * devicePixelRatio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function isOver(roamer: Roamer, x: number, y: number): boolean {
  return Math.abs(x - roamer.x) <= GRAB_HALF_WIDTH && y <= roamer.y && y >= roamer.y - HEAD_HEIGHT;
}

export function Overseer({ state, text, onHit, desktop }: Props) {
  const floorOffset = desktop === undefined ? FLOOR_OFFSET : DESKTOP_FLOOR_OFFSET;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ state, text, onHit });
  const roamerRef = useRef<Roamer | null>(null);
  const seenCracks = useRef(state.cracks);

  useEffect(() => {
    latest.current = { state, text, onHit };
  }, [state, text, onHit]);

  useEffect(() => {
    const roamer = new Roamer();
    const effects = new Effects();
    const context = canvasRef.current?.getContext("2d") ?? null;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let last = performance.now();
    let frame = 0;
    let caught = false;
    let pointer = { x: -1, y: -1 };
    let grabbedAt = pointer;
    roamerRef.current = roamer;

    const watchMouse = () => {
      const wanted = roamer.mode === "held" || isOver(roamer, pointer.x, pointer.y);
      if (desktop !== undefined && wanted !== caught) {
        caught = wanted;
        desktop.catchMouse(wanted);
      }
    };

    const tick = (now: number) => {
      const { state: current, text: words, onHit: report } = latest.current;
      const dt = Math.max(0, now - last) / 1000;
      last = now;
      const platforms = measure(floorOffset);
      if (current.settings.walking && !calm.matches) {
        const busy = current.sessions.filter((session) => session.state === "working" && session.inactive !== true).map((session) => session.id);
        roamer.wander(platforms, new Set(busy));
      }
      for (const event of roamer.step(dt, platforms, innerWidth)) {
        if (event.type === "land") {
          effects.dust(event.x, event.y);
        } else {
          const shout = words.shouts[Math.floor(Math.random() * words.shouts.length)] ?? "";
          effects.sparks(event.x, event.y, event.real);
          effects.shout(event.x, event.y - 30, shout, event.real);
          const session = platforms.find(({ id }) => id === event.platform)?.session;
          if (typeof session === "string") {
            report({ session, real: event.real });
          }
        }
      }
      effects.step(dt);
      if (context !== null && canvasRef.current !== null) {
        fitCanvas(canvasRef.current);
        context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
        context.clearRect(0, 0, innerWidth, innerHeight);
        draw(context, roamer, effects, now / 1000, innerWidth);
        if (desktop !== undefined && current.approvals.length > 0) {
          drawBubble(context, roamer, `${words.approvals}: ${current.approvals.length}`, innerWidth);
        }
      }
      watchMouse();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onDown = (event: PointerEvent) => {
      const overControl = event.target instanceof Element && event.target.closest(CONTROLS) !== null;
      if (event.button === 0 && isOver(roamer, event.clientX, event.clientY) && !overControl) {
        event.preventDefault();
        grabbedAt = { x: event.clientX, y: event.clientY };
        roamer.grab();
      }
    };
    const onMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (roamer.mode === "held") {
        roamer.drag(event.clientX, Math.max(HEAD_HEIGHT, event.clientY + HEAD_HEIGHT / 2));
      }
    };
    const onUp = (event: PointerEvent) => {
      if (roamer.mode === "held") {
        roamer.release();
        const moved = Math.hypot(event.clientX - grabbedAt.x, event.clientY - grabbedAt.y);
        if (event.type === "pointerup" && moved < CLICK_SLOP_PX) {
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
  }, [desktop, floorOffset]);

  useEffect(() => {
    const struck = state.cracks > seenCracks.current;
    seenCracks.current = state.cracks;
    if (struck && state.settings.sound) {
      playCrack();
    }
    if (struck && state.whipped !== null) {
      const visible = measure(floorOffset).some(({ id }) => id === state.whipped);
      const elsewhere = desktop === undefined ? "tabs" : "floor";
      roamerRef.current?.send({ platform: visible ? state.whipped : elsewhere, ratio: 0.4, strike: true, real: true });
    }
  }, [state.cracks, state.whipped, state.settings.sound, desktop, floorOffset]);

  return <canvas ref={canvasRef} className={desktop === undefined ? "overseer" : "overseer desktop"} aria-hidden="true" />;
}
