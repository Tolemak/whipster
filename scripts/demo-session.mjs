import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const running = new Map();
const lines = createInterface({ input: process.stdin });

lines.on("line", (line) => {
  const { id, script, args, input, awaitsReply } = JSON.parse(line);
  if (script === undefined) {
    running.get(id)?.kill("SIGKILL");
    return;
  }
  const child = spawn(process.execPath, [script, ...args], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  let output = "";
  running.set(id, child);
  child.stdout.setEncoding("utf8").on("data", (part) => {
    output += part;
    if (awaitsReply && output.includes("\n")) {
      child.stdin.end();
    }
  });
  child.on("close", () => {
    running.delete(id);
    process.stdout.write(`${JSON.stringify({ id, output })}\n`);
  });
  child.stdin.on("error", () => {});
  // The MCP server drops its open calls when its input closes, so it stays open until the answer.
  if (awaitsReply) {
    child.stdin.write(input);
  } else {
    child.stdin.end(input);
  }
});
lines.on("close", () => running.forEach((child) => child.kill("SIGKILL")));
process.stdout.on("error", () => {});
