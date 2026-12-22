import { BrowserWindow, screen, type WebContents } from "electron";

const STRIP_HEIGHT = 420;

export class CatWindow {
  private window: BrowserWindow | null = null;
  private readonly preload: string;
  private readonly page: string;

  constructor(preload: string, page: string) {
    this.preload = preload;
    this.page = page;
    for (const event of ["display-metrics-changed", "display-added", "display-removed"] as const) {
      screen.on(event as "display-added", () => this.place());
    }
  }

  sync(wanted: boolean): void {
    if (wanted && this.window === null) {
      this.open();
    } else if (!wanted) {
      this.window?.destroy();
      this.window = null;
    }
  }

  catchMouse(sender: WebContents, caught: boolean): void {
    if (this.window?.webContents === sender) {
      this.window.setIgnoreMouseEvents(!caught, { forward: true });
    }
  }

  private open(): void {
    const created = new BrowserWindow({
      ...this.bounds(),
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      show: false,
      title: "Whipster",
      webPreferences: {
        preload: this.preload,
        backgroundThrottling: false,
        autoplayPolicy: "no-user-gesture-required",
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    created.setIgnoreMouseEvents(true, { forward: true });
    created.setAlwaysOnTop(true, "floating");
    created.once("ready-to-show", () => created.showInactive());
    created.on("closed", () => {
      if (this.window === created) {
        this.window = null;
      }
    });
    void created.loadFile(this.page);
    this.window = created;
  }

  private place(): void {
    this.window?.setBounds(this.bounds());
  }

  private bounds(): Electron.Rectangle {
    const { workArea } = screen.getPrimaryDisplay();
    const height = Math.min(STRIP_HEIGHT, workArea.height);
    return { x: workArea.x, y: workArea.y + workArea.height - height, width: workArea.width, height };
  }
}
