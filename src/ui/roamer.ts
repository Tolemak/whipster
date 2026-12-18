export interface Platform {
  readonly id: string;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly session: string | null;
}

export interface Goal {
  readonly platform: string;
  readonly ratio: number;
  readonly strike: boolean;
  readonly real: boolean;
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
  | { readonly type: "hit"; readonly x: number; readonly y: number; readonly platform: string; readonly real: boolean };

const GRAVITY = 1700;
const WALK_SPEED = 110;
const RUN_SPEED = 520;
const JUMP_CLEARANCE = 44;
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
const STAY_CHANCE = 0.75;

export const HEAD_HEIGHT = 124;
export const REACH = 92;

export class Roamer {
  x = 120;
  y = -40;
  facing: 1 | -1 = 1;
  mode: "ground" | "air" | "held" = "air";
  stride = 0;
  squash = 0;
  strikeTime: number | null = null;
  moving = false;
  readonly rope: RopePoint[];
  private vx = 0;
  private vy = 0;
  private platform: string | null = null;
  private target: string | null = null;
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

  wander(platforms: readonly Platform[], busy: ReadonlySet<string>): void {
    if (this.goal !== null || this.strikeTime !== null || this.rest > 0 || this.mode !== "ground") {
      return;
    }
    const prey = platforms.filter(({ session }) => session !== null && busy.has(session));
    const here = platforms.filter(({ id }) => id === this.platform);
    const hunting = prey.length > 0 && this.random() < PREY_CHANCE;
    const pool = hunting ? prey : here.length > 0 && this.random() < STAY_CHANCE ? here : platforms;
    const pick = pool[Math.floor(this.random() * pool.length)];
    if (pick !== undefined) {
      const strike = prey.includes(pick);
      this.goal = { platform: pick.id, ratio: 0.1 + this.random() * 0.8, strike, real: false };
    }
  }

  grab(): void {
    this.mode = "held";
    this.platform = null;
    this.target = null;
    this.goal = null;
    this.strikeTime = null;
  }

  drag(x: number, y: number): void {
    this.vx = Math.max(-MAX_THROW, Math.min((x - this.x) * 12, MAX_THROW));
    this.vy = Math.max(-MAX_THROW, Math.min((y - this.y) * 12, MAX_THROW));
    this.x = x;
    this.y = y;
  }

  release(): void {
    this.mode = "air";
  }

  step(elapsed: number, platforms: readonly Platform[], width: number): readonly RoamerEvent[] {
    const dt = Math.min(elapsed, MAX_STEP_S);
    const events: RoamerEvent[] = [];
    this.moving = false;
    this.squash = Math.max(0, this.squash - dt * 5);
    this.rest = Math.max(0, this.rest - dt);
    if (this.mode === "ground") {
      this.act(dt, platforms, events);
    } else if (this.mode === "air") {
      this.fly(dt, platforms, width, events);
    }
    this.swingRope(dt);
    return events;
  }

  private act(dt: number, platforms: readonly Platform[], events: RoamerEvent[]): void {
    const ground = platforms.find(({ id }) => id === this.platform);
    if (ground === undefined || this.x < ground.left || this.x > ground.right) {
      this.mode = "air";
      this.platform = null;
      this.strikeTime = null;
      this.vx = 0;
      this.vy = 0;
      return;
    }
    this.y = ground.top;
    if (this.strikeTime !== null) {
      this.strike(dt, ground, events);
      return;
    }
    const { goal } = this;
    const target = platforms.find(({ id }) => id === goal?.platform);
    if (goal === null || target === undefined) {
      this.goal = null;
      return;
    }
    const x = target.left + goal.ratio * (target.right - target.left);
    if (target.id !== ground.id) {
      this.jump(x, target);
      return;
    }
    this.walk(dt, x, ground, goal);
  }

  private walk(dt: number, x: number, ground: Platform, goal: Goal): void {
    const distance = x - this.x;
    if (Math.abs(distance) > ARRIVED_PX) {
      const speed = goal.real ? RUN_SPEED : WALK_SPEED;
      this.facing = distance > 0 ? 1 : -1;
      this.x += this.facing * Math.min(Math.abs(distance), speed * dt);
      this.stride += dt * (goal.real ? 26 : 12);
      this.moving = true;
      return;
    }
    if (goal.strike) {
      this.facing = ground.right - this.x > this.x - ground.left ? 1 : -1;
      this.strikeTime = 0;
      return;
    }
    this.goal = null;
    this.rest = this.restAfter(goal);
  }

  private strike(dt: number, ground: Platform, events: RoamerEvent[]): void {
    const before = this.strikeTime ?? 0;
    const now = before + dt;
    this.strikeTime = now;
    if (before < HIT_AT_S && now >= HIT_AT_S) {
      const { x, y } = this.impact();
      events.push({ type: "hit", x, y, platform: ground.id, real: this.goal?.real ?? false });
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

  private jump(x: number, target: Platform): void {
    const peak = Math.min(this.y, target.top) - JUMP_CLEARANCE;
    const up = Math.sqrt((2 * (this.y - peak)) / GRAVITY);
    const down = Math.sqrt((2 * (target.top - peak)) / GRAVITY);
    this.vy = -GRAVITY * up;
    this.vx = (x - this.x) / (up + down);
    this.facing = this.vx >= 0 ? 1 : -1;
    this.mode = "air";
    this.target = target.id;
    this.platform = null;
  }

  private fly(dt: number, platforms: readonly Platform[], width: number, events: RoamerEvent[]): void {
    const before = this.y;
    this.vy += GRAVITY * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.x < 20 || this.x > width - 20) {
      this.x = Math.min(Math.max(this.x, 20), width - 20);
      this.vx *= -0.5;
    }
    if (this.vy <= 0) {
      return;
    }
    const aimed = platforms.some(({ id }) => id === this.target);
    const landing = platforms
      .filter(({ id, left, right, top }) => {
        const crossed = before <= top + 1 && this.y >= top && this.x >= left && this.x <= right;
        return crossed && (!aimed || id === this.target);
      })
      .toSorted((a, b) => a.top - b.top)[0];
    if (landing !== undefined) {
      this.mode = "ground";
      this.platform = landing.id;
      this.target = null;
      this.y = landing.top;
      this.vx = 0;
      this.squash = 1;
      events.push({ type: "land", x: this.x, y: this.y });
    } else if (aimed && platforms.every(({ id, top }) => id !== this.target || this.y > top + 40)) {
      this.target = null;
    }
  }

  private impact(): Point {
    return { x: this.x + this.facing * REACH, y: this.y + 12 };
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
