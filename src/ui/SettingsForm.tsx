import { SOURCES, type Settings, type Source, type SourceSettings } from "../core/types.ts";
import { SOURCE_NAMES, type Messages } from "../i18n.ts";

const WHIP_LIMITS = [1, 2, 3, 4, 5];

interface Props {
  readonly settings: Settings;
  readonly text: Messages;
}

function splitLines(value: string): readonly string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function SettingsForm({ settings, text }: Props) {
  const change = (patch: Partial<Settings>) => {
    void window.whipster.saveSettings({ ...settings, ...patch });
  };
  const changeSource = (source: Source, patch: Partial<SourceSettings>) =>
    change({ sources: { ...settings.sources, [source]: { ...settings.sources[source], ...patch } } });
  return (
    <div className="settings">
      <button type="button" title={text.configHint} onClick={() => void window.whipster.openConfig()}>
        {text.openConfig}
      </button>
      <h2>{text.settingsWhip}</h2>
      <table>
        <thead>
          <tr>
            <td />
            <th>{text.approve}</th>
            <th>{text.useWhip}</th>
          </tr>
        </thead>
        <tbody>
          {SOURCES.map((source) => (
            <tr key={source}>
              <th>{SOURCE_NAMES[source]}</th>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${SOURCE_NAMES[source]}: ${text.approve}`}
                  checked={source !== "grok" && settings.sources[source].approve}
                  disabled={source === "grok"}
                  title={source === "grok" ? text.unsupported : undefined}
                  onChange={(event) => changeSource(source, { approve: event.target.checked })}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${SOURCE_NAMES[source]}: ${text.useWhip}`}
                  checked={settings.sources[source].whip}
                  onChange={(event) => changeSource(source, { whip: event.target.checked })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label>
        {text.mode}
        <select
          value={settings.whipMode}
          onChange={(event) => change({ whipMode: event.target.value === "manual" ? "manual" : "auto" })}
        >
          <option value="auto">{text.auto}</option>
          <option value="manual">{text.manual}</option>
        </select>
      </label>
      <label>
        {text.maxWhips}
        <select value={settings.maxWhips} onChange={(event) => change({ maxWhips: Number(event.target.value) })}>
          {WHIP_LIMITS.map((count) => (
            <option key={count}>{count}</option>
          ))}
        </select>
      </label>
      <h2>{text.settingsCat}</h2>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.walking}
          onChange={(event) => change({ walking: event.target.checked })}
        />
        {text.walking}
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.desktop}
          onChange={(event) => change({ desktop: event.target.checked })}
        />
        {text.desktop}
      </label>
      <label className="inline">
        <input type="checkbox" checked={settings.sound} onChange={(event) => change({ sound: event.target.checked })} />
        {text.sound}
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.startAtLogin}
          onChange={(event) => change({ startAtLogin: event.target.checked })}
        />
        {text.startAtLogin}
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.hideAtLogin}
          disabled={!settings.startAtLogin}
          onChange={(event) => change({ hideAtLogin: event.target.checked })}
        />
        {text.hideAtLogin}
      </label>
      <h2>{text.settingsFolders}</h2>
      <label>
        {text.folders}
        <textarea
          key={settings.folders.join("\n")}
          rows={3}
          defaultValue={settings.folders.join("\n")}
          onBlur={(event) => change({ folders: splitLines(event.target.value) })}
        />
      </label>
      <label>
        {text.rules}
        <textarea
          key={settings.rules.join("\n")}
          rows={8}
          defaultValue={settings.rules.join("\n")}
          onBlur={(event) => change({ rules: splitLines(event.target.value) })}
        />
      </label>
      <label>
        {text.ownAgents}
        <textarea
          key={settings.ownAgents.join("\n")}
          rows={4}
          defaultValue={settings.ownAgents.join("\n")}
          onBlur={(event) => change({ ownAgents: splitLines(event.target.value) })}
        />
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={settings.askCommands}
          onChange={(event) => change({ askCommands: event.target.checked })}
        />
        {text.askCommands}
      </label>
      <label>
        {text.checks}
        <textarea
          key={settings.checks.join("\n")}
          rows={3}
          defaultValue={settings.checks.join("\n")}
          onBlur={(event) => change({ checks: splitLines(event.target.value) })}
        />
      </label>
    </div>
  );
}
