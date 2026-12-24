export interface Ground {
  readonly width: number;
  readonly floor: number;
}

export interface Goal {
  readonly ratio: number;
  readonly strike: boolean;
  readonly real: boolean;
  readonly session: string | null;
  readonly face?: 1 | -1;
  readonly pace?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

interface RopePoint extends Point {
  px: number;
  py: number;
}

export type RoamerEvent =
  | { readonly type: "land"; readonly x: number; readonly y: number }
  | { readonly type: "hit"; readonly x: number; readonly y: number; readonly session: string | null; readonly real: boolean };

const GRAVITY = 1700;
const WALK_SPEED = 110;
const RUN_SPEED = 520;
const EDGE = 20;
const ARRIVED_PX = 4;
const MAX_THROW = 1300;
const MAX_STEP_S = 0.05;
const ROPE_POINTS = 12;
const ROPE_SEGMENT = 9;
const ROPE_PASSES = 6;
const HIT_AT_S = 0.34;
const STRIKE_LASTS_S = 0.8;
const REST_S = 0.9;
const IDLE_REST_S = 3;
const IDLE_REST_SPREAD_S = 4;
const PREY_CHANCE = 0.35;
export const REACH = 92;

export const HEAD_HEIGHT = 124;

const inside = (x: number, width: number): number => Math.min(Math.max(x, EDGE), width - EDGE);

export class Roamer {
  x = 120;
  y = -40;
  facing: 1 | -1 = 1;
  mode: "ground" | "air" | "held" = "air";
  stride = 0;
  squash = 0;
  strikeTime: number | null = null;
  moving = false;
  aim = 12;
  readonly rope: RopePoint[];
  private vx = 0;
  private vy = 0;
  private goal: Goal | null = null;
  private rest = 0;
  private readonly random: () => number;

  constructor(random: () => number = () => Math.random()) {
    this.random = random;
    this.rope = Array.from({ length: ROPE_POINTS }, () => ({ x: this.x, y: this.y, px: this.x, py: this.y }));
  }

  get hand(): Point {
    const swing = this.strikeTime;
    if (swing === null) {
      return { x: this.x + this.facing * 24, y: this.y - 46 + Math.sin(this.stride) * 2 };
    }
    if (swing < HIT_AT_S * 0.75) {
      return { x: this.x - this.facing * 6, y: this.y - 122 };
    }
    return { x: this.x + this.facing * 40, y: this.y - 66 };
  }

  send(goal: Goal): void {
    this.goal = goal;
    this.strikeTime = null;
  }

  follow(goal: Goal): void {
    if (this.strikeTime === null && this.mode === "ground") {
      this.goal = goal;
    }
  }

  wander(busy: readonly string[]): void {
    if (this.goal !== null || this.strikeTime !== null || this.rest > 0 || this.mode !== "ground") {
      return;
    }
    const strike = busy.length > 0 && this.random() < PREY_CHANCE;
    const session = strike ? (busy[Math.floor(this.random() * busy.length)] ?? null) : null;
    this.goal = { ratio: 0.1 + this.random() * 0.8, strike, real: false, session };
  }

  grab(): void {
    this.mode = "held";
    this.goal = null;
    this.strikeTime = null;
  }

  drag(x: number, wanted: number, floor: number): void {
    const y = Math.min(Math.max(wanted, HEAD_HEIGHT), floor);
    this.vx = Math.max(-MAX_THROW, Math.min((x - this.x) * 12, MAX_THROW));
    this.vy = Math.max(-MAX_THROW, Math.min((y - this.y) * 12, MAX_THROW));
    this.x = x;
    this.y = y;
  }

  release(): void {
    this.mode = "air";
  }

  step(elapsed: number, ground: Ground): readonly RoamerEvent[] {
    const dt = Math.min(elapsed, MAX_STEP_S);
    const events: RoamerEvent[] = [];
    this.moving = false;
    this.squash = Math.max(0, this.squash - dt * 5);
    this.rest = Math.max(0, this.rest - dt);
    if (this.mode === "ground") {
      this.act(dt, ground, events);
    } else if (this.mode === "air") {
      this.fly(dt, ground, events);
    }
    this.swingRope(dt);
    return events;
  }

  private act(dt: number, { width, floor }: Ground, events: RoamerEvent[]): void {
    this.x = inside(this.x, width);
    this.y = floor;
    if (this.strikeTime !== null) {
      this.strike(dt, events);
    } else if (this.goal !== null) {
      this.walk(dt, width, this.goal);
    }
  }

  private walk(dt: number, width: number, goal: Goal): void {
    const distance = inside(goal.ratio * width, width) - this.x;
    if (Math.abs(distance) > ARRIVED_PX) {
      const speed = goal.real ? RUN_SPEED : WALK_SPEED;
      this.facing = distance > 0 ? 1 : -1;
      this.x += this.facing * Math.min(Math.abs(distance), speed * dt);
      this.stride += dt * (goal.real ? 26 : 12);
      this.moving = true;
      return;
    }
    if (goal.strike) {
      this.facing = goal.face ?? (this.x < width / 2 ? 1 : -1);
      this.strikeTime = 0;
      return;
    }
    if (goal.pace === true) {
      this.keepPace(dt, goal);
      return;
    }
    this.goal = null;
    this.rest = this.restAfter(goal);
  }

  private keepPace(dt: number, { face }: Goal): void {
    this.facing = face ?? this.facing;
    this.stride += dt * 7;
    this.moving = true;
  }

  private strike(dt: number, events: RoamerEvent[]): void {
    const before = this.strikeTime ?? 0;
    const now = before + dt;
    this.strikeTime = now;
    if (before < HIT_AT_S && now >= HIT_AT_S) {
      const { x, y } = this.impact();
      events.push({ type: "hit", x, y, session: this.goal?.session ?? null, real: this.goal?.real ?? false });
    }
    if (now >= STRIKE_LASTS_S) {
      this.strikeTime = null;
      this.rest = this.restAfter(this.goal);
      this.goal = null;
    }
  }

  private restAfter(goal: Goal | null): number {
    return goal?.real === true ? REST_S : IDLE_REST_S + this.random() * IDLE_REST_SPREAD_S;
  }

  private fly(dt: number, { width, floor }: Ground, events: RoamerEvent[]): void {
    this.vy += GRAVITY * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.x !== inside(this.x, width)) {
      this.x = inside(this.x, width);
      this.vx *= -0.5;
    }
    if (this.vy < 0 && this.y < HEAD_HEIGHT) {
      this.y = HEAD_HEIGHT;
      this.vy = 0;
    }
    if (this.y >= floor) {
      this.mode = "ground";
      this.y = floor;
      this.vx = 0;
      this.vy = 0;
      this.squash = 1;
      events.push({ type: "land", x: this.x, y: this.y });
    }
  }

  private impact(): Point {
    return { x: this.x + this.facing * REACH, y: this.y + this.aim };
  }

  private swingRope(dt: number): void {
    const { hand, rope } = this;
    const lashing = this.strikeTime !== null && this.strikeTime >= HIT_AT_S * 0.75 && this.strikeTime < HIT_AT_S + 0.1;
    const tip = this.impact();
    for (const [index, point] of rope.entries()) {
      const { x, y } = point;
      if (lashing) {
        const along = index / (ROPE_POINTS - 1);
        point.x += (hand.x + (tip.x - hand.x) * along - x) * 0.6;
        point.y += (hand.y + (tip.y - hand.y) * along - Math.sin(along * Math.PI) * 14 - y) * 0.6;
      } else {
        point.x += (x - point.px) * 0.94;
        point.y += (y - point.py) * 0.94 + GRAVITY * dt * dt;
      }
      point.px = x;
      point.py = y;
    }
    for (let pass = 0; pass < ROPE_PASSES; pass += 1) {
      this.tightenRope(hand);
    }
  }

  private tightenRope(hand: Point): void {
    let previous: Point = hand;
    for (const [index, point] of this.rope.entries()) {
      if (index === 0) {
        Object.assign(point, hand);
      } else {
        const dx = point.x - previous.x;
        const dy = point.y - previous.y;
        const length = Math.hypot(dx, dy);
        if (length > ROPE_SEGMENT) {
          point.x = previous.x + (dx / length) * ROPE_SEGMENT;
          point.y = previous.y + (dy / length) * ROPE_SEGMENT;
        }
        point.y = this.mode === "ground" && this.strikeTime === null ? Math.min(point.y, this.y - 2) : point.y;
      }
      previous = point;
    }
  }
}
