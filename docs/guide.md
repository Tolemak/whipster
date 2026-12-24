# Guide

[Polska wersja](guide.pl.md) · [↑ README](../README.md)

## First start

- The installers are not signed, so the system warns you: [what to do on first start](release.md#warnings-on-first-start).
- The hooks that link Whipster to your agents run `node`, so they need Node.js 24 or newer on `PATH`. **Connect** tells you when it is missing.
- Whipster starts with the system and waits in the tray. You can turn both off in **Settings**.

Open the panel from the tray icon and press **Connect** next to a tool. Whipster shows the file it will change and keeps a `.whipster.bak` copy. Codex asks you to trust the new hooks in `/hooks`; Grok runs hooks only in trusted folders. `npm run demo` in a second terminal shows it without any agent. Approvals and the whip are on only for Claude Desktop until you turn on other tools.

## What it does

- Collects sessions from Claude Code, Codex, Grok and OpenCode in one panel.
- Approves listed commands such as `npm test` and `git status`, and reads inside the project. Other requests wait in the panel for your click, with a system notification when the panel is hidden.
- Cracks the whip when an agent ends its turn with planned steps still open, and sends it back to work. Patrol cracks are only for show.
- Lets the catgirl walk on your desktop if you turn it on in **Settings**. She shows how many approvals wait. Click her to open the panel, or throw her (Windows; macOS untested, not on Linux).
- Counts each shift (approvals, cracks, tasks finished after a crack) and flags an agent silent for ten minutes.
- Brings the window of a session to the front (Windows; macOS untested, Linux not supported).

![Whipster asking about a command](approval.png)

![The catgirl walks on the desktop and cracks her whip](desktop.png)

| Tool | Sessions | Approvals | Whip |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | yes | yes | yes |
| Codex | yes | yes | yes |
| Grok | yes | no, Grok has no hook for it | yes |
| OpenCode 1.x | yes | yes | yes |

Only the whip in Claude Code desktop is confirmed live, the rest with simulated events.

## Router and usage

The **Router** tab passes work between your agents: you make pools, such as tests or reviews, and a free agent with plenty of limit left takes the task, in the background or in its open session. Details: [router, settings and roles](router.md) and [background commands](runners.md).

The **Usage** tab shows what is left of each subscription and an estimated cost at API prices: [usage](usage.md).

## Safety

- Whipster never moves the mouse or reads the screen. It answers through each tool's hooks, so only the asking session gets the reply.
- Approvals and the whip start enabled for Claude Desktop only. You can enable other tools and limit everything to chosen folders.
- Commands with shell operators, variables, quotes, paths outside the project or names of secret files are never approved automatically. Listed test and lint commands run the project's own code: remove them for projects you do not trust.
- No AI model answers approvals in your sessions. In the Router the lead agent by default decides about finished changes and starts plain check commands without asking. You can take both over in each pool.
- Whipster itself downloads only API prices from [models.dev](https://models.dev). It reads the Claude Code and Codex logs on this computer and keeps only the numbers. Routed tasks go to the agents in the pool. More: [security](../SECURITY.md#data-and-network).
- If Whipster is closed or you do not answer within a minute, the tool shows its usual prompt. The whip [knows when to stop](router.md#when-the-whip-stops).

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode.

## Remove

To remove Whipster, first press **Disconnect** and **Disconnect router** next to each tool, then uninstall the app and delete `~/.whipster`. Otherwise the hooks stay in the tools.
