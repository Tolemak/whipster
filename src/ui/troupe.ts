import type { RouterTask } from "../core/ledger.ts";
import { startOf } from "../core/live.ts";
import type { Session, Source } from "../core/types.ts";
import { projectName } from "./folder.ts";
import { REACH, type Roamer } from "./roamer.ts";

export interface Actor {
  readonly id: string;
  readonly name: string;
  readonly tint: string;
  readonly quiet: boolean;
  readonly waiting: boolean;
}

export interface Figure extends Actor {
  x: number;
  facing: 1 | -1;
  stride: number;
  lift: number;
  hop: number;
  boost: number;
  power: number;
  tier: number;
}

const TINTS: Readonly<Record<string, string>> = { claude: "#d9734a", codex: "#5b7cfa", grok: "#8b96a8", opencode: "#3fae78" };
const NAME_LIMIT = 10;
const MOST = 6;
const SLOT_UNITS = 96;
const SLOT_PIXELS = 72;
const CAT_ROOM = 220;
const REAR_ROOM = 130;
const PLUS_ROOM = 44;
const HERD_SPEED = 36;
const STEP_SPEED = 110;
const QUIET_PACE = 0.4;
const BOOST_PACE = 2.5;
const HOP_S = 0.4;
const STRIKE_GAP_S = 2.2;
const STRIKE_SPREAD_S = 2;
const BEHIND_SLACK = 14;
const SHOUT_CLEARANCE = 38;
const LETTER = 0.62;
const LETTER_PIXELS = 6.2;
const NAME_GAP = 6;
export const NAME_PIXELS = 11;
const WALK_AHEAD = 44;

const tintOf = (source: Source): string => TINTS[source.split("-")[0] ?? ""] ?? "#d9734a";

export function shortName(name: string): string {
  return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 1)}…` : name;
}

export function castOf(sessions: readonly Session[], tasks: readonly RouterTask[]): readonly Actor[] {
  const ids = new Set(sessions.map(({ id }) => id));
  const present = sessions
    .filter(({ state, inactive }) => inactive !== true && state !== "idle")
    .map(({ id, source, cwd, project = "", state, quietMinutes }) => ({
      id,
      name: shortName(projectName({ cwd, project }) || id),
      tint: tintOf(source),
      quiet: state === "working" && quietMinutes > 0,
      waiting: state === "waiting",
    }));
  const called = tasks
    .filter((task) => task.background && task.state === "working" && startOf(task) !== null && task.endedAt === null && !ids.has(task.to))
    .map(({ id, to, toSource, cwd, project = "" }) => ({ id: to || id, name: shortName(projectName({ cwd, project }) || id), tint: tintOf(toSource), quiet: false, waiting: false }));
  return [...present, ...called];
}

export function slotOf(scale: number): number {
  return Math.max(SLOT_UNITS, SLOT_PIXELS / scale);
}

export function capacityOf(width: number, scale: number): number {
  return Math.max(1, Math.min(MOST, Math.floor((width - CAT_ROOM) / slotOf(scale))));
}

const rank = ({ quiet, waiting }: Actor, isKept: boolean): number => {
  if (isKept) {
    return 0;
  }
  if (quiet) {
    return 1;
  }
  return waiting ? 2 : 3;
};

const quietLast = (a: Figure, b: Figure): number => Number(a.quiet) - Number(b.quiet);

function figureOf(actor: Actor, before: Figure | undefined): Figure {
  return { x: Number.NaN, facing: 1, stride: 0, lift: 0, hop: 0, boost: 0, power: 0, tier: 0, ...before, ...actor };
}

export interface Field {
  readonly width: number;
  readonly scale: number;
  readonly moving: boolean;
}

export class Troupe {
  walkers: Figure[] = [];
  standing: Figure[] = [];
  hidden = 0;
  private cast: readonly Actor[] = [];
  private isStale = false;
  private room = 0;
  private isMoving = true;
  private direction: 1 | -1 = 1;
  private lead = Number.NaN;
  private pending: string | null = null;
  private wait = STRIKE_GAP_S;
  private readonly random: () => number;

  constructor(random: () => number = () => Math.random()) {
    this.random = random;
  }

  update(cast: readonly Actor[]): void {
    this.cast = cast;
    this.isStale = true;
  }

  whip(id: string): void {
    this.pending = id;
    this.isStale = true;
  }

  find(id: string | null): Figure | undefined {
    return this.walkers.find((figure) => figure.id === id) ?? this.standing.find((figure) => figure.id === id);
  }

  step(dt: number, field: Field): void {
    this.isMoving = field.moving;
    this.arrange(capacityOf(field.width, field.scale));
    const slot = slotOf(field.scale);
    const edge = field.width - PLUS_ROOM;
    this.standing.forEach((figure, index) => {
      figure.x = edge - slot * (index + 0.5);
      this.animate(figure, dt, field.moving);
    });
    const right = edge - slot * this.standing.length - slot / 2;
    if (field.moving) {
      this.march(dt, slot, right);
    } else {
      this.line(slot, right);
    }
    this.stack(field.scale);
  }

  private stack(scale: number): void {
    const { walkers, standing } = this;
    for (let index = 0; index < walkers.length + standing.length; index += 1) {
      const figure = walkers[index] ?? standing[index - walkers.length];
      if (figure !== undefined) {
        figure.tier = this.tierFor(figure, index, scale);
      }
    }
  }

  private tierFor(figure: Figure, before: number, scale: number): number {
    const line = NAME_PIXELS / scale;
    const reach = (other: Figure) => ((figure.name.length + other.name.length) * LETTER_PIXELS) / 2 / scale + NAME_GAP;
    let tier = 0;
    for (let index = 0; index < before; index += 1) {
      const other = this.walkers[index] ?? this.standing[index - this.walkers.length];
      const isNear = other !== undefined && Math.abs(other.x - figure.x) < reach(other);
      if (isNear && Math.abs(other.lift + other.tier * line - figure.lift - tier * line) < line) {
        tier += 1;
        index = -1;
      }
    }
    return tier;
  }

  hit(id: string | null, real: boolean): void {
    if (this.pending === id && real) {
      this.pending = null;
      this.isStale = true;
    }
    this.wait = STRIKE_GAP_S + this.random() * STRIKE_SPREAD_S;
    const figure = this.find(id);
    if (figure === undefined) {
      return;
    }
    figure.hop = HOP_S;
    figure.power = real ? 22 : 12;
    figure.boost = real ? 2.6 : 1.2;
    const index = this.walkers.indexOf(figure);
    if (index > 0 && this.isMoving) {
      this.walkers.splice(index, 1);
      this.walkers.unshift(figure);
    }
  }

  drive(roamer: Roamer, dt: number, { width, moving }: Field): boolean {
    this.wait -= dt;
    if (this.pending !== null) {
      this.punish(roamer, width, this.pending);
      return true;
    }
    const rear = this.walkers.at(-1);
    if (rear === undefined || !moving) {
      return false;
    }
    const spot = behind(rear, width);
    const strike = this.wait <= 0 && Math.abs(spot.x - roamer.x) <= BEHIND_SLACK;
    roamer.follow({ ratio: spot.x / width, face: spot.face, strike, real: false, session: rear.id, pace: true });
    return true;
  }

  private punish(roamer: Roamer, width: number, id: string): void {
    const target = this.find(id);
    if (target === undefined) {
      roamer.send({ ratio: 0.4, strike: true, real: true, session: id });
      this.pending = null;
      return;
    }
    const spot = behind(target, width);
    roamer.follow({ ratio: spot.x / width, face: spot.face, strike: true, real: true, session: id });
  }

  private arrange(room: number): void {
    if (!this.isStale && room === this.room) {
      return;
    }
    this.isStale = false;
    this.room = room;
    const chosen = this.cast.toSorted((a, b) => rank(a, a.id === this.pending) - rank(b, b.id === this.pending)).slice(0, room);
    const shown = new Map(chosen.map((actor) => [actor.id, figureOf(actor, this.find(actor.id))]));
    this.hidden = this.cast.length - shown.size;
    const figures = [...shown.values()];
    const kept = this.walkers.flatMap(({ id }) => shown.get(id) ?? []).filter(({ waiting }) => !waiting);
    const added = figures.filter((figure) => !figure.waiting && !kept.includes(figure));
    this.walkers = [...kept, ...added].toSorted(quietLast);
    this.standing = figures.filter(({ waiting }) => waiting);
  }

  private march(dt: number, slot: number, right: number): void {
    const span = slot * Math.max(0, this.walkers.length - 1);
    const low = Math.min(REAR_ROOM + span, right);
    const high = Math.max(low, right);
    const west = Math.min(REAR_ROOM, high - span);
    if (Number.isNaN(this.lead)) {
      this.lead = low;
    }
    this.lead += this.direction * HERD_SPEED * dt;
    const isOut = this.direction > 0 ? this.lead >= high : this.lead <= west;
    if (isOut && high - low > slot) {
      this.turn(span);
    }
    this.lead = this.direction > 0 ? Math.min(Math.max(this.lead, low), high) : Math.min(Math.max(this.lead, west), high - span);
    this.walkers.forEach((figure, index) => {
      this.animate(figure, dt, true);
      this.walk(figure, dt, this.lead - this.direction * slot * index);
    });
  }

  private turn(span: number): void {
    this.lead += span * -this.direction;
    this.direction = this.direction > 0 ? -1 : 1;
    this.walkers.reverse();
    this.walkers.sort(quietLast);
  }

  private line(slot: number, right: number): void {
    this.walkers.forEach((figure, index) => {
      this.animate(figure, 0, false);
      figure.x = right - slot * index;
    });
  }

  private walk(figure: Figure, dt: number, goal: number): void {
    if (Number.isNaN(figure.x)) {
      figure.x = goal;
      figure.facing = this.direction;
      return;
    }
    const pace = (figure.quiet ? QUIET_PACE : 1) * (figure.boost > 0 ? BOOST_PACE : 1);
    const distance = goal - figure.x;
    figure.x += Math.sign(distance) * Math.min(Math.abs(distance), STEP_SPEED * pace * dt);
    figure.facing = Math.abs(distance) > 2 ? (distance > 0 ? 1 : -1) : this.direction;
    figure.stride += dt * 10 * pace;
  }

  private animate(figure: Figure, dt: number, moving: boolean): void {
    figure.hop = moving ? Math.max(0, figure.hop - dt) : 0;
    figure.boost = moving ? Math.max(0, figure.boost - dt) : 0;
    figure.lift = Math.sin((figure.hop / HOP_S) * Math.PI) * figure.power;
  }
}

function behind({ x, facing }: Figure, width: number): { readonly x: number; readonly face: 1 | -1 } {
  const spot = x - facing * REACH;
  if (spot >= 20 && spot <= width - 20) {
    return { x: spot, face: facing };
  }
  return { x: x + facing * REACH, face: facing > 0 ? -1 : 1 };
}

export interface Spot {
  readonly x: number;
  readonly size: number;
}

export function shoutSpot({ x, facing }: Pick<Roamer, "x" | "facing">, letters: number, base: number, width: number): Spot {
  const clearance = (side: number) => SHOUT_CLEARANCE + (side === facing ? WALK_AHEAD : 0);
  const room = (side: number) => (side > 0 ? width - x : x) - clearance(side);
  const back = -facing;
  const side = room(back) >= letters * LETTER * base * 0.7 || room(back) >= room(facing) ? back : facing;
  const size = Math.max(1, Math.min(base, room(side) / (letters * LETTER)));
  return { x: x + side * (clearance(side) + (letters * LETTER * size) / 2), size };
}
