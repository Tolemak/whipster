import { describe, expect, it, vi } from "vitest";
import { parseTasks } from "../core/ledger.ts";
import type { Session } from "../core/types.ts";
import { draw } from "./draw.ts";
import { Effects } from "./effects.ts";
import { Roamer, type RoamerEvent } from "./roamer.ts";
import { capacityOf, castOf, shortName, shoutSpot, slotOf, Troupe, type Actor, type Field } from "./troupe.ts";

const WIDE: Field = { width: 1300, scale: 0.75, moving: true };
const NARROW: Field = { width: 560, scale: 0.75, moving: true };
const STILL: Field = { ...WIDE, moving: false };

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id, source: "codex", cwd: `/src/${id}`, state: "working", tasks: [], whips: 0, armed: false, lastSeen: 1, transcript: "", quietMinutes: 0, ...extra,
});

const actors = (count: number, extra: Partial<Actor> = {}): Actor[] =>
  Array.from({ length: count }, (_, index) => ({ id: `a${index}`, name: `p${index}`, tint: "#000000", quiet: false, waiting: false, ...extra }));

function troupeOf(cast: readonly Actor[], field: Field = WIDE): Troupe {
  const troupe = new Troupe(() => 0);
  troupe.update(cast);
  troupe.step(0, field);
  return troupe;
}

function run(troupe: Troupe, seconds: number, field: Field = WIDE, roamer = new Roamer(() => 0)): RoamerEvent[] {
  const events: RoamerEvent[] = [];
  for (let time = 0; time < seconds; time += 0.016) {
    troupe.step(0.016, field);
    troupe.drive(roamer, 0.016, field);
    for (const event of roamer.step(0.016, { width: field.width, floor: 130 })) {
      events.push(event);
      if (event.type === "hit") {
        troupe.hit(event.session, event.real);
      }
    }
  }
  return events;
}

const hits = (events: readonly RoamerEvent[]) => events.flatMap((event) => (event.type === "hit" ? [event] : []));
const ids = (troupe: Troupe) => [...troupe.walkers, ...troupe.standing].map(({ id }) => id);

describe("castOf", () => {
  it("takes working and waiting sessions and running called agents, with a colour and a short name", () => {
    const run = { id: "7", from: "w", fromSource: "codex", toSource: "grok", cwd: "/src/called", background: true, state: "working", startedAt: 1 };
    const cast = castOf(
      [
        session("w", { quietMinutes: 12, source: "claude-cli" }),
        session("asks", { state: "waiting", quietMinutes: 12, source: "opencode" }),
        session("done", { state: "idle" }),
        session("old", { inactive: true }),
        session("bare", { cwd: "" }),
      ],
      parseTasks([run, { ...run, id: "8", state: "queued" }, { ...run, id: "9", background: false }]),
    );
    expect(cast.map(({ name, quiet, waiting }) => [name, quiet, waiting])).toEqual([
      ["w", true, false],
      ["asks", false, true],
      ["bare", false, false],
      ["called", false, false],
    ]);
    expect(cast.map(({ tint }) => tint)).toEqual(["#d9734a", "#3fae78", "#5b7cfa", "#8b96a8"]);
  });

  it("names figures in a worktree after their repository", () => {
    const run = { id: "7", from: "w", fromSource: "codex", toSource: "grok", cwd: "/tmp/worktree", background: true, state: "working", startedAt: 1 };
    const tasks = parseTasks([run]).map((task) => Object.assign({}, task, { project: "menu" }));
    expect(castOf([session("w", { cwd: "/tmp/worktree", project: "shop" })], tasks).map(({ name }) => name)).toEqual(["shop", "menu"]);
  });

  it("cuts long names", () => {
    expect(shortName("shop")).toBe("shop");
    expect(shortName("panel-klienta")).toBe("panel-kli…");
  });
});

describe("Troupe", () => {
  it.each([
    [0, 0, 0],
    [1, 1, 0],
    [6, 6, 0],
    [20, 6, 14],
  ])("shows %i agents as %i figures and +%i", (count, shown, hidden) => {
    const troupe = troupeOf(actors(count));
    expect(ids(troupe)).toHaveLength(shown);
    expect(troupe.hidden).toBe(hidden);
  });

  it("shows fewer when narrow", () => {
    expect([capacityOf(1300, 0.75), capacityOf(560, 0.75), capacityOf(200, 0.75), capacityOf(840, 0.5)]).toEqual([6, 3, 1, 4]);
    expect(slotOf(0.5)).toBe(144);
    expect(troupeOf(actors(20), NARROW).hidden).toBe(17);
  });

  it("prefers quiet, then waiting agents, and keeps quiet ones at the rear", () => {
    const cast = [...actors(8), { id: "asks", name: "q", tint: "#000000", quiet: false, waiting: true }, { id: "silent", name: "s", tint: "#000000", quiet: true, waiting: false }];
    const troupe = troupeOf(cast);
    expect(troupe.walkers.at(-1)?.id).toBe("silent");
    expect(troupe.standing.map(({ id }) => id)).toEqual(["asks"]);
  });

  it("removes an agent that ended and keeps the others where they were", () => {
    const troupe = troupeOf(actors(3));
    run(troupe, 1);
    const before = troupe.find("a2")?.x;
    troupe.update(actors(3).slice(1));
    troupe.step(0, WIDE);
    expect(ids(troupe)).toEqual(["a1", "a2"]);
    expect(troupe.find("a2")?.x).toBe(before);
    expect(troupe.find("a0")).toBeUndefined();
  });

  it("walks a quiet agent slower and leaves a waiting one standing", () => {
    const [fast, slow] = actors(2);
    const troupe = troupeOf([fast!, { ...slow!, quiet: true }, ...actors(1, { id: "asks", waiting: true })]);
    const start = troupe.walkers.map(({ x }) => x);
    const spot = troupe.standing[0]!.x;
    run(troupe, 1);
    const [first, second] = troupe.walkers.map(({ x, stride }, index) => ({ moved: x - start[index]!, stride }));
    expect(first!.moved).toBeGreaterThan(30);
    expect(second!.stride).toBeLessThan(first!.stride);
    expect(troupe.standing[0]).toMatchObject({ x: spot, stride: 0 });
  });

  it("turns at the end and never leaves the strip", () => {
    const troupe = troupeOf(actors(3), NARROW);
    const seen = new Set<number>();
    for (let second = 0; second < 30; second += 1) {
      run(troupe, 1, NARROW);
      for (const { x, facing } of troupe.walkers) {
        expect(x).toBeGreaterThanOrEqual(20);
        expect(x).toBeLessThanOrEqual(540);
        seen.add(facing);
      }
    }
    expect([...seen].toSorted()).toEqual([-1, 1]);
  });

  it("chases the rear agent from behind, which hops, speeds up and goes to the front", () => {
    const troupe = troupeOf(actors(3));
    const roamer = new Roamer(() => 0);
    const chased = troupe.walkers.at(-1)!.id;
    let first: RoamerEvent | undefined;
    for (let time = 0; time < 12 && first === undefined; time += 0.016) {
      first = hits(run(troupe, 0.016, WIDE, roamer))[0];
    }
    expect(first).toMatchObject({ session: chased, real: false });
    expect(troupe.walkers[0]?.id).toBe(chased);
    expect(troupe.walkers[0]).toMatchObject({ power: 12 });
    run(troupe, 0.2, WIDE, roamer);
    expect(troupe.walkers[0]!.lift).toBeGreaterThan(0);
  });

  it("hits the whipped agent harder, also a hidden, a waiting and a lone one", () => {
    for (const [cast, target] of [
      [actors(20), "a19"],
      [actors(2, { waiting: true }), "a1"],
      [actors(1), "a0"],
    ] as const) {
      const troupe = troupeOf(cast, NARROW);
      const roamer = new Roamer(() => 0);
      run(troupe, 1, NARROW, roamer);
      troupe.whip(target);
      const real = hits(run(troupe, 8, NARROW, roamer)).filter((hit) => hit.real);
      expect(real.map(({ session }) => session)).toEqual([target]);
      expect(troupe.find(target)?.power ?? 22).toBeGreaterThan(0);
    }
  });

  it("still cracks for a whipped session that has no figure", () => {
    const troupe = troupeOf([]);
    const roamer = new Roamer(() => 0);
    run(troupe, 1, WIDE, roamer);
    troupe.whip("gone");
    expect(hits(run(troupe, 4, WIDE, roamer))).toMatchObject([{ session: "gone", real: true }]);
  });

  it("stands in a row without motion, and the cat is not driven", () => {
    const troupe = troupeOf(actors(3), STILL);
    const places = troupe.walkers.map(({ x }) => x);
    troupe.hit("a2", false);
    expect(hits(run(troupe, 5, STILL))).toEqual([]);
    expect(troupe.walkers.map(({ x }) => x)).toEqual(places);
    troupe.hit("a2", true);
    expect(ids(troupe)).toEqual(["a0", "a1", "a2"]);
    expect(troupe.walkers.every(({ lift, stride }) => lift === 0 && stride === 0)).toBe(true);
    expect(troupe.drive(new Roamer(), 0.016, STILL)).toBe(false);
  });

  it("raises names that would cover each other", () => {
    const troupe = troupeOf(actors(3, { name: "piekarnia-" }));
    expect(troupe.walkers.map(({ tier }) => tier)).toEqual([0, 0, 0]);
    troupe.walkers.forEach((figure) => (figure.x = 400));
    troupe.step(0, WIDE);
    expect(troupe.walkers.map(({ tier }) => tier)).toEqual([0, 1, 2]);
    troupe.hit("a0", true);
    troupe.step(0.2, WIDE);
    const heights = troupe.walkers.map(({ lift, tier }) => lift + (tier * 11) / WIDE.scale);
    for (const [index, height] of heights.entries()) {
      for (const other of heights.slice(index + 1)) {
        expect(Math.abs(height - other)).toBeGreaterThanOrEqual(11 / WIDE.scale);
      }
    }
  });

  it("draws every figure, the question mark and the rest as a number", () => {
    const written: string[] = [];
    const context = new Proxy({} as CanvasRenderingContext2D, {
      get: (_target, key) => (key === "fillText" ? (text: string) => written.push(text) : vi.fn<() => void>()),
      set: () => true,
    });
    const troupe = troupeOf([...actors(9), ...actors(1, { id: "asks", name: "shop", waiting: true })]);
    draw(context, new Roamer(), new Effects(), 0, 1300, { troupe, floor: 130, scale: 0.75 });
    expect(written).toEqual(["p0", "p1", "p2", "p3", "p4", "shop", "?", "+4"]);
  });
});

describe("shoutSpot", () => {
  it("puts the shout behind the cat when there is room, otherwise on the wider side", () => {
    expect(shoutSpot({ x: 600, facing: 1 }, 10, 18, 1300)).toEqual({ x: 600 - 38 - 55.8, size: 18 });
    expect(shoutSpot({ x: 40, facing: 1 }, 10, 18, 1300).x).toBeGreaterThan(40);
    const tight = shoutSpot({ x: 280, facing: -1 }, 27, 28, 560);
    expect(tight.size).toBeLessThan(28);
    expect(tight.x - (27 * 0.62 * tight.size) / 2).toBeGreaterThanOrEqual(280 + 37);
  });
});
