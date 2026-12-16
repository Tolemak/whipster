import { run, type Run } from "./windows.ts";

const MARK = "__whipster__";

/**
 * Reads PATH the way a terminal sees it. macOS and Linux start apps from the desktop with a short PATH,
 * which hides tools installed by npm or Homebrew.
 */
export async function loginPath(platform: NodeJS.Platform, shell: string | undefined, runner: Run = run): Promise<string | null> {
  if (platform === "win32" || shell === undefined || shell === "") {
    return null;
  }
  try {
    const output = await runner(shell, ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`]);
    return output.split(MARK)[1] || null;
  } catch {
    return null;
  }
}
