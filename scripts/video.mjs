import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { frameName } from "./demo-player.mjs";
import { FRAME_MS } from "./demo-scenario.mjs";

const release = fileURLToPath(new URL("../release", import.meta.url));

export function videoArguments(frames, output) {
  return [
    "-y", "-framerate", String(1000 / FRAME_MS), "-i", join(frames, "frame-%05d.png"),
    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-movflags", "+faststart", output,
  ];
}

export function makeVideo({ frames, output, program = "ffmpeg", args = videoArguments(frames, output) }) {
  if (!existsSync(join(frames, frameName(0)))) {
    throw new Error(`There are no frames in ${frames}. Record them first with: npm run capture`);
  }
  const { error, status } = spawnSync(program, args, { stdio: "inherit", windowsHide: true });
  if (error?.code === "ENOENT") {
    throw new Error(`ffmpeg was not found. Install it from https://ffmpeg.org/download.html, put it on PATH and run again: npm run video. The frames stay in ${frames}`);
  }
  if (error !== undefined || status !== 0) {
    throw new Error(`ffmpeg did not make the video: ${error?.message ?? `exit code ${status}`}`);
  }
  return output;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${makeVideo({ frames: join(release, "demo-frames"), output: join(release, "demo.mp4") })}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
