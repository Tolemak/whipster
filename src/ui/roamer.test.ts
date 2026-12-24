import { describe, expect, it, vi } from "vitest";
import { draw } from "./draw.ts";
import { Effects } from "./effects.ts";
import { HEAD_HEIGHT, Roamer, type Ground, type RoamerEvent } from "./roamer.ts";

const WORLD: Ground = { width: 800, floor: 600 };
const LANE: Ground = { width: 800, floor: 130 };

function run(roamer: Roamer, seconds: number, world: Ground = WORLD): RoamerEvent[] {
  const events: RoamerEvent[] = [];
  for (let time = 0; time < seconds; time += 0.016) {
    events.push(...roamer.step(0.016, world));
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

  it("runs to the spot and strikes once for the whipped session", () => {
    const roamer = landed();
    roamer.send({ ratio: 0.4, strike: true, real: true, session: "s" });
    const events = run(roamer, 3);
    expect(events).toMatchObject([{ type: "hit", session: "s", real: true }]);
    expect(roamer.y).toBe(600);
    expect(roamer.x).toBeCloseTo(320, -1);
    expect(roamer.facing).toBe(1);
  });

  it("walks left without striking on a stroll", () => {
    const roamer = landed();
    roamer.send({ ratio: 0.05, strike: false, real: false, session: null });
    roamer.step(0.016, WORLD);
    expect(roamer).toMatchObject({ moving: true, facing: -1 });
    expect(run(roamer, 6)).toEqual([]);
  });

  it("sometimes strikes for a working session and never without one", () => {
    const roamer = landed();
    roamer.wander(["s"]);
    roamer.wander([]);
    expect(run(roamer, 4)).toMatchObject([{ type: "hit", session: "s", real: false }]);
    const idle = landed(() => 0);
    idle.wander([]);
    expect(run(idle, 8)).toEqual([]);
  });

  it("rests for seconds before wandering again", () => {
    let chance = 0.5;
    const roamer = landed(() => chance);
    roamer.wander([]);
    expect(run(roamer, 4)).toEqual([]);
    roamer.wander([]);
    roamer.step(0.016, WORLD);
    expect(roamer.moving).toBe(false);
    run(roamer, 5);
    chance = 0.6;
    roamer.wander([]);
    roamer.step(0.016, WORLD);
    expect(roamer.moving).toBe(true);
  });

  it("asks the current source of chance each time it chooses", () => {
    const roamer = new Roamer();
    run(roamer, 2);
    const chance = vi.spyOn(Math, "random").mockReturnValue(0.99);
    roamer.wander(["s"]);
    expect(run(roamer, 14)).toEqual([]);
    chance.mockReturnValue(0);
    roamer.wander(["s"]);
    expect(run(roamer, 8)).toMatchObject([{ type: "hit", session: "s" }]);
    chance.mockRestore();
  });

  it("can be picked up, thrown at a wall and still lands", () => {
    const roamer = landed();
    roamer.grab();
    roamer.drag(700, 200, WORLD.floor);
    run(roamer, 0.5);
    expect(roamer).toMatchObject({ mode: "held", x: 700, y: 200 });
    roamer.release();
    run(roamer, 4);
    expect(roamer.mode).toBe("ground");
    expect(roamer.x).toBeGreaterThanOrEqual(20);
    expect(roamer.x).toBeLessThanOrEqual(780);
  });

  it("stays in the bar when carried, thrown up or when the window gets narrower", () => {
    const roamer = new Roamer(() => 0);
    run(roamer, 2, LANE);
    roamer.grab();
    roamer.drag(400, -500, LANE.floor);
    expect(roamer.y).toBe(HEAD_HEIGHT);
    roamer.drag(400, 900, LANE.floor);
    expect(roamer.y).toBe(LANE.floor);
    roamer.drag(420, 0, LANE.floor);
    roamer.release();
    for (let frame = 0; frame < 200; frame += 1) {
      roamer.step(0.016, LANE);
      expect(roamer.y).toBeGreaterThanOrEqual(HEAD_HEIGHT);
      expect(roamer.y).toBeLessThanOrEqual(LANE.floor);
    }
    roamer.step(0.016, { width: 200, floor: LANE.floor });
    expect(roamer.x).toBe(180);
  });

  it("keeps the whip attached to the hand and at full length at most", () => {
    const roamer = landed();
    roamer.send({ ratio: 0.5, strike: true, real: true, session: null });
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
    roamer.send({ ratio: 0.5, strike: true, real: false, session: null });
    roamer.step(0.016, WORLD);
    draw(context, roamer, effects, 2, 800);
    run(roamer, 3);
    draw(context, roamer, effects, 3, 800);
    expect(save).toHaveBeenCalledTimes(4);
    expect(restore).toHaveBeenCalledTimes(4);
    expect(fillText).toHaveBeenCalledWith("GO", expect.any(Number), 0);
  });
});
