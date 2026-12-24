# Whipster

A pixel catgirl with a whip for people who run AI coding agents. It shows the sessions of Claude Code, Codex, Grok and OpenCode in one panel, approves listed commands for you and sends an agent back to work when it stops with planned steps still open.

[Polska wersja](README.pl.md)

![The catgirl runs across session cards and cracks her whip](docs/demo.png)

## Install

Installers are published on the [releases page](https://github.com/Tolemak/whipster/releases). If it shows no release yet, run from source.

| System | File | State |
| --- | --- | --- |
| Windows 10/11 x64 | `Whipster-<version>-win-x64.exe` | ✅ built and started on Windows 11 |
| macOS, Apple silicon / Intel | `Whipster-<version>-mac-arm64.dmg` / `-mac-x64.dmg` | ⚠️ experimental, not tested on a real computer |
| Linux x64 | `Whipster-<version>-linux-x86_64.AppImage` | ⚠️ experimental: runs [without a window](docs/headless.md) on Ubuntu 26.04, the panel is not tested |

The installers are not signed: see [what to do on first start](docs/release.md#warnings-on-first-start). The hooks need Node.js 24 or newer on `PATH`. To run from source you need Node.js 26 or newer:

```sh
npm ci
npm start
```

Then press **Connect** next to a tool in the panel: [first start](docs/guide.md#first-start).

## What it does

- Shows the sessions of your agents in one panel.
- Approves listed commands and reads inside the project. Other requests wait for your click. Grok has no approvals.
- Sends an agent back to work when it ends its turn with planned steps still open.
- Passes tasks between agents and shows the limit left in your subscriptions.

Approvals and the whip start on for Claude Desktop only. Only the whip in Claude Code desktop is confirmed live, the rest with simulated events.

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
