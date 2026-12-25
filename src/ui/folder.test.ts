import { expect, it } from "vitest";
import { projectName } from "./folder.ts";

it.each([
  ["C:\\work\\shop", "shop"],
  ["/src/shop/", "shop"],
  ["/tmp/shop/whipster-d17db358/worktree", "shop"],
  ["/src/shop/worktrees/Repo", "shop"],
  ["/src/whipster-panel", "whipster-panel"],
  ["C:/repo", "repo"],
  ["", ""],
])("shows %j as %j while the repository is unknown", (cwd, name) => {
  expect(projectName({ cwd })).toBe(name);
});

it("shows the repository when it is known", () => {
  expect(projectName({ cwd: "/tmp/copy", project: "shop" })).toBe("shop");
});
