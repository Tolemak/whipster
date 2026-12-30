import { app } from "electron";

/**
 * Loading `main.ts` already reads and writes the state in `~/.whipster`, so only the holder of the lock may load it.
 * This file imports no module of the app statically: a shared one would land in this chunk, and `main.ts` would wait for it forever.
 */
if (app.requestSingleInstanceLock()) {
  await import("./main.ts");
} else {
  const { runsHeadless } = await import("./autostart.ts");
  if (runsHeadless(process.argv)) {
    console.error("Whipster is already running for this user, so this start did nothing.");
  }
  app.quit();
}
