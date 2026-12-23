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

## The sandbox on Ubuntu

Ubuntu 24.04 and newer, 26.04 included, let a program create user namespaces only when an AppArmor profile allows it. The Chromium sandbox needs them, so without a profile Whipster may not start. Keep the sandbox on: do not add `--no-sandbox` and do not turn the restriction off for the whole system.

Save this as `/etc/apparmor.d/whipster`. It covers only the file at this path, so change the path if yours is elsewhere:

```apparmor
abi <abi/4.0>,
include <tunables/global>

profile whipster /opt/Whipster.AppImage flags=(unconfined) {
  userns,
}
```

`userns` is the only thing the profile adds, and `flags=(unconfined)` means it does not limit Whipster in any other way. The programs Whipster starts get the same permission. Only root should be able to replace the file, because any program put at this path gets it too:

```sh
sudo chown root:root /opt/Whipster.AppImage
sudo chmod 755 /opt/Whipster.AppImage
sudo apparmor_parser -r /etc/apparmor.d/whipster
systemctl --user restart whipster
```

The system loads the profile again at every start. To check it:

```sh
sysctl kernel.apparmor_restrict_unprivileged_userns
sudo grep '^whipster ' /sys/kernel/security/apparmor/profiles
pgrep -af -- --type=zygote
grep NSpid /proc/PID/status
sudo journalctl -k --grep userns_create
```

- The first command prints `1` when the restriction is on.
- The second prints `whipster (unconfined)` when the profile is loaded.
- The third lists the Chromium helper processes. None may have `--no-sandbox`. Put the number of the one without `--no-zygote-sandbox` in place of `PID`: two or more numbers after `NSpid` mean that the sandbox works.
- The last shows what AppArmor refused. There should be no new lines about Whipster.

If the log says that `libfuse.so.2` is missing, run `sudo apt install libfuse2t64`.
