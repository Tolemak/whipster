# Whipster

A pixel catgirl with a whip that walks across your desktop, watches your AI coding agents, answers simple approvals and pushes agents on when they stop early. For people who run several agents at once.

[Polska wersja](README.pl.md)

![The catgirl runs across session cards and cracks her whip](docs/demo.png)

![Whipster asking about a command](docs/approval.png)

## What it does

- Collects sessions from Claude Code, Codex, Grok and OpenCode in one panel. The sessions stay in their own tools and leave the panel within half a minute after their program closes.
- Approves listed commands such as `npm test` and `git status`. Everything else waits in a speech bubble for your click.
- Runs, jumps and cracks the whip all over the panel. Patrol cracks are only for show. You can pick her up and throw her.
- Cracks the whip for real when an agent ends its turn with planned steps still open, and sends it back to work.
- Counts each shift: approvals, cracks and tasks finished after a crack. A shift starts at 6 AM, so 3 AM still belongs to last night.
- Flags an agent that has been silent for ten minutes.
- Brings the window that runs a session to the front (Windows; macOS is untested, Linux is not supported). In Claude Desktop it shows the app, not the exact conversation.

| Tool | Sessions | Approvals | Whip |
| --- | --- | --- | --- |
| Claude Code (desktop, CLI, IDE) | yes | yes | yes |
| Codex | yes | yes | yes |
| Grok | yes | no, Grok has no hook for it | yes |
| OpenCode 1.x | yes | yes | yes |

The whip is confirmed in a live Claude Code desktop session. Everything else is tested with simulated events so far.

## Router

![Pools of work with agents in order and their limits](docs/router.png)

The **Router** tab passes work between your agents: you make pools, such as tests or reviews, and a free agent with plenty of limit left takes the task, in the background or in its open session. The lead agent, another one or you decide whether a finished change comes in. Agents reach it over MCP. How pools, subagents and the config file work: [router and settings](docs/router.md).

## Usage

![Account limits and daily cost (sample data)](docs/usage.png)

The **Usage** tab shows what is left of each subscription and what you have spent.

- Claude Code, Codex and Grok report their own limits. Whipster asks the tools themselves every 5 minutes and never reads your passwords or tokens.
- OpenCode does not share its limit, so you type it in.
- Tokens are counted from the Claude Code and Codex logs on this computer. Daily sums are kept even after the logs are deleted.
- The cost is an estimate at API prices downloaded from [models.dev](https://models.dev), not what your subscription charges.

## Run

You need Node.js 24 or newer.

```sh
npm ci
npm start
```

Open the panel by clicking the character, then press **Connect** next to a tool. Whipster shows which file it will change and keeps a copy with the `.whipster.bak` suffix. Codex asks you to trust the new hooks in `/hooks`. Grok runs hooks only in trusted folders.

To see it work without any agent, run `npm run demo` in a second terminal.

## Safety

- Whipster never moves the mouse or reads the screen. It answers through each tool's own hooks, so a reply reaches only the session that asked.
- Approvals and the whip start enabled for Claude Desktop only. You can enable other tools and limit everything to chosen folders.
- Commands with shell operators, variables, quotes, paths outside the project or names of secret files are never approved automatically.
- Listed test and lint commands run the project's own code. Remove them from the list for projects you do not trust.
- No AI model answers approvals in your sessions, and prompts are not sent to the app. In the Router the lead agent decides by default about changes made in the background, and plain check commands start without asking. Choose yourself in a pool to decide about both.
- Whipster itself sends nothing out. Tasks you route go to the agents in the pool, and their texts and reports are kept in `~/.whipster/tasks.json`.
- If Whipster is closed or you do not answer within a minute, the tool shows its usual prompt.
- The whip stops after three uses per prompt, when the agent asks a question, in plan mode and while background work runs. It cannot wake a session that is already idle.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Whipster is an independent project, not affiliated with Anthropic, OpenAI, xAI or OpenCode.

## License

[MIT](LICENSE)
