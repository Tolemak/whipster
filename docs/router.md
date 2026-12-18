# Router and settings

[Polska wersja](router.pl.md)

![Pools of work with agents in order and their limits](router.png)

In the **Router** tab you make pools of work, such as tests, reviews or your own "Big refactors", and drop agents into them. The **Connections** tab suggests a sensible setup made from the tools you connected.

- A task goes to one agent from the pool. With **smart**, the default, the first one is the free agent with the most limit left, corrected by how it did in this pool over the last 30 days. You can also choose the most limit left alone, or your own order.
- If that agent fails or runs out of its limit, the next one in the pool takes the task over and the report says so. Each agent runs up to three background tasks at once in a folder; more wait in a queue and start when one ends.
- **In background**: Whipster starts the agent itself. Without a check command the agent may only read. With one, it works in a separate Git worktree, Whipster runs the check and gives the agent one more try if it fails. Nothing is committed for you.
- **Decisions**: a finished change that passed its check waits for a decision: accept, send back with notes (at most twice) or reject. By default the agent that passed the task on decides, usually the lead. For each pool you can choose another agent or yourself. An accepted change lands in your project folder without a commit, and only if it fits. A rejected one is kept as a patch file.
- **Models**: in a background pool you set a model and effort for each agent and for light, standard and hard tasks. The lead names the difficulty in `send_task`; hard needs a reason, which you see when you approve. Without a difficulty the agent gets the standard setting, or its own defaults. Effort for a difficulty without your setting: low, medium, high.
- **In open session**: the task goes to a session open in the same folder and starts when that agent ends its turn.
- Each pool asks you before a task is passed on, or not, as you choose. When you decide about changes, you also approve each check command, once per folder; **Settings** lists the remembered ones. When an agent decides, plain commands of known build and test tools, such as `npm ci && npm test`, start without asking. You are asked about other programs, words such as `deploy` or `publish`, commands that fetch a package by name, such as `npm install left-pad`, global installs, other shell syntax, paths outside the project and names of secret files. A check command runs the project's own code with your permissions.
- One agent hands out work. The others may pass on parts of a received task only if the pool allows it, at most three steps deep.
- An agent working in a folder with many projects can point a task at one of them, or at a Git worktree of a repository there, wherever the worktree lies.
- **Subagents**: when the lead tries to start its own subagent and a pool can take work now, Whipster stops it and tells it to use `send_task`. The subagent starts as usual when the router is off or not running in that session, nobody is free, or a task failed or was refused since your last prompt. Kinds listed in **Settings**, such as `browser`, always start. A `Workflow` in Claude Code is stopped the same way.
- You can stop a background task, read its report and decide about its change in the Router tab. **Results** shows finished tasks, accepted changes, typical time and tokens per agent and pool, and how often you were asked.
- Tasks and reports are kept in `~/.whipster/tasks.json`, so they outlive a restart. A task that was running when Whipster closed is marked as not finished. Changes waiting for a decision stay until you decide, unread reports for 7 days, other tasks while they are among the last 30. Results count the last 31 days.

Agents reach the router over MCP with `list_agents`, `send_task`, `wait_for_result`, `decide_change`, `wait_for_task` and `finish_task`. Press **Connect router** next to a tool and start a new session in it.

The subagent check uses the `PreToolUse` hook of Claude Code, Codex and Grok. OpenCode does not have it in Whipster yet. Whipster brings the hooks of connected tools up to date when it starts. In Codex a subagent's own subagents are checked too, because its hook does not say who asks.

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

If the file has a mistake, the previous settings stay in use and the app shows what is wrong. With `commands` you can replace the built-in way of starting an agent in the background with your own command. It then makes the worktree and runs the check itself. If it prints one JSON object, Whipster reads `worktree`, `tokens`, `limit`, `tests` and `removed` from it.
