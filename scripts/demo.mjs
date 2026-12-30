import { fileURLToPath } from "node:url";
import electron from "electron";
import { runInDemo } from "./demo-home.mjs";

process.exitCode = await runInDemo(electron, [fileURLToPath(new URL("capture.mjs", import.meta.url)), ...process.argv.slice(2)]);
