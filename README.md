# Whipster

[![CI](https://github.com/Tolemak/whipster/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tolemak/whipster/actions/workflows/ci.yml) [![Latest release](https://img.shields.io/github/v/release/Tolemak/whipster)](https://github.com/Tolemak/whipster/releases/latest)

[Polska wersja](README.pl.md)

When several AI coding agents run at once, it is easy to miss the one that stopped to ask you something. Whipster shows your Claude Code, Codex, Grok and OpenCode sessions in one panel: which one works and which one waits for you.

It can also approve listed commands and send an agent back to work when it stops with planned steps still open. That second part is the whip, and a pixel catgirl cracks it.

![The Dashboard tab: a command waits for Allow or Deny, below it one session waits for you and one works](docs/approval.png)

The Dashboard tab with sample data. There is also a [short video](docs/demo.mp4) of an early version, from before 0.1.0.

## Install

You need **Node.js 24+ on `PATH`**, also with an installer: the hooks that link Whipster to your agents run on it.

Download the file for your system from the [latest release](https://github.com/Tolemak/whipster/releases/latest):

| System | File | State |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<version>-win-x64.exe` | ✅ built and started on Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<version>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ experimental, not tested on a real computer |
| Linux x64 | `Whipster-<version>-linux-x86_64.AppImage` | ⚠️ experimental: runs [without a window](docs/headless.md) on Ubuntu 26.04, the panel is not tested |

The installers are not signed: see [what to do on first start](docs/release.md#warnings-on-first-start).

To run from source you need Node.js 26 or newer:

```sh
npm ci
npm start
```

## First session

1. Start Whipster. The panel opens by itself. After a start with the system it waits in the tray: click its icon.
2. In **Settings**, under **Connections**, press **Connect** next to your tool and confirm.
3. Start a new session in that tool and send it a prompt. Codex asks you to trust the new hooks in `/hooks`; Grok runs hooks only in trusted folders.
4. Open **Dashboard**. The session is under **At work** until its turn ends.

Approvals and the whip start on only for Claude Desktop. For other tools, the Claude Code CLI included, tick **Handle approvals** and **Use the whip** in **Settings**, under **Approvals and whip**. Grok has no approvals.

To try it without an agent you need the sources: run `npm ci` and `npm run demo`. It plays 60 seconds with made-up agents in a temporary folder.

## What it does

- Shows the sessions of your agents in one panel.
- Approves listed commands and reads inside the project. Other requests wait for your click.
- Sends an agent back to work when it ends its turn with planned steps still open.
- Passes tasks between agents and shows the limit left in your subscriptions.

Tried with real tools so far:

- Claude Code passed a task to Codex in the background, with approval, a separate worktree, the check and the report.
- The whip sent a real Claude Code session in the desktop app back to work.
- Whipster ran without a window on Ubuntu 26.04, with Claude Code and Codex as background workers.
- A task went to an open session with a real Claude Code and a simulated Codex.

Grok and OpenCode have not been tried as background workers yet. Everything else was tested with simulated events.

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode. Background tasks run your own agent tools under your own login and count against your limits there. Check your provider's terms for automated use.

## How it is built

TypeScript, with Electron for the app and React for the panel. `npm test` fails when coverage of lines, functions, branches or statements drops below 80%; a few files that start the app and its windows are not counted. What Whipster trusts and what stays open is in the [threat model](SECURITY.md#threat-model).

## Documentation

| Page | What is in it |
| --- | --- |
| [Guide](docs/guide.md) | first start, features, supported tools, safety, removal |
| [Router and settings](docs/router.md) | pools, config file, roles, when the whip stops |
| [Background commands](docs/runners.md) | your own commands for agents |
| [Usage](docs/usage.md) | limits and estimated cost |
| [Run without a window](docs/headless.md) | a server with no desktop |
| [Security](SECURITY.md) | threat model, data and network |
| [Release](docs/release.md) | first start warnings, verifying a download |
| [Contributing](CONTRIBUTING.md) | setup, checks, tests |
| [Changes](CHANGELOG.md) | what changed |

## License

[MIT](LICENSE)
