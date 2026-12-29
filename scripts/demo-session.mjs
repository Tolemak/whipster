import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, script, args, input } = JSON.parse(line);
  const child = spawn(process.execPath, [script, ...args], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (part) => {
    output += part;
  });
  child.on("close", () => process.stdout.write(`${JSON.stringify({ id, output })}\n`));
  child.stdin.end(input);
});
