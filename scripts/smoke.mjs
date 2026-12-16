import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const WAIT_MS = 60_000;
const [program, ...args] = process.argv.slice(2);
const home = mkdtempSync(join(tmpdir(), "whipster-smoke-"));
const child = spawn(resolve(program), [`--user-data-dir=${join(home, "profile")}`, ...args], {
  env: { ...process.env, WHIPSTER_HOME: home, WHIPSTER_PERSON: home },
  stdio: "inherit",
});
const files = ["bridge.json", "whipster-hook.mjs", "whipster-mcp.mjs"].map((name) => join(home, name));

async function started(deadline) {
  if (files.every((path) => existsSync(path)) || child.exitCode !== null || Date.now() > deadline) {
    return;
  }
  await sleep(250);
  await started(deadline);
}

await started(Date.now() + WAIT_MS);
try {
  const { port } = JSON.parse(readFileSync(files[0], "utf8"));
  const { status } = await fetch(`http://127.0.0.1:${port}/hook/claude`, { method: "POST", body: "{}" });
  await sleep(3000);
  if (status < 400 || child.exitCode !== null) {
    throw new Error(`unexpected state: status ${status}, exit code ${child.exitCode}`);
  }
  console.log(`Whipster started and refuses requests without a token (${status})`);
} finally {
  child.kill();
}
