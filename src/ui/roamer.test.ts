import { describe, expect, it, vi } from "vitest";
import { draw } from "./draw.ts";
import { Effects } from "./effects.ts";
import { Roamer, type Platform, type RoamerEvent } from "./roamer.ts";

const FLOOR: Platform = { id: "floor", left: 0, right: 800, top: 600, session: null };
const CARD: Platform = { id: "card", left: 300, right: 600, top: 300, session: "s" };
const WORLD = [CARD, FLOOR];

function run(roamer: Roamer, seconds: number, world: readonly Platform[] = WORLD): RoamerEvent[] {
  const events: RoamerEvent[] = [];
  for (let time = 0; time < seconds; time += 0.016) {
    events.push(...roamer.step(0.016, world, 800));
  }
  return events;
}

function landed(random = () => 0): Roamer {
  const roamer = new Roamer(random);
  run(roamer, 2);
  return roamer;
}

describe("Roamer", () => {
  it("drops in and lands on the floor", () => {
    const roamer = new Roamer();
    const events = run(roamer, 2);
    expect(events).toEqual([{ type: "land", x: 120, y: 600 }]);
    expect(roamer).toMatchObject({ mode: "ground", y: 600 });
  });

  it("jumps to a card, walks to the spot and strikes it once", () => {
    const roamer = landed();
    roamer.send({ platform: "card", ratio: 0.2, strike: true, real: true });
    const events = run(roamer, 3);
    expect(events.map(({ type }) => type)).toEqual(["land", "hit"]);
    expect(events[1]).toMatchObject({ platform: "card", real: true });
    expect(roamer.y).toBe(300);
    expect(roamer.x).toBeCloseTo(360, -1);
    expect(roamer.facing).toBe(1);
  });

  it("walks left without striking on a stroll", () => {
    const roamer = landed();
    roamer.send({ platform: "floor", ratio: 0.05, strike: false, real: false });
    roamer.step(0.016, WORLD, 800);
    expect(roamer).toMatchObject({ moving: true, facing: -1 });
    expect(run(roamer, 6)).toEqual([]);
  });

  it("wanders to working sessions first and waits for its turn", () => {
    const roamer = landed();
    roamer.wander(WORLD, new Set(["s"]));
    roamer.wander(WORLD, new Set());
    expect(run(roamer, 4).some((event) => event.type === "hit" && !event.real)).toBe(true);
    const idle = landed(() => 0.99);
    idle.wander(WORLD, new Set());
    expect(run(idle, 8).some((event) => event.type === "hit")).toBe(false);
    idle.wander([], new Set());
  });

  it("strolls on its own card and rests for seconds before wandering again", () => {
    let chance = 0.5;
    const roamer = landed(() => chance);
    roamer.wander(WORLD, new Set());
    expect(run(roamer, 4)).toEqual([]);
    expect(roamer.y).toBe(600);
    roamer.wander(WORLD, new Set());
    roamer.step(0.016, WORLD, 800);
    expect(roamer.moving).toBe(false);
    run(roamer, 4);
    chance = 0.6;
    roamer.wander(WORLD, new Set());
    roamer.step(0.016, WORLD, 800);
    expect(roamer.moving).toBe(true);
  });

  it("asks the current source of chance each time it chooses", () => {
    const roamer = new Roamer();
    run(roamer, 2);
    const chance = vi.spyOn(Math, "random").mockReturnValue(0.99);
    roamer.wander(WORLD, new Set(["s"]));
    expect(run(roamer, 14)).toEqual([]);
    chance.mockReturnValue(0);
    roamer.wander(WORLD, new Set(["s"]));
    expect(run(roamer, 3)).toMatchObject([{ type: "land" }, { type: "hit", platform: "card" }]);
    chance.mockRestore();
  });

  it("falls when its card disappears and forgets a missing goal", () => {
    const roamer = landed();
    roamer.send({ platform: "card", ratio: 0.5, strike: false, real: false });
    run(roamer, 3);
    expect(roamer.y).toBe(300);
    run(roamer, 2, [FLOOR]);
    expect(roamer.y).toBe(600);
    roamer.send({ platform: "gone", ratio: 0.5, strike: true, real: true });
    expect(run(roamer, 1)).toEqual([]);
  });

  it("can be picked up, thrown at a wall and still lands", () => {
    const roamer = landed();
    roamer.grab();
    roamer.drag(700, 200);
    run(roamer, 0.5);
    expect(roamer).toMatchObject({ mode: "held", x: 700, y: 200 });
    roamer.release();
    run(roamer, 4);
    expect(roamer.mode).toBe("ground");
    expect(roamer.x).toBeGreaterThanOrEqual(20);
    expect(roamer.x).toBeLessThanOrEqual(780);
  });

  it("keeps the whip attached to the hand and at full length at most", () => {
    const roamer = landed();
    roamer.send({ platform: "floor", ratio: 0.5, strike: true, real: true });
    for (let frame = 0; frame < 200; frame += 1) {
      run(roamer, 0.016);
      const [first] = roamer.rope;
      const last = roamer.rope.at(-1);
      expect(Math.hypot((last?.x ?? 0) - (first?.x ?? 0), (last?.y ?? 0) - (first?.y ?? 0))).toBeLessThan(105);
    }
  });
});

describe("Effects", () => {
  it("fades out and stays bounded", () => {
    const effects = new Effects(() => 0.5);
    effects.dust(0, 0);
    effects.shout(0, 0, "GO", true);
    for (let count = 0; count < 10; count += 1) {
      effects.sparks(0, 0, count % 2 === 0);
    }
    expect(effects.particles.length).toBeLessThanOrEqual(160);
    effects.step(2);
    expect(effects.particles).toEqual([]);
  });
});

describe("draw", () => {
  it("paints every pose with balanced canvas state", () => {
    const save = vi.fn<() => void>();
    const restore = vi.fn<() => void>();
    const fillText = vi.fn<(text: string) => void>();
    const context = new Proxy({ save, restore, fillText } as Record<string, unknown>, {
      get: (target, key) => target[String(key)] ?? (() => {}),
    }) as unknown as CanvasRenderingContext2D;
    const effects = new Effects();
    const roamer = new Roamer();
    effects.sparks(0, 0, false);
    effects.shout(0, 0, "GO", false);
    draw(context, roamer, effects, 0, 800);
    run(roamer, 2);
    draw(context, roamer, effects, 1, 800);
    roamer.send({ platform: "floor", ratio: 0.5, strike: true, real: false });
    roamer.step(0.016, WORLD, 800);
    draw(context, roamer, effects, 2, 800);
    run(roamer, 2.2);
    draw(context, roamer, effects, 3, 800);
    expect(save).toHaveBeenCalledTimes(4);
    expect(restore).toHaveBeenCalledTimes(4);
    expect(fillText).toHaveBeenCalledWith("GO", expect.any(Number), 0);
  });
});
