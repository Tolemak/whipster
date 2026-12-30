import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "./notices.ts";
import { killNow, Notifier, QUEUE_LIMIT, type NotifierOptions } from "./notify.ts";
import { makeHome, removeHome } from "./test-home.ts";

const WAIT = { timeout: 30_000, interval: 20 };
const SAVE = `
const fs = require("node:fs");
const [folder, ...rest] = process.argv.slice(1);
const input = fs.readFileSync(0, "utf8");
fs.writeFileSync(folder + "/" + JSON.parse(input).text + ".json", JSON.stringify({ input, rest, run: process.env.WHIPSTER_RUN }));
`;
const HOLD = `
const fs = require("node:fs");
const folder = process.argv[1];
fs.appendFileSync(folder + "/started", "x");
const timer = setInterval(() => {
  if (fs.existsSync(folder + "/go")) {
    clearInterval(timer);
    fs.appendFileSync(folder + "/ended", "x");
  }
}, 20);
`;
const STUBBORN = `
process.on("SIGTERM", () => {});
require("node:fs").writeFileSync(process.argv[1] + "/pid", String(process.pid));
setInterval(() => {}, 1000);
`;
const QUIT = `
import { existsSync, readFileSync } from "node:fs";
const [module, folder, script] = process.argv.slice(1);
const { Notifier } = await import(module);
const notifier = new Notifier({ command: () => [process.execPath, "-e", script, folder], folder, log: console.error });
notifier.send([{ title: "Whipster", text: "one", kind: "waiting" }]);
setInterval(() => {
  if (existsSync(folder + "/pid") && readFileSync(folder + "/pid", "utf8") !== "") {
    notifier.stop();
    process.exit();
  }
}, 20);
`;

let home: string;
let command: unknown;
let notifier: Notifier;
const log = vi.fn<(line: string) => void>();
const message = (text: string): Message => ({ title: "Whipster", text, kind: "waiting" });
const node = (script: string, ...args: string[]) => [process.execPath, "-e", script, home, ...args];
const marks = (name: string) => (existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8").length : 0);
const make = (more: Partial<NotifierOptions> = {}) => new Notifier({ command: () => command, folder: home, log, ...more });
const stubbornPid = () => Number(marks("pid") === 0 ? 0 : readFileSync(join(home, "pid"), "utf8"));
const isAlive = (pid: number) => {
  try {
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
};
const endStubborn = () => {
  if (isAlive(stubbornPid())) {
    process.kill(stubbornPid(), "SIGKILL");
  }
};

beforeEach(() => {
  home = makeHome("notify");
  command = undefined;
  log.mockReset();
  notifier = make();
});

afterEach(async () => {
  notifier.stop();
  endStubborn();
  await removeHome(home);
});

it("gives the command one JSON object per event and passes its arguments without a shell", async () => {
  command = node(SAVE, "$HOME && echo", "");
  notifier.send([message("one"), message("two")]);
  notifier.send([message("three")]);
  await vi.waitFor(() => expect(readdirSync(home).toSorted()).toEqual(["one.json", "three.json", "two.json"]), WAIT);
  await vi.waitFor(() => {
    const { input, rest, run } = JSON.parse(readFileSync(join(home, "three.json"), "utf8")) as { input: string; rest: string[]; run: string };
    expect(JSON.parse(input)).toEqual({ title: "Whipster", text: "three", kind: "waiting" });
    expect(rest).toEqual(["$HOME && echo", ""]);
    expect(run).toBe("1");
  }, WAIT);
  expect(log).not.toHaveBeenCalled();
});

it.each([[undefined], [null], [[]]])("does nothing when the command is %j", (off) => {
  command = off;
  notifier.send([message("one")]);
  expect(log).not.toHaveBeenCalled();
});

it.each([["curl example.com"], [["curl", 1]], [[""]], [{}]])("refuses %j, which is not a list of texts, and says so once", (wrong) => {
  command = wrong;
  notifier.send([message("one")]);
  notifier.send([message("two")]);
  expect(log.mock.calls).toEqual([[expect.stringContaining("list")]]);
});

it("runs one command at a time and drops the oldest notices of a full queue", async () => {
  command = node(HOLD);
  notifier.send([message("first")]);
  await vi.waitFor(() => expect(marks("started")).toBe(1), WAIT);
  command = node(SAVE);
  notifier.send(Array.from({ length: QUEUE_LIMIT + 2 }, (_value, index) => message(`n${index}`)));
  expect(log.mock.calls).toEqual([[expect.stringContaining("dropped")]]);
  expect(readdirSync(home)).toEqual(["started"]);
  writeFileSync(join(home, "go"), "");
  await vi.waitFor(() => expect(existsSync(join(home, `n${QUEUE_LIMIT + 1}.json`))).toBe(true), WAIT);
  expect(marks("ended")).toBe(1);
  expect(["n0.json", "n1.json", "n2.json"].map((name) => existsSync(join(home, name)))).toEqual([false, false, true]);
  expect(readdirSync(home).filter((name) => name.endsWith(".json"))).toHaveLength(QUEUE_LIMIT);
});

it("logs each cause of a failure once, without the arguments, and goes on", async () => {
  const exit = "process.exit(Number(process.argv[2]))";
  command = node(exit, "3", "secret-token");
  notifier.send([message("one"), message("two")]);
  await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(1), WAIT);
  expect(log.mock.calls[0]?.[0]).toContain("exit code 3");
  command = node(SAVE);
  notifier.send([message("three")]);
  await vi.waitFor(() => expect(existsSync(join(home, "three.json"))).toBe(true), WAIT);
  command = node(exit, "4", "secret-token");
  notifier.send([message("four")]);
  await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(2), WAIT);
  expect(log.mock.calls[1]?.[0]).toContain("exit code 4");
  expect(log.mock.calls.join("\n")).not.toContain("secret-token");
});

it.each([
  ["is missing", "whipster-no-such-program", "ENOENT"],
  ["has an impossible name", "bad\0name", "ERR_INVALID_ARG_VALUE"],
])("survives a program that %s", async (_name, program, cause) => {
  command = [program, "secret-token"];
  notifier.send([message("one"), message("two")]);
  await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(1), WAIT);
  command = node(SAVE);
  notifier.send([message("three")]);
  await vi.waitFor(() => expect(existsSync(join(home, "three.json"))).toBe(true), WAIT);
  expect(log.mock.calls).toEqual([[expect.stringContaining(cause)]]);
  expect(log.mock.calls.join("\n")).not.toContain("secret-token");
});

it("survives a command that ends without reading its input", async () => {
  command = node("process.stdin.destroy(); require('node:fs').writeFileSync(process.argv[1] + '/done', '')");
  notifier.send([message("x".repeat(500_000))]);
  await vi.waitFor(() => expect(existsSync(join(home, "done"))).toBe(true), WAIT);
  command = node(SAVE);
  notifier.send([message("next")]);
  await vi.waitFor(() => expect(existsSync(join(home, "next.json"))).toBe(true), WAIT);
  expect(log).not.toHaveBeenCalled();
});

it("stops a command at the time limit and then runs the next one", async () => {
  notifier = make({ limitMs: 1500 });
  command = node(HOLD);
  notifier.send([message("stuck")]);
  await vi.waitFor(() => expect(marks("started")).toBe(1), WAIT);
  command = node("require('node:fs').writeFileSync(process.argv[1] + '/next', '')");
  notifier.send([message("next")]);
  await vi.waitFor(() => expect(existsSync(join(home, "next"))).toBe(true), WAIT);
  expect(log.mock.calls).toEqual([[expect.stringContaining("time limit")]]);
  expect(marks("ended")).toBe(0);
});

it("drops what waits once the command is turned off or the app quits", async () => {
  command = node(HOLD);
  notifier.send([message("one"), message("two")]);
  await vi.waitFor(() => expect(marks("started")).toBe(1), WAIT);
  command = undefined;
  writeFileSync(join(home, "go"), "");
  await vi.waitFor(() => expect(marks("ended")).toBe(1), WAIT);
  command = node(SAVE);
  await vi.waitFor(() => {
    notifier.send([message("three")]);
    expect(existsSync(join(home, "three.json"))).toBe(true);
  }, WAIT);
  expect(marks("started")).toBe(1);
  notifier.stop();
  notifier.send([message("late")]);
  expect(existsSync(join(home, "late.json"))).toBe(false);
  expect(log).not.toHaveBeenCalled();
});

it("leaves no command behind when the app ends right after it stops the notifier", async () => {
  const module = new URL("notify.ts", import.meta.url).href;
  const app = spawnSync(process.execPath, ["--input-type=module", "-e", QUIT, module, home, STUBBORN], { encoding: "utf8", timeout: WAIT.timeout });
  expect(app).toMatchObject({ status: 0 });
  expect(stubbornPid()).toBeGreaterThan(0);
  await vi.waitFor(() => expect(isAlive(stubbornPid())).toBe(false), { timeout: 5000, interval: 20 });
});

it("goes on when a command outlives its kill, and its late end changes nothing", async () => {
  const kill = vi.fn<NonNullable<NotifierOptions["kill"]>>();
  notifier = make({ limitMs: 1500, kill });
  command = node(HOLD);
  notifier.send([message("stuck")]);
  await vi.waitFor(() => expect(marks("started")).toBe(1), WAIT);
  command = node(HOLD.replaceAll('"/', '"/second-'));
  notifier.send([message("second"), message("third")]);
  await vi.waitFor(() => expect(marks("second-started")).toBe(1), WAIT);
  command = node(SAVE);
  const hasEnded = new Promise((resolve) => {
    kill.mock.calls[0]?.[0].once("exit", resolve);
  });
  writeFileSync(join(home, "go"), "");
  await hasEnded;
  expect(notifier).toMatchObject({ isBusy: true, queue: [message("third")] });
  expect(log.mock.calls).toEqual([[expect.stringContaining("time limit")]]);
  writeFileSync(join(home, "second-go"), "");
  await vi.waitFor(() => expect(existsSync(join(home, "third.json"))).toBe(true), WAIT);
  expect(log).toHaveBeenCalledTimes(1);
});

it.each(["win32", "linux"] as const)("runs the next command after a stubborn one was killed the way of %s, even where that way fails", async (platform) => {
  notifier = make({ limitMs: 1500, kill: (child) => killNow(child, platform) });
  command = node(STUBBORN);
  notifier.send([message("stuck")]);
  await vi.waitFor(() => expect(stubbornPid()).toBeGreaterThan(0), WAIT);
  command = node(SAVE);
  notifier.send([message("next")]);
  await vi.waitFor(() => expect(existsSync(join(home, "next.json"))).toBe(true), WAIT);
  expect(isAlive(stubbornPid())).toBe((platform === "win32") !== (process.platform === "win32"));
  expect(log.mock.calls).toEqual([[expect.stringContaining("time limit")]]);
});

it("ends what a command left running in the background, outside Windows", async () => {
  const left = `require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }).on("spawn", function () {
    require("node:fs").writeFileSync(process.argv[1] + "/pid", String(this.pid));
    this.unref();
  });`;
  command = node(left);
  notifier.send([message("one")]);
  await vi.waitFor(() => expect(stubbornPid()).toBeGreaterThan(0), WAIT);
  await vi.waitFor(() => expect(notifier).toMatchObject({ isBusy: false }), WAIT);
  await vi.waitFor(() => expect(isAlive(stubbornPid())).toBe(process.platform === "win32"), { timeout: 5000, interval: 20 });
});
