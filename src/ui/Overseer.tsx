import { useEffect, useRef } from "react";
import type { AppState } from "../core/types.ts";
import type { Messages } from "../i18n.ts";
import { playCrack } from "./crack-sound.ts";
import { draw } from "./draw.ts";
import { Effects } from "./effects.ts";
import { HEAD_HEIGHT, Roamer, type Platform } from "./roamer.ts";
import "./Overseer.css";

const FLOOR_OFFSET = 31;
const GRAB_HALF_WIDTH = 30;
const CONTROLS = "button, input, select, textarea, label, a, tolemak-bar, .approval, .provider";

export interface Hit {
  readonly session: string;
  readonly real: boolean;
}

interface Props {
  readonly state: AppState;
  readonly text: Messages;
  readonly onHit: (hit: Hit) => void;
}

function measure(): readonly Platform[] {
  const floor = { id: "floor", left: 0, right: innerWidth, top: innerHeight - FLOOR_OFFSET, session: null };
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

export function Overseer({ state, text, onHit }: Props) {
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
    roamerRef.current = roamer;

    const tick = (now: number) => {
      const { state: current, text: words, onHit: report } = latest.current;
      const dt = Math.max(0, now - last) / 1000;
      last = now;
      const platforms = measure();
      if (current.settings.walking && !calm.matches) {
        const busy = current.sessions.filter((session) => session.state === "working").map((session) => session.id);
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
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onDown = (event: PointerEvent) => {
      const beside = Math.abs(event.clientX - roamer.x) > GRAB_HALF_WIDTH;
      const outside = event.clientY > roamer.y || event.clientY < roamer.y - HEAD_HEIGHT;
      const overControl = event.target instanceof Element && event.target.closest(CONTROLS) !== null;
      if (!beside && !outside && !overControl) {
        event.preventDefault();
        roamer.grab();
      }
    };
    const onMove = (event: PointerEvent) => {
      if (roamer.mode === "held") {
        roamer.drag(event.clientX, event.clientY + HEAD_HEIGHT / 2);
      }
    };
    const onUp = () => {
      if (roamer.mode === "held") {
        roamer.release();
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
  }, []);

  useEffect(() => {
    const struck = state.cracks > seenCracks.current;
    seenCracks.current = state.cracks;
    if (struck && state.settings.sound) {
      playCrack();
    }
    if (struck && state.whipped !== null) {
      const visible = measure().some(({ id }) => id === state.whipped);
      roamerRef.current?.send({ platform: visible ? state.whipped : "tabs", ratio: 0.4, strike: true, real: true });
    }
  }, [state.cracks, state.whipped, state.settings.sound]);

  return <canvas ref={canvasRef} className="overseer" aria-hidden="true" />;
}
