import { BrowserWindow, screen } from "electron";
import type { PetPose } from "../src/ui/api.ts";

const SMALL = { width: 200, height: 180 };
const LARGE = { width: 360, height: 450 };
const STEP = 2;
const TICK_MS = 40;

export class PetWindow {
  readonly window: BrowserWindow;
  private x: number;
  private direction = 1;
  private moving = false;
  private expanded = false;
  private sent = "";

  constructor(preload: string, page: string) {
    const { workArea } = screen.getPrimaryDisplay();
    this.x = workArea.x + Math.round(workArea.width / 2);
    this.window = new BrowserWindow({
      ...SMALL,
      transparent: true,
      frame: false,
      resizable: false,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      show: false,
      title: "Whipster",
      webPreferences: { preload, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
    });
    this.window.setAlwaysOnTop(true, "floating");
    void this.window.loadFile(page);
    this.window.webContents.on("did-finish-load", () => {
      this.sent = "";
      this.place();
      this.window.showInactive();
    });
    const timer = setInterval(() => this.tick(), TICK_MS);
    this.window.on("closed", () => clearInterval(timer));
  }

  update(moving: boolean, expanded: boolean): void {
    this.moving = moving && !expanded;
    if (expanded !== this.expanded) {
      this.expanded = expanded;
      this.place();
    }
    this.sendPose();
  }

  private tick(): void {
    if (!this.moving || this.window.isDestroyed()) {
      return;
    }
    const { workArea } = screen.getPrimaryDisplay();
    const last = workArea.x + workArea.width - SMALL.width;
    this.x += STEP * this.direction;
    if (this.x >= last || this.x <= workArea.x) {
      this.direction = this.x >= last ? -1 : 1;
    }
    this.place();
    this.sendPose();
  }

  private place(): void {
    if (this.window.isDestroyed()) {
      return;
    }
    const { workArea } = screen.getPrimaryDisplay();
    const size = this.expanded ? LARGE : SMALL;
    const center = this.x + SMALL.width / 2;
    const left = Math.min(Math.max(center - size.width / 2, workArea.x), workArea.x + workArea.width - size.width);
    this.window.setBounds({ ...size, x: Math.round(left), y: workArea.y + workArea.height - size.height });
  }

  private sendPose(): void {
    const pose: PetPose = { moving: this.moving, facing: this.direction === 1 ? "right" : "left" };
    const key = JSON.stringify(pose);
    if (key !== this.sent && !this.window.isDestroyed()) {
      this.sent = key;
      this.window.webContents.send("pose", pose);
    }
  }
}
