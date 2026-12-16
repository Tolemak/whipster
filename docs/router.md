# Router and settings

[Polska wersja](router.pl.md)

![Pools of work with agents in order and their limits](router.png)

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
