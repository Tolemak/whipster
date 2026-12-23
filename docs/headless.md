# Run without a window

On a server with no desktop, start Whipster with `--headless`: no tray, no panel and no notifications, the bridge and the Router keep working. Nobody can click in the panel, so a request that would wait there is denied at once, unless the rules allow it (listed commands, pools that do not ask, remembered checks). Tools whose approvals are off in Whipster still ask in their own window. A pool where you decide about finished changes waits for you forever, so give it the lead agent as the decider. Set up the Router in `~/.whipster/config.json`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

## Connect the tools

Add `--connect` with the tools to connect: `claude`, `codex`, `grok` or `opencode`, separated by commas.

```sh
./Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
```

It does what **Connect** and **Connect router** do in the panel, without asking: it adds Whipster's hooks to the settings of each tool, such as `~/.claude/settings.json` and `~/.codex/hooks.json`, and runs `claude mcp add` or `codex mcp add`. Settings that were there before are kept, with a copy in a `.whipster.bak` file next to them. Then start a new session in the tool.

- The tools and Node.js 24 or newer must be installed for the same user and be on the `PATH` of their login shell.
- A tool that is already connected is left as it is, so the option can stay in the service.
- If a tool cannot be connected, the reason is in the log and Whipster keeps running. It tries again at the next start. A name it does not know stops the start.
- The option works only with `--headless` and only when Whipster is not running yet.

## Run as a service

Save this as `~/.config/systemd/user/whipster.service`:

```ini
[Unit]
Description=Whipster

[Service]
ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now whipster
loginctl enable-linger
journalctl --user -u whipster
```

`enable-linger` keeps the service running when you are not logged in. The last command shows the log.
