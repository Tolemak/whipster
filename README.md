# Whipster

A pixel catgirl with a whip that lives in the Whipster window, watches your AI coding agents, answers simple approvals and pushes agents on when they stop early. For people who run several agents at once.

[Polska wersja](README.pl.md)

![The catgirl runs across session cards and cracks her whip](docs/demo.png)

## Download

Installers are on the [latest release](https://github.com/Tolemak/whipster/releases/latest).

| System | File | State |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<version>-win-x64.exe` | ✅ built and started on Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<version>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ experimental, not tested on a real computer |
| Linux x64 | `Whipster-<version>-linux-x86_64.AppImage` | ⚠️ experimental, not tested on a real computer |

- The installers are not signed, so the system warns you. Windows: **More info**, then **Run anyway**. macOS: open the app once, then **System Settings → Privacy & Security → Open Anyway**. Linux: `chmod +x` the AppImage and run it.
- The hooks that link Whipster to your agents run `node`, so they need Node.js 24 or newer on `PATH`. **Connect** tells you when it is missing.
- Whipster starts with the system and waits in the tray. You can turn both off in **Settings**.

![Whipster asking about a command](docs/approval.png)

## What it does

- Collects sessions from Claude Code, Codex, Grok and OpenCode in one panel.
- Approves listed commands such as `npm test` and `git status`. Everything else waits in the panel for your click, with a system notification when the panel is hidden.
- Cracks the whip when an agent ends its turn with planned steps still open, and sends it back to work. Patrol cracks are only for show.
- Counts each shift (approvals, cracks, tasks finished after a crack) and flags an agent silent for ten minutes.
- Brings the window of a session to the front (Windows; macOS untested, Linux not supported).

| Tool | Sessions | Approvals | Whip |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | yes | yes | yes |
| Codex | yes | yes | yes |
| Grok | yes | no, Grok has no hook for it | yes |
| OpenCode 1.x | yes | yes | yes |

The whip is confirmed in a live Claude Code desktop session, the rest with simulated events.

## Router and usage

The **Router** tab passes work between your agents: you make pools, such as tests or reviews, and a free agent with plenty of limit left takes the task, in the background or in its open session. Agents reach it over MCP. Details: [router and settings](docs/router.md) and [background commands](docs/runners.md). Agents can take a [role](docs/router.md#roles-and-task-ratings) from a local folder.

The **Usage** tab shows what is left of each subscription and an estimated cost at API prices: [usage](docs/usage.md).

## Run from source

```sh
npm ci
npm start
```

Open the panel from the tray icon and press **Connect** next to a tool. Whipster shows the file it will change and keeps a `.whipster.bak` copy. Codex asks you to trust the new hooks in `/hooks`; Grok runs hooks only in trusted folders. `npm run demo` in a second terminal shows it without any agent.

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

## Run without a window

On a server with no desktop, start Whipster with `--headless`: no tray, no panel and no notifications, the bridge and the Router keep working. On Linux it also switches Electron to its headless platform, so it needs no display. Nobody can click in the panel, so a request that would wait there is denied at once, unless the rules allow it (listed commands, pools that do not ask, remembered checks). Tools whose approvals are off in Whipster still ask in their own window. A pool where you decide about finished changes waits for you forever, so give it the lead agent as the decider. Connect the tools and set up the Router beforehand, in the panel or in `~/.whipster`.

```sh
./Whipster.AppImage --headless --ozone-platform=headless
```

As a user service: `ExecStart=/opt/Whipster.AppImage --headless --ozone-platform=headless` with `Restart=on-failure` in `~/.config/systemd/user/whipster.service`, then `loginctl enable-linger` for that user.

## Safety

- Whipster never moves the mouse or reads the screen. It answers through each tool's own hooks, so a reply reaches only the session that asked.
- Approvals and the whip start enabled for Claude Desktop only. You can enable other tools and limit everything to chosen folders.
- Commands with shell operators, variables, quotes, paths outside the project or names of secret files are never approved automatically. Listed test and lint commands run the project's own code: remove them for projects you do not trust.
- No AI model answers approvals in your sessions. In the Router the lead agent by default decides about finished changes and starts plain check commands without asking. You can take both over in each pool.
- Network: Whipster downloads API prices from [models.dev](https://models.dev) once a day. It asks the agent tools for their limits every 5 minutes and never reads your passwords or tokens. The list of running processes is read only on this computer. Routed tasks go to the agents in the pool and are kept in `~/.whipster/tasks.json`.
- If Whipster is closed or you do not answer within a minute, the tool shows its usual prompt. The whip stops after three uses per prompt, at a question, in plan mode and during background work.

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode.

## License

[MIT](LICENSE)
