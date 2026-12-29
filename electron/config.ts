import { copyFileSync, existsSync, readdirSync, readFileSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";
import { parseRouting, type Routing } from "../src/core/flow.ts";
import type { JsonObject } from "../src/core/json.ts";
import { parseRunners, type Runners } from "../src/core/runners.ts";
import { parseSettings } from "../src/core/settings.ts";
import type { Settings } from "../src/core/types.ts";
import { backup, makePrivateFolder, readJson, writeJson } from "./store.ts";

const SCHEMA = "config.schema.json";
const CHECK_EVERY_MS = 1000;

function readOld(path: string): JsonObject {
  try {
    return readJson(path);
  } catch {
    return {};
  }
}

export class ConfigFile {
  readonly path: string;
  settings: Settings = parseSettings({});
  routing: Routing = parseRouting({});
  commands: Runners = {};
  problem: string | null = null;
  private raw: JsonObject = {};
  private text = "";

  constructor(folder: string, bridge: string, platform = process.platform) {
    this.path = join(folder, "config.json");
    makePrivateFolder(folder, platform);
    copyFileSync(join(bridge, SCHEMA), join(folder, SCHEMA));
    if (existsSync(this.path)) {
      this.load();
      return;
    }
    this.apply({ settings: readOld(join(folder, "settings.json")), routing: readOld(join(folder, "routing.json")) });
    this.save();
  }

  get notify(): unknown {
    return this.raw.notify;
  }

  roles(): ReadonlyMap<string, () => string> | null {
    const folder = this.settings.rolesDir;
    if (folder === undefined) {
      return null;
    }
    const roles = new Map<string, () => string>();
    try {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.isFile() && /^[a-z0-9-]{1,40}\.md$/u.test(entry.name)) {
          roles.set(entry.name.slice(0, -3), () => readFileSync(join(folder, entry.name), "utf8"));
        }
      }
    } catch {
      return roles;
    }
    return roles;
  }

  saveSettings(value: unknown): void {
    this.settings = parseSettings(value);
    this.save();
  }

  saveRouting(value: unknown): void {
    this.routing = parseRouting(value);
    this.save();
  }

  watch(onChange: () => void, interval = CHECK_EVERY_MS): () => void {
    const check = () => {
      if (this.load()) {
        onChange();
      }
    };
    watchFile(this.path, { interval }, check);
    return () => unwatchFile(this.path, check);
  }

  private load(): boolean {
    if (!existsSync(this.path)) {
      return false;
    }
    const text = readFileSync(this.path, "utf8");
    if (text === this.text) {
      return false;
    }
    this.text = text;
    try {
      this.apply(readJson(this.path));
      this.problem = null;
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error);
    }
    return true;
  }

  private apply(raw: JsonObject): void {
    this.raw = raw;
    this.settings = parseSettings(raw.settings);
    this.routing = parseRouting(raw.routing);
    this.commands = parseRunners(raw.commands);
  }

  private save(): void {
    if (this.problem !== null) {
      backup(this.path);
      this.problem = null;
    }
    const { $schema: _schema, settings: _settings, routing: _routing, ...others } = this.raw;
    writeJson(this.path, { $schema: `./${SCHEMA}`, settings: this.settings, routing: this.routing, ...others });
    this.text = readFileSync(this.path, "utf8");
  }
}
