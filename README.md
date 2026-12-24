# Whipster

A pixel catgirl with a whip that watches your AI coding agents, answers simple approvals and sends agents back to work when they stop early.

[Polska wersja](README.pl.md)

![The catgirl walks on the desktop and cracks her whip](docs/desktop.png)

![The catgirl walks along the bottom bar and cracks her whip](docs/demo.png)

## Download

Installers are on the [latest release](https://github.com/Tolemak/whipster/releases/latest).

| System | File | State |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<version>-win-x64.exe` | ✅ built and started on Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<version>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ experimental, not tested on a real computer |
| Linux x64 | `Whipster-<version>-linux-x86_64.AppImage` | ⚠️ experimental, not tested on a real computer |

- The installers are not signed, so the system warns you: [what to do on first start](docs/release.md#warnings-on-first-start).
- The hooks that link Whipster to your agents run `node`, so they need Node.js 24 or newer on `PATH`. **Connect** tells you when it is missing.
- Whipster starts with the system and waits in the tray. You can turn both off in **Settings**.

![Whipster asking about a command](docs/approval.png)

## What it does

- Collects sessions from Claude Code, Codex, Grok and OpenCode in one panel.
- Approves listed commands such as `npm test` and `git status`. Everything else waits in the panel for your click, with a system notification when the panel is hidden.
- Cracks the whip when an agent ends its turn with planned steps still open, and sends it back to work. Patrol cracks are only for show.
- In the bottom bar of the panel she drives your agents: each working session and called agent walks there with its project name, a quiet one more slowly, and one waiting for you stands with a question mark.
- Lets the catgirl walk on your desktop if you turn it on in **Settings**. She shows how many approvals wait. Click her to open the panel, or throw her (not on Linux).
- Counts each shift (approvals, cracks, tasks finished after a crack) and flags an agent silent for ten minutes.
- Brings the window of a session to the front (Windows; macOS untested, Linux not supported).

| Tool | Sessions | Approvals | Whip |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | yes | yes | yes |
| Codex | yes | yes | yes |
| Grok | yes | no, Grok has no hook for it | yes |
| OpenCode 1.x | yes | yes | yes |

Only the whip in Claude Code desktop is confirmed live, the rest with simulated events.

## Dashboard, router and usage

The **Dashboard** tab shows what waits for you (approvals and changes to decide), then the sessions at work with the agents they called.

The router, set up in the **Router** tab, passes work between your agents: you make pools, such as tests or reviews, and a free agent with plenty of limit left takes the task, in the background or in its open session. A change that passed its check waits for a decision; one whose check failed or could not run is accepted only with a recorded reason. Details: [router, settings and roles](docs/router.md) and [background commands](docs/runners.md).

The **Usage and results** tab shows what is left of each subscription, an estimated cost at API prices and how the agents did: [usage](docs/usage.md).

## Run from source

You need Node.js 26 or newer.

```sh
npm ci
npm start
```

Open the panel from the tray icon, go to **Settings** and press **Connect** next to a tool. Whipster shows the file it will change and keeps a `.whipster.bak` copy. Codex asks you to trust the new hooks in `/hooks`; Grok runs hooks only in trusted folders. `npm run demo` in a second terminal shows it without any agent.

To remove Whipster, first press **Disconnect** and **Disconnect router** next to each tool, then uninstall the app and delete `~/.whipster`. Otherwise the hooks stay in the tools.

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

A server with no desktop: [run without a window](docs/headless.md).

More: [contributing](CONTRIBUTING.md), [changes](CHANGELOG.md) and [verifying a download](docs/release.md#verify-a-download).

## Safety

- Whipster never moves the mouse or reads the screen. It answers through each tool's hooks, so only the asking session gets the reply.
- Approvals and the whip start enabled for Claude Desktop only. You can enable other tools and limit everything to chosen folders.
- Commands with shell operators, variables, quotes, paths outside the project or names of secret files are never approved automatically. Listed test and lint commands run the project's own code: remove them for projects you do not trust.
- No AI model answers approvals in your sessions. In the Router the lead agent by default decides about finished changes and starts plain check commands without asking. You can take both over in each pool.
- Whipster itself downloads only API prices from [models.dev](https://models.dev). It reads the Claude Code and Codex logs on this computer and keeps only the numbers. Routed tasks go to the agents in the pool. More: [security](SECURITY.md#data-and-network).
- If Whipster is closed or you do not answer within a minute, the tool shows its usual prompt. The whip [knows when to stop](docs/router.md#when-the-whip-stops).

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode.

## License

[MIT](LICENSE)
