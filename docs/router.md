# Router and settings

[Polska wersja](router.pl.md)

![Pools of work with agents in order and their limits](router.png)

In the **Router** tab you make pools of work, such as tests, reviews or your own "Big refactors", and drop agents into them. The **Connections** tab suggests a sensible setup made from the tools you connected.

- **Default route**: every flow also has a pool without a specialty, `any`. It takes any work: tasks without a kind and tasks of a kind no pool has, so the agents get as much work as possible. Unless you make your own pool named `any`, it has all agents of the flow's background pools, picks them smartly and starts without asking. When an agent is busy in the folder, the next free one takes the task.
- A task goes to one agent from the pool. With **smart**, the default, the first one is the free agent with the most limit left, corrected by how it did in this pool over the last 30 days. You can also choose the most limit left alone, or your own order.
- If that agent fails or runs out of its limit, the next one in the pool takes the task over and the report says so.
- **Normal and Turbo**: the **Turbo** switch next to the counters sets how much runs at once. It stays on until you switch it off.
  - Normal: up to 4 background tasks at once, one per agent in a folder. A session may have 8 open tasks.
  - Turbo: up to 12 at once, and 40 open tasks in a session. One agent may take several tasks in the same project, each in its own worktree. In a **smart** pool the least busy agent goes first. Tasks with `output` still go one per agent in a folder, because they work in the real folder.
  - The number of tasks running at once counts all sessions together. More tasks wait in a queue and start when one ends. At most 2 checks run at the same time in both modes. Switching Turbo off stops nothing: running tasks finish and new ones follow the Normal limits.
- **In background**: Whipster starts the agent itself. Without a check command the agent may only read. With one, it works in a separate Git worktree, Whipster runs the check and gives the agent one more try if it fails. Claude Code and Grok may also run the check's commands themselves while they work, except those after `cd` or with special characters such as brackets, commas or `*`. Nothing is committed for you.
- **Shared folders**: the worktree is made from the last commit, so it lacks ignored folders such as `var`, `.venv` or `node_modules`. With `share` the lead links such folders into it: a junction on Windows, a symbolic link elsewhere. They are not copied: the agent reads the real data, and what it writes there changes it, so do not share a folder the check rebuilds. Only folders Git ignores can be shared, and not with an agent that has its own command in `commands`. They never become part of the change, and Whipster removes only the links, never the data.
- **Output**: with `output` instead of a check, the agent works in the real project folder, may run commands and scripts and use the network, and writes its results to that folder, which Git must ignore, such as `var/research`. You approve this once per folder. The CLI tools cannot limit what a shell command writes, so Whipster compares the project's files before and after and the report names any file that changed, by the agent or someone else.
- **Decisions**: a finished change that passed its check waits for a decision: accept, send back with notes (at most twice) or reject. By default the agent that passed the task on decides, usually the lead. For each pool you can choose another agent or yourself. An accepted change lands in your project folder without a commit, and only if it fits. A rejected one is kept as a patch file. If the check fails, the agent ends without a final report or Whipster restarts during the task, you can still send the change back or reject it while its worktree exists. Acceptance requires a passing check. If applying the change or sending it back fails, the sender gets an error and can decide again.
- **Models**: in a background pool you set a model and effort for each agent and for light, standard and hard tasks. The lead names the difficulty in `send_task`; hard needs a reason, which you see when you approve. Without a difficulty the agent gets the standard setting, or its own defaults. Effort for a difficulty without your setting: low, medium, high.
- **In open session**: the task goes to a session open in the same folder and starts when that agent ends its turn.
- Each pool asks you before a task is passed on, or not, as you choose. When you decide about changes, you also approve each check command, once per folder; **Settings** lists the remembered ones. When an agent decides and the pool does not ask, any program or script inside the project starts as a check without asking; [Check commands](#check-commands) lists the exceptions. A check command runs the project's own code with your permissions. To let every command and every `output` task start without asking, turn off **Ask about new check commands and tasks with an output folder** in Settings (`"askCommands": false`); a pool set to ask still asks. When a task is not sent, the sender learns why: you refused, you did not answer in time, or Whipster was closed.
- One agent hands out work. The others may pass on parts of a received task only if the pool allows it, at most three steps deep.
- An agent working in a folder with many projects can point a task at one of them, or at a Git worktree of a repository there, wherever the worktree lies.
- **Subagents**: when the lead tries to start its own subagent and a pool can take work now, Whipster stops it and tells it to use `send_task`. The subagent starts as usual when the router is off or not running in that session, nobody is free, or a task failed or was refused since your last prompt. Kinds listed in **Settings**, such as `browser`, always start. A `Workflow` in Claude Code is stopped the same way. When no pool can do the work, for example because it needs data, tools or access only the lead has, the lead starts the subagent again with a line `whipster:local: <why>` in its prompt. It starts, and **Results** lists it with the reason under **Subagents outside the router**.
- You can stop a background task, read its report and decide about its change in the Router tab. **Results** shows finished tasks, accepted changes, typical time and tokens per agent and pool, and how often you were asked.
- Tasks and reports are kept in `~/.whipster/tasks.json`, so they outlive a restart. When the session of the lead ends, its tasks go on for 10 minutes and those still open are then closed. A new lead session of the same tool in the same folder takes a task over when it calls `wait_for_result` or `decide_change` with its id. A task that was running when Whipster closed is marked as not finished. Changes waiting for a decision stay until you decide, unread reports for 7 days, other tasks while they are among the last 30. Results count the last 31 days.

Agents reach the router over MCP with `list_agents`, `send_task`, `wait_for_result`, `decide_change`, `wait_for_task` and `finish_task`. Press **Connect router** next to a tool and start a new session in it. If a reply says the bridge is a different version than Whipster, start a new session; it loads the current one.

The subagent check uses the `PreToolUse` hook of Claude Code, Codex and Grok. OpenCode does not have it in Whipster yet. Whipster brings the hooks of connected tools up to date when it starts. In Codex a subagent's own subagents are checked too, because its hook does not say who asks.

Checked with real tools: Claude Code passing a task to Codex in the background, with approval, a separate worktree, the check and the report. Handing a task to an open session was checked with a real Claude Code and a simulated Codex. Grok, OpenCode and Claude Code as background workers have not been tried yet.

## Check commands

In a pool that does not ask and where an agent decides, these start without asking, for example:

- `npm ci && npm test`, `cd server && uv run pytest`, `bash scripts/check.sh`, `docker compose config`
- `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`: packages from the project's own files
- `uv run --with pytest pytest`, `npx vitest run`: known test tools by name

Whipster asks, and [without a window](headless.md) refuses, when the command has:

- `sudo`, `su`, `doas`, `pkexec` or `runas`
- a step called `publish`, `unpublish`, `deploy`, `release`, `push`, `upload` or `login`, `docker build --push`, or a script with such a word in its name, such as `scripts/deploy.sh`. Arguments of common test tools, test files, `dotnet publish` without a publish profile and a `Release` configuration or profile pass
- a global install, or an install by name of a package that is not a known build or test tool, such as `npm install left-pad`
- the name of a secret file, such as `.env`
- an absolute path, a home path, `..` or a web address other than `localhost`. MSBuild switches such as `/p:Name=value` pass, and so do paths inside the container in `docker run -v ./:/app -w /app`
- shell syntax other than `&&`, double quotes and `*` or `?` patterns: pipes, redirections, substitutions, single quotes, brackets, `#`; also `$`, a backtick, `\`, `%`, `!` or `^` inside double quotes, and anywhere a pattern for hidden or secret files, such as `.e*` or `*.pem`
- `ssh`, `scp`, `sftp`, `rsync`, `curl` or `wget`
- a recursive `rm`, `find -delete` or a Git command other than the common ones that only read
- code in the line, such as `bash -c`, `python -c` or `node -e`, or a program that starts another one, such as `env`, `xargs` or `eval`

The approval request and the refusal name the word that caused them and say how to change the command. Moving that step to a script in the project is usually enough. Whipster reads only the command, not the scripts it runs.

## Passing work on

A background agent can be allowed to pass parts of its task to other background agents. It is off by default. Two things are needed: the pool allows it (`"delegate": true`), and the lead asks for it with `delegate: true` in `send_task`. The approval, when there is one, says so.

- Such an agent sends parts only to background pools of the same flow, inside the folder of its own task. This also works when that folder is a Git worktree outside the allowed folders, as long as the lead's own folder is allowed; the lead's other projects stay closed to it, and so do other worktrees of the repository, unless they lie in the lead's allowed folder. Its parts cannot pass work on again.
- You are asked as for the lead: when the pool asks, or a check command is new and either you decide in that pool or the command is one of the [exceptions](#check-commands).
- One task can start at most 16 parts in total, with at most 8 open at once. The Normal and Turbo limits still count. In Normal the agent that passes work on is busy, so a part goes to someone else.
- A part without `check` and `output` reads the folder the agent works in, with its uncommitted changes. A part with `check` or `output` starts from the project itself (with `check` from the last commit), so it does not see them, and an accepted change goes to the project folder.
- A part never waits in a queue. When nobody is free, it is refused and the agent does the work itself or tries later. The same holds when a part moves to another agent or is sent back.
- When the task ends in any way, its unfinished parts are stopped. Finished changes stay and wait for a decision.
- The agent never accepts or rejects a change of its part. While it runs, it may only send it back with notes, within the same two rounds, or leave it. The lead of the task decides, or the agent chosen to decide in the pool of that part, or you in the Router tab.
- The report of the whole task ends with one line for each part, and says which reports the agent did not read. The Router tab shows parts under their task; stopping the task stops them.
- Turn it on for a background pool with **Agents may pass work on**. Built in, only Claude Code can pass work on; other agents need [their own command](runners.md#passing-work-on).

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

If the file has a mistake, the previous settings stay in use and the app shows what is wrong. With [`commands`](runners.md) you can replace the built-in way of starting an agent in the background with your own command. It then makes the worktree and runs the check itself. If it prints one JSON object, Whipster reads `worktree`, `tokens`, `stopReason`, `limit`, `tests` and `removed` from it. A `run` command for tasks with output is optional; without it the built-in one runs.

## Roles and task ratings

Set `settings.rolesDir` in `~/.whipster/config.json` to a folder such as `C:/example/roles`. Put instructions in `example-role.md`. Names use 1–40 lowercase ASCII letters, digits or hyphens. `list_agents` lists the names. With `"role": "example-role"` in `send_task`, Whipster reads the file on the host and puts its contents before the task. The agent receives the text even in a sandbox. A role may have at most 20000 characters, apart from the limit of the task; a longer one is refused with its size. The approval shows the start of the role, and **Full role text** opens all of it.

The lead can call `rate_task` with `{"id":"1","outcome":"accepted","cause":"none"}` and an optional `note`. The latest rating replaces the previous one in `tasks.json`. Use `decide_change` separately to apply a change.

## When the whip stops

The whip stops after three uses per prompt, at a question, in plan mode and during background work. After one reminder it stays quiet until the agent asks for approval, starts a subagent, updates its plan, you send a new prompt or a minute has passed. Other tool calls do not count, because the hooks do not report them. A question counts when the end of the reply asks one, even if a list of options or a closing quote follows, and a question mark in code or a URL does not. A whip you trigger yourself always lands.
