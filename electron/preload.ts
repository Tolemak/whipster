import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { WhipsterApi } from "../src/ui/api.ts";

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: WhipsterApi = {
  getState: () => ipcRenderer.invoke("get-state"),
  onState: (listener) => subscribe("state", listener),
  decide: (id, choice) => ipcRenderer.invoke("decide", id, choice),
  whip: (sessionId) => ipcRenderer.invoke("whip", sessionId),
  showSession: (sessionId) => ipcRenderer.invoke("show-session", sessionId),
  saveSettings: (settings) => ipcRenderer.invoke("save-settings", settings),
  setConnected: (client, connected) => ipcRenderer.invoke("set-connected", client, connected),
  setRouterConnected: (client, connected) => ipcRenderer.invoke("set-router-connected", client, connected),
  saveRouting: (routing) => ipcRenderer.invoke("save-routing", routing),
  cancelTask: (id: string) => ipcRenderer.invoke("cancel-task", id),
  startSaved: (id, seen) => ipcRenderer.invoke("start-saved", id, seen),
  removeSaved: (id) => ipcRenderer.invoke("remove-saved", id),
  decideChange: (id, verdict, notes, seen) => ipcRenderer.invoke("decide-change", id, verdict, notes, seen),
  openConfig: () => ipcRenderer.invoke("open-config"),
  refreshLimits: () => ipcRenderer.invoke("refresh-limits"),
  getUsage: () => ipcRenderer.invoke("get-usage"),
  openPanel: () => ipcRenderer.invoke("open-panel"),
  catchMouse: (caught) => ipcRenderer.invoke("catch-mouse", caught),
};

contextBridge.exposeInMainWorld("whipster", api);

window.addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement;
  const update = () => ipcRenderer.send("language", root.lang);
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ["lang"] });
  update();
});
