# Run without a window

On a server with no desktop, start Whipster with `--headless`: no tray, no panel and no system notifications, the bridge and the Router keep working. Nobody can click in the panel, so a request that would wait there is denied at once, unless the rules allow it (listed commands, pools that do not ask, remembered checks). In a pool that does not ask and where an agent decides, ordinary checks run, and only [dangerous ones](router.md#check-commands) are refused. The refusal names the word that caused it and says how to correct the check, so the agent can send the task again. Tools whose approvals are off in Whipster still ask in their own window. A finished change in a pool where you decide waits until you do, and there is no panel to do it in, so give such a pool the lead agent as the decider. [Your own command](#notices-through-your-own-command) can tell you what waits. [Tasks saved for later](router.md#tasks-saved-for-later) start only by themselves, so set `routing.expiringHours` before you use them. Set up the Router in `~/.whipster/config.json`.

On Ubuntu 24.04 and newer, install FUSE and the libraries Electron needs before you start Whipster. You need them even on a server without a desktop. Without GTK, the service exits with `error while loading shared libraries: libgtk-3.so.0`.

```sh
sudo apt update
sudo apt install libfuse2t64 libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libnotify4 libxss1 libxtst6 libatspi2.0-0t64 libsecret-1-0
```

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

## Connect the tools

Add `--connect` with the tools to connect: `claude`, `codex`, `grok` or `opencode`, separated by commas.

```sh
./Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
```

This option works like **Connect** and **Connect router** in the panel. It does not ask for confirmation. Whipster adds hooks to settings files such as `~/.claude/settings.json` and `~/.codex/hooks.json`. It keeps your existing settings. Before editing an existing file, it saves a copy next to it with the suffix `.whipster.bak`. For OpenCode, it copies the plugin without making a backup. For Claude and Codex, it runs `claude mcp add` or `codex mcp add`, respectively. Then start a new session in the tool.

- The tools and Node.js 24 or newer must be installed for the same user and be on the `PATH` of their login shell.
- A tool that is already connected is left as it is, so the option can stay in the service.
- If a tool cannot be connected, the reason is in the log and Whipster keeps running. It tries again at the next start. A name it does not know stops the start.
- The option works only with `--headless` and only when Whipster is not running yet.

## Notices through your own command

Whipster can pass each notice to a command of yours, which sends it on, for example to your phone. It works without a window and with one, also when the panel is in front. It is off until you add `notify` to `~/.whipster/config.json`:

```json
{
  "notify": ["/home/me/bin/whipster-notice"]
}
```

The value is a list: the program and its arguments. Whipster runs it without a shell, so pipes and variables belong in a script. On Windows the program has to be an `.exe` or `.com` file. For every notice the command gets one JSON object on its standard input:

```json
{ "title": "Whipster", "text": "shop: Session waiting for you", "kind": "waiting" }
```

An example script that sends the text to an [ntfy](https://ntfy.sh) server:

```sh
#!/bin/sh
jq -r .text | curl -fsS --data-binary @- https://ntfy.example.com/whipster
```

- `text` holds the project, or the name of the tool when the folder is not in a Git repository, and what waits. It never holds the text of a task, a command, a path or notes.
- `kind` is one of `approval`, `waiting`, `limit`, `limit-back`, `error`, `silence`, `change`, `report` and `reminder`. The [guide](guide.md#what-it-does) says when each is sent.
- The command has 10 seconds, then Whipster ends it. One runs at a time and up to 20 notices wait. When there are more, the oldest are dropped.
- When the command ends, Whipster also ends what the script left running in the background, so let the script wait for a program that has to finish, such as a sound player. A program that leaves the process group, for example through `setsid`, stays. On Windows Whipster cannot find such programs after the script has ended, so they keep running: let the script wait for them too.
- A failed notice is not sent again. The log names each cause of a failure once.

## Run as a service

Save this as `~/.config/systemd/user/whipster.service`:

```ini
[Unit]
Description=Whipster

[Service]
ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless --connect claude,codex
Restart=on-failure
RestartSec=10
KillMode=mixed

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

With `KillMode=mixed` only Whipster gets the signal to stop, and it stops its agents itself, so [background tasks go on after a restart](router.md#when-whipster-restarts). Without this line systemd stops the agents at the same moment, and Whipster may take that for their failure. Add it to a service you made earlier.

## The sandbox on Ubuntu

Ubuntu 24.04 and newer, 26.04 included, let a program create user namespaces only when an AppArmor profile allows it. The Chromium sandbox needs them, so without a profile the AppImage adds `--no-sandbox` by itself and runs unprotected. Keep the sandbox on: do not add `--no-sandbox` and do not turn the restriction off for the whole system.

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
