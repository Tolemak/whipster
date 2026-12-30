# Guide

[Polska wersja](guide.pl.md) · [↑ README](../README.md)

## First start

- The installers are not signed, so the system warns you: [what to do on first start](release.md#warnings-on-first-start).
- The hooks that link Whipster to your agents run `node`, so they need Node.js 24 or newer on `PATH`. **Connect** tells you when it is missing.
- Whipster starts with the system and waits in the tray. You can turn both off in **Settings**.

1. Start Whipster. The panel opens by itself. When Whipster started with the system, click its tray icon.
2. In **Settings**, under **Connections**, press **Connect** next to a tool. Whipster shows the file it will change and asks you to confirm. It keeps a `.whipster.bak` copy of an existing file; for OpenCode it adds its own plugin file, without a copy.
3. Start a new session in the tool and send it a prompt. Codex asks you to trust the new hooks in `/hooks`; Grok runs hooks only in trusted folders.
4. Open **Dashboard**. The session is under **At work** until its turn ends, then under **Finished sessions**.
5. Approvals and the whip start on only for Claude Desktop. For other tools, tick **Handle approvals** and **Use the whip** in **Settings**, under **Approvals and whip**. Grok has no approvals.

To see it without any agent, run `npm ci` and `npm run demo`. It plays 60 seconds with made-up agents in a temporary folder and leaves your settings alone. You need the [sources](../README.md#install) for this; the installer does not include it.

## What it does

- Collects sessions from Claude Code, Codex, Grok and OpenCode in one panel.
- Approves listed commands such as `npm test` and `git status`, and reads inside the project. Other requests wait in the panel for your click, with a system notification when the panel is hidden. When the panel is in the background, Whipster also sends one notification per change awaiting your decision, waiting session, exhausted limit, session error or unread report left with an idle lead. Existing events stay silent at startup.
  - One more notification comes when a session at work has been silent for 10 minutes, and one reminder when a session or a change has waited for you for 15 minutes. New activity in the session starts both counts again; for a session, time the computer slept does not count. A session stopped by its limit does not count as silent and gets its reminder only 15 minutes after the limit is back.
  - [Your own command](headless.md#notices-through-your-own-command) can carry all of these notifications outside the computer. It is off by default.
  - Activity is a hook event, a call to the router or a new line in the session transcript. A long command that writes nothing there counts as silence, and so may a long subagent that keeps its own transcript. Silence is not checked for a tool that gives Whipster no transcript. After Whipster restarts, both counts of a session that had not stopped on its limit start only at its next event.
- Shows when an open Claude Code session stopped on its usage limit and when the limit resets, if Claude Code gives the time (not in 0.2.0 yet).
  - One notification says that the limit is back, also after Whipster restarts. If the panel is in front, only the panel shows it. Whipster never resumes the session; you do.
  - After a restart it knows only sessions whose process it can still see. If a hook ran while Whipster was closed, it forgets the saved sessions.
  - Codex, Grok and OpenCode do not tell Whipster that a session stopped on a limit, so it does not show this for them.
- Cracks the whip when an agent ends its turn with planned steps still open, and sends it back to work. Patrol cracks are only for show.
- Lets the catgirl walk on your desktop if you turn it on in **Settings**. She shows how many approvals wait. Click her to open the panel, or throw her (Windows; macOS untested, not on Linux).
- Counts each shift (approvals, cracks, tasks finished after a crack) and flags an agent silent for ten minutes.
- Brings the window of a session to the front (Windows; macOS untested, Linux not supported).

![Whipster asking about a command](approval.png)

| Tool | Sessions | Approvals | Whip |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | yes | yes | yes |
| Codex | yes | yes | yes |
| Grok | yes | no, Grok has no hook for it | yes |
| OpenCode 1.x | yes | yes | yes |

The table says what Whipster supports, not what was tried live. Tried with real tools so far:

- Claude Code passed a task to Codex in the background, with approval, a separate worktree, the check and the report.
- The whip sent a real Claude Code session in the desktop app back to work.
- Whipster ran [without a window](headless.md) on Ubuntu 26.04, with Claude Code and Codex as background workers.
- A task went to an open session with a real Claude Code and a simulated Codex.

Grok and OpenCode have not been tried as background workers yet. Everything else was tested with simulated events.

## Router and usage

The **Router** tab passes work between your agents: you make pools, such as tests or reviews, and a free agent with plenty of limit left takes the task, in the background or in its open session. Details: [router, settings and roles](router.md) and [background commands](runners.md).

The **Usage and results** tab shows what is left of each subscription and an estimated cost at API prices: [usage](usage.md).

## Safety

- Whipster never moves the mouse or reads the screen. It answers through each tool's hooks, so only the asking session gets the reply.
- Approvals and the whip start enabled for Claude Desktop only. You can enable other tools and limit everything to chosen folders.
- Commands with shell operators, variables, quotes, paths outside the project or names of secret files are never approved automatically. Listed test and lint commands run the project's own code: remove them for projects you do not trust.
- No AI model answers approvals in your sessions. In the Router the lead agent by default decides about finished changes and starts plain check commands without asking. You can take both over in each pool.
- Whipster itself downloads only API prices from [models.dev](https://models.dev). It reads the Claude Code and Codex logs on this computer and keeps only the numbers. Routed tasks go to the agents in the pool. More: [security](../SECURITY.md#data-and-network).
- If Whipster is closed or you do not answer within a minute, the tool shows its usual prompt. The whip [knows when to stop](router.md#when-the-whip-stops).

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode.

## Remove

To remove Whipster, first press **Disconnect** next to each tool, and **Disconnect router** where it is shown, turn off the start with the system in **Settings**, then uninstall the app. Otherwise the hooks stay in the tools, and on Linux the start entry stays too.

Before you delete `~/.whipster`, look into `~/.whipster/runs`: changes you have not decided about and patches that were put aside are kept there. The `.whipster.bak` copies next to the settings files of your tools stay; delete them when you no longer need them.
