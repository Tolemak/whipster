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

In the **Router** tab you make pools of work, such as tests, reviews or your own "Big refactors", and drop agents into them. The **Connections** tab suggests a sensible setup made from the tools you connected.

- A task goes to the first agent in the pool that has limit left. The order is yours, or whoever has most of the limit left goes first.
- **In background**: Whipster starts the agent itself. Without a check command the agent may only read. With one, it works in a separate Git worktree, Whipster runs the check and gives the agent one more try if it fails. Nothing is committed or merged for you.
- **In open session**: the task goes to a session open in the same folder and starts when that agent ends its turn.
- Each pool asks you before a task is passed on, or not, as you choose. You always approve a check command for background work.
- One agent hands out work. The others may pass on parts of a received task only if the pool allows it, at most three steps deep.
- An agent working in a folder with many projects can point a task at one of them.
- **Subagents**: when the lead tries to start its own subagent and a pool can take work now, Whipster stops it and tells it to use `send_task`. The subagent starts as usual when the router is off or not running in that session, nobody is free, or a task failed or was refused since your last prompt. Kinds listed in **Settings**, such as `browser`, always start. A `Workflow` in Claude Code is not stopped.
- You can stop a background task and read its report in the Router tab.

Agents reach the router over MCP with `list_agents`, `send_task`, `wait_for_result`, `wait_for_task` and `finish_task`. Press **Connect router** next to a tool and start a new session in it.

The subagent check uses the `PreToolUse` hook of Claude Code, Codex and Grok. OpenCode does not have it in Whipster yet. If you connected a tool in an earlier version, disconnect it and connect it again. In Codex a subagent's own subagents are checked too, because its hook does not say who asks.

Checked with real tools: Claude Code passing a task to Codex in the background, with approval, a separate worktree, the check and the report. Handing a task to an open session was checked with a real Claude Code and a simulated Codex. Grok, OpenCode and Claude Code as background workers have not been tried yet.

## Usage

![Account limits and daily cost (sample data)](docs/usage.png)

The **Usage** tab shows what is left of each subscription and what you have spent.

- Claude Code, Codex and Grok report their own limits. Whipster asks the tools themselves every 5 minutes and never reads your passwords or tokens.
- OpenCode does not share its limit, so you type it in.
- Tokens are counted from the Claude Code and Codex logs on this computer. Daily sums are kept even after the logs are deleted.
- The cost is an estimate at API prices downloaded from [models.dev](https://models.dev), not what your subscription charges.

## One config file

Everything you set in the app is in `~/.whipster/config.json`. Open it from the **Settings** tab. Saved changes work at once, and editors that know JSON Schema suggest the names.

```json
{
  "$schema": "./config.schema.json",
  "settings": { "maxWhips": 3, "sound": false },
  "routing": {
    "active": "My project",
    "flows": [
      {
        "name": "My project",
        "main": "claude-desktop",
        "pools": [
          { "name": "tests", "providers": ["codex", "grok"], "pick": "limit", "background": true },
          { "name": "review", "providers": ["codex"], "background": true, "ask": false }
        ]
      }
    ]
  }
}
```

If the file has a mistake, the previous settings stay in use and the app shows what is wrong. With `commands` you can replace the built-in way of starting an agent in the background with your own command.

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
- No AI model makes the decisions, and nothing leaves your computer. Prompts are not sent to the app.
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
