# Router and settings

[Polska wersja](router.pl.md)

![Pools of work with agents in order and their limits](router.png)

In the **Router** tab you make pools of work, such as tests, reviews or your own "Big refactors", and drop agents into them. The tab also suggests a sensible setup made from the tools you connected in **Settings**. Passed tasks and changes to decide are in the **Dashboard** tab.

- **Default route**: every flow also has a pool without a specialty, `any`. It takes any work: tasks without a kind and tasks of a kind no pool has, so the agents get as much work as possible. Unless you make your own pool named `any`, it has all agents of the flow's background pools, picks them smartly and starts without asking. When an agent is busy in the folder, the next free one takes the task.
- A task goes to one agent from the pool. With **smart**, the default, the first one is the free agent with the most limit left, corrected by how it did in this pool over the last 30 days. You can also choose the most limit left alone, or your own order.
- If that agent fails or runs out of its limit, the next one in the pool takes the task over and the report says so.
  - When a task with a check stops at a usage limit, the next run, by the same or another agent, continues in the same worktree. Its prompt says that the work there is unfinished, comes from an earlier run and must be reviewed first. The whole check still runs at the end, and until it passes the work is not offered as a finished change.
  - If that worktree is gone or cannot be used, the task starts again from the last commit. If the old folder still exists, the report says where it is.
  - An agent with its own command in `commands` makes its own worktree, so it does not continue such work and nobody continues its work.
- If all eligible background agents are out of quota, even a new task can wait for the earliest known reset within 24 hours of its first wait. Paused agents do not count. Without a reset in that window, Whipster refuses new tasks and stops queued ones. Whipster stops a task that has waited more than 24 hours, even if the quota reset while the agent was busy. The wait survives a restart and can be cancelled. A change sent back gets a new 24 hours. In a pool that asks, only the agents named in the approval can take a task once it waits for a reset; an agent you resume later cannot.
  - When an agent reports that it ran out of its limit, Whipster reads the limits again, for up to 40 seconds, before it decides what happens to the task.
  - Before the reset, an agent with usage limits can start the task only if a reading taken after the wait began shows enough quota. An older manual entry does not qualify. After a restart, Whipster checks the limits before resuming the queue.
  - Waiting tasks do not count towards the session’s open task limit. Whipster stops accepting new tasks from a session while 16 or more of its tasks are waiting in Normal mode or 80 or more in Turbo. Tasks already accepted can still join the waiting queue, even above that threshold.
- **Reserves and expiring limits**, set in the **Usage and results** tab:
  - General reserve (`routing.reserve`, default 10%): an agent with at most this much of its limit left is skipped.
  - Weekly reserve (`routing.weekReserve`, such as `{ "claude": 20 }`, not set by default): an agent with at most this much of its weekly limit left, for Grok also the monthly one, goes last. A queued task waits for a busy agent above its reserve instead. A task for an explicit agent and a change sent back ignore this reserve. Once it is set, the weekly limit blocks the agent only at 0%; the general reserve still counts for the 5-hour limit.
  - Expiring limit (`routing.expiringHours`, default 0 = off): in a **smart** pool an agent moves to the front when its weekly limit, for Grok also the monthly one, resets within this many hours and at least 30% is left. Its past results still count, so an agent with poor results may not come first. In Turbo it goes ahead of the least busy agent only while it leads the order. An agent at or below its weekly reserve stays last. The same hours decide when [tasks saved for later](#tasks-saved-for-later) start.
- **Normal and Turbo**: the **Turbo** switch next to the counters in the **Dashboard** tab sets how much runs at once. It stays on until you switch it off.
  - Normal: up to 4 background tasks at once, one per agent in a folder. A session may have 8 open tasks.
  - Turbo: up to 12 at once, and 40 open tasks in a session. One agent may take several tasks in the same project, each in its own worktree. In a **smart** pool the least busy agent goes first. Tasks with `output` still go one per agent in a folder, because they work in the real folder.
  - The number of tasks running at once counts all sessions together. More tasks wait in a queue and start when one ends. At most 2 checks run at the same time in both modes. Switching Turbo off stops nothing: running tasks finish and new ones follow the Normal limits.
- **In background**: Whipster starts the agent itself. Without a check command the agent may only read. With one, it works in a separate Git worktree, Whipster runs the check and gives the agent one more try if it fails. Claude Code and Grok may also run the check's commands themselves while they work, except those after `cd` or with special characters such as brackets, commas or `*`. Nothing is committed for you.
- **Shared folders**: the worktree is made from the last commit, so it lacks ignored folders such as `var`, `.venv` or `node_modules`. With `share` the lead links such folders into it: a junction on Windows, a symbolic link elsewhere. They are not copied: the agent reads the real data, and what it writes there changes it, so do not share a folder the check rebuilds. Only folders Git ignores can be shared, and not with an agent that has its own command in `commands`. They never become part of the change, and Whipster removes only the links, never the data. With `share`, Whipster skips agents with custom commands and refuses the task before asking for approval if none remain.
- **Prepare**: with `prepare`, only together with `check`, the lead gives one command that gets the fresh worktree ready before the agent starts, such as `npm ci`. The agent can then run the tests itself, and its brief names the command.
  - The command follows the rules for [check commands](#check-commands): the same length, syntax and approval. It runs in the same folder and environment as the check, takes one of the 2 places for checks and has its own 20 minutes, which do not count against the agent. You see it in the approval and on the task.
  - It runs once per worktree: not again for the second try, a change sent back or an agent that continues after a limit, but again when the worktree is made anew. That also happens when an agent stopped before it changed anything, because Whipster removes such a worktree.
  - When it fails, runs out of time or leaves a program that may still run, no agent starts and no limit is used. The task ends as **could not start**, and the report has the end of the output. The same happens when it changes tracked files or adds files that Git does not ignore, also only in the Git index, because they would become part of the change; the report names them. Whipster then removes the worktree, or at a later start when a program may still run there.
  - Folders from `share` are linked only after it succeeds, so it does not find them in the worktree and cannot change the real data through them. When it made something at the same path, Whipster replaces neither: the task ends as **could not start** and the report names the path. An agent with its own command in `commands` cannot take such a task, as with `share`.
- **Output**: with `output` instead of a check, the agent works in the real project folder, may run commands and scripts and use the network, and writes its results to that folder, which Git must ignore, such as `var/research`. You approve this once per folder. The CLI tools cannot limit what a shell command writes, so Whipster compares the project's files before and after and the report names any file that changed, by the agent or someone else.
- **Decisions**: a finished change that passed its check waits for a decision: accept, send back with notes (at most twice) or reject. By default the agent that passed the task on decides, usually the lead. For each pool you can choose another agent or yourself. An accepted change lands in your project folder without a commit, and only if it fits. A rejected one is kept as a patch file. If a task with a check ends in any other way, its change waits too, with the last report, and you can send it back or reject it while its worktree exists. This covers a check that failed, timed out or could not run, an agent that ended with an error, a limit or no final report, a stopped task, the end of the lead’s session and a restart of Whipster after which the task [does not go on](#when-whipster-restarts). The change of a stopped agent waits once that agent has ended. When a background task ran out of time and you send its change back, it continues in that worktree, except for an agent with its own command. A task stopped before any change just closes. If you stop a task while another agent decides about its change, the passed check still counts and the change can be accepted. Once a change is sent back, its earlier passed check no longer counts. Accepting needs a passing check, with [one exception](#when-a-check-does-not-pass). If applying the change or sending it back fails, the sender gets an error and can decide again.
- **A Git repository inside a change**: when the agent runs `git clone` or `git init` in a folder of the worktree, or moves a submodule to another commit, Git keeps only a link to that folder, not its files. Whipster then refuses to accept the change, names the folder and leaves the decision open; no agent judges it either. Send the change back, for example to take out the `.git` inside, or reject it. After a rejection the patch holds the rest of the change and the worktree stays with the folder. A submodule that did not change is no obstacle. A repository with commits in a folder that Git ignores, such as `dist/prototype`, was never part of the change: the change can be accepted, but the worktree stays and the message names the folder. Whipster does not look for one in installed packages and caches, such as `node_modules` or `.venv`, or behind links. Whipster does not notice a `git init` in a folder whose files the project already tracks: the files come in as usual, but the history of that inner repository is deleted with the worktree.
- **Reading a change**: the agent that decides about the change of its task reads it with `read_change` and the task id. Only the session that may call `decide_change` can do it, and only while the change waits.
  - The first page starts with the changed files and their numbers of added and removed lines, then comes the patch. Commits of the agent and new, deleted, renamed and binary files are included, binary ones without their content.
  - A page has at most 20000 characters and names the `offset` of the next one. If the change is edited between two pages, Whipster asks to read it from the start.
  - Lock files and generated files, such as `package-lock.json` or `dist/app.js`, are listed but shown only with `file` set to their name. `file` takes only names from the list.
  - Secrets are hidden as in reports, and the list says in which files.
  - Each page gives a seal. With `seal` in `decide_change`, accept is refused when the files or the commit they are compared with are no longer the ones that were read, for example because tests wrote a file into the worktree. Without a seal, the change is taken as it is at that moment.
- **A chosen commit**: with `commit`, a full or short hex SHA, a task without `check` and `output` reads exactly that commit, not the live folder, so nothing changes under a review. The agent works in a temporary worktree, and the brief and the report name the full SHA. Folders that Git ignores, such as `node_modules`, are missing there. Submodules are missing too and Git LFS files stay as pointers; the brief and the report name them. Whipster downloads nothing for this, so a commit with objects missing from a partial clone is refused. Whipster removes the worktree at the end, or at its next start if it was closed in the meantime, and only a worktree it marked as its own. While a program started there may still run, the worktree stays for a later start. Files the agent changed there are thrown away and the report says so. An unknown SHA is refused before any agent starts, and so is a pool that passes tasks to open sessions.
- **Models**: in a background pool you set a model and effort for each agent and for light, standard and hard tasks. The lead names the difficulty in `send_task`; hard needs a reason, which you see when you approve. Without a difficulty the agent gets the standard setting, or its own defaults. Effort for a difficulty without your setting: low, medium, high.
- **In open session**: the task goes to a session open in the same folder and starts when that agent ends its turn.
- Each pool asks you before a task is passed on, or not, as you choose. When you decide about changes, you also approve each check and `prepare` command, once per folder; **Settings** lists the remembered ones. When an agent decides and the pool does not ask, any program or script inside the project starts as a check without asking; [Check commands](#check-commands) lists the exceptions. A check command runs the project's own code with your permissions. To let every command and every `output` task start without asking, turn off **Ask about new check commands and tasks with an output folder** in Settings (`"askCommands": false`); a pool set to ask still asks. When a task is not sent, the sender learns why: you refused, time ran out before you answered, nobody can approve because Whipster has no window, the request was withdrawn, or Whipster was closed. A background run that needed an approval says that there was nobody to ask.
- **Stopping a call**: when you stop an agent while it waits in a router tool, for example with Esc, and its tool reports that to MCP servers or closes the connection, Whipster ends the wait at once. A report that was not handed over comes at the end of a later turn, a task for that session stays in the queue, and a task that still waits for your approval is withdrawn. A task that was already sent goes on, and its report comes as usual.
- One agent hands out work. The others may pass on parts of a received task only if the pool allows it, at most three steps deep.
- An agent working in a folder with many projects can point a task at one of them, or at a Git worktree of a repository there, wherever the worktree lies. A session that moved with `cd` into a worktree of a repository from elsewhere can still name the folder it was opened in and the folders inside it, as long as the worktree itself is in an allowed folder. Whipster remembers the opening folder once per session, from its first hook and first request, so a session that it first saw after the move cannot do this.
- **Subagents**: when the lead tries to start its own subagent and a pool can take work now, Whipster stops it and tells it to use `send_task`. The subagent starts as usual when the router is off or not running in that session, nobody is free, or a task failed or was refused since your last prompt. Kinds listed in **Settings**, such as `browser`, always start. A `Workflow` in Claude Code is stopped the same way. When no pool can do the work, for example because it needs data, tools or access only the lead has, the lead starts the subagent again with a line `whipster:local: <why>` in its prompt. It starts, and **Results** lists it with the reason under **Subagents outside the router**.
- You can stop a background task, read its report and decide about its change in the Dashboard tab. **Results** in the **Usage and results** tab shows finished tasks, accepted changes, typical time and tokens per agent and pool, and how often you were asked.
- After Whipster restarts on Linux or Windows, a running session reconnects on its next tool call if no hook was missed and the agent process still has the same id and start time. Whipster checks the start time again on every tool call and drops the session when another process has taken the id. On macOS, or when a session was not reconnected or was dropped, send one more message in it. Exceptions:
  - Several sessions of one process all reconnect, and a message in one or its end does not remove the others. When a session that was not reconnected reports from that process, or Whipster cannot tell its process, the reconnected sessions of the same tool that have sent nothing since the restart are dropped: from that process, or all of them when the process is unknown.
  - When another process continues a reconnected session, the session takes the folder which that process reports, not the one it was opened in before.
  - When the session ends or moves to another process while Whipster is matching a tool call to it, the call is refused.
- Tasks and reports are kept in `~/.whipster/tasks.json`, so they outlive a restart. If that file is damaged, Whipster keeps it as `tasks.json.damaged-1` (or the next free number), starts a new list that goes on with the task numbers it can still find, and says so in the panel. When the file cannot be read, for example because another program locks it, Whipster tries again for about a second. If that fails, it leaves the file as it is, saves no tasks until you start it again and says so in the panel. The panel also says when tasks cannot be saved. When the session of the lead ends, its tasks go on for 10 minutes and those still open are then closed; their changes wait for a decision. A new lead session of the same tool in the same folder takes a task over when it calls `wait_for_result`, `read_change` or `decide_change` with its id. What happens to open tasks is described in [When Whipster restarts](#when-whipster-restarts). Changes waiting for a decision stay until you decide, unread reports for 7 days, other tasks while they are among the last 30. Results count the last 31 days.
- The **Dashboard** tab starts with **Waiting for you**: approvals and the changes that you decide about. The tab and the bottom bar show their number. A change also lands there when nobody else can decide, because the router is off or its pool is gone. **At work** lists sessions with their running tasks below, then queued tasks. **Undecided changes of agents** is a closed list of finished changes that the lead or another agent has not decided about yet. You can accept, send back or reject them there, or reject all at once. **Finished sessions**, **Inactive sessions** and **Ended and inactive tasks** are closed sections with their number; the last one also holds tasks handed to a session that is now inactive. Each list shows 10 entries, those with the newest activity first, and **Show more** adds 10; changes to decide are always all shown.
- A task is listed under its `title` from `send_task`: one line of at most 80 characters. Without one Whipster shows the first sentence of the task. **Full task text** opens the rest. A session and a task show the name of their Git repository, also in a worktree, or the folder name when there is none. The full path is in the tooltip.
- A session becomes inactive after 2 hours without a hook event, a call to the router or, while it works or waits, a new line in its transcript. It stays active when it waits for your answer in the panel, has a running task, or works or waits while Whipster sees its process. Time the computer slept does not count against a session at work or with a running task; the quiet time before and after the sleep adds up. The next event makes it active again. After 12 hours without a sign of life, and with no process that Whipster can see, the session is forgotten and its tasks are closed as when a session ends. A session with a running task gets 24 hours, so that long, quiet work is not cut off, yet a task held by a session that died still ends. In a background task the agent also has its own limit of 90 minutes, and each run of the check a separate one of 20 minutes. A session with a request waiting for your answer is not forgotten.

Agents reach the router over MCP with `list_agents`, `send_task`, `wait_for_result`, `read_change`, `decide_change`, `wait_for_task` and `finish_task`. Press **Connect router** next to a tool and start a new session in it. If a reply says the bridge is a different version than Whipster, start a new session; it loads the current one.

`list_agents` also names the folder the session may send work from, and the limits: 6000 characters for a task, 6000 for the notes that send a change back and 200 for a check or a `prepare` command. A longer text is refused with its real length, never cut. When an agent chosen to decide sends a change back with longer notes, the change waits for the decision of the lead or yours, with the full notes in the report. The reason in `override` may have 2000. Next to the limit left of an agent it says how long ago it was read or typed in. A background agent without an allowed folder from its lead is not offered Git worktrees, because it may not use them.

The subagent check uses the `PreToolUse` hook of Claude Code, Codex and Grok. OpenCode does not have it in Whipster yet. Whipster brings the hooks of connected tools up to date when it starts. In Codex a subagent's own subagents are checked too, because its hook does not say who asks.

Checked with real tools: Claude Code passing a task to Codex in the background, with approval, a separate worktree, the check and the report. Handing a task to an open session was checked with a real Claude Code and a simulated Codex. Grok, OpenCode and Claude Code as background workers have not been tried yet.

## Tasks saved for later

With `later: true` in `send_task` the lead saves a task for a background pool instead of starting it, for useful work that can wait. Whipster checks it like any other task and asks for your consent at once when it is needed, not when the task starts. The answer gives the id, and `wait_for_result` says that the task is saved for later. When `tasks.json` cannot be written, the task is refused and not kept. A saved task keeps its `check` and `prepare` commands, also after a restart, and one question at sending covers both.

A saved task starts by itself when all of this is true:

- The weekly limit of an agent that may take it, for Grok also the monthly one, resets within the hours of **Use up a limit that resets within (h)** and at least 30% is left. This holds in every background pool, not only in **smart** ones. A reading older than 20 minutes, one from the future after the clock went back, and a value you typed in do not count, so OpenCode never starts one by itself. With the hours at 0 saved tasks start only by hand. The lead may work on the same subscription: a saved task then also uses the weekly limit they share, on purpose, because it starts by itself only when that limit would otherwise be lost.
- That agent is free and works on no other saved task, in any folder. The 5-hour limit, the reserves, the paused agents and the number of tasks at once count as for any task.
- The project folder, the pool and the role are still there. In a pool that asks, only the agents named in the approval can take the task.
- Your settings still allow it without a question. When the pool asks now, the check or `prepare` command is new or no longer remembered, the folder is no longer allowed or a link now leads it to another place, the task waits. The list then shows the whole request with the agents, the role, the check, the `prepare` command and the folders, and **Approve and start** is your approval. Only the agents named there can take the task.
- The start can be written to `tasks.json`, so that a task never starts twice after a crash. Otherwise Whipster tries again later.

Whipster looks for such tasks at each reading of the limits, every 5 minutes, whenever a task ends and when you change the settings. Tasks in the queue go first. If the time has already come when the task is saved, it starts at once and the answer says so. If the agent fails, the next one in the pool takes over, as with any task. When the `prepare` command fails, the task ends as **could not start** with its report and is not started again.

**Saved for later** in the Dashboard tab lists these tasks with their folder, age and the reason why each has not started. **Start now** starts one by the usual rules, also with the setting off; it may then wait in the queue. **Remove** deletes it. You can have 50 saved tasks. One older than 60 days is marked, not deleted.

Saved tasks do not count towards the open tasks of a session and stay after it ends and after a restart. Once started, such a task also goes on when that session ends. Its report comes to the session that saved it, if it still runs, at the end of one of its turns, and stays in the Dashboard tab like other unread reports. A new lead session of the same tool in the same folder can take it over with `wait_for_result`.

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

## When a check does not pass

A check that ran and failed says something about the change. A check that could not run does not. A check that took too long gave no result. Whipster keeps the three apart in the task, the report, the Dashboard tab and the results.

| Outcome | When | Another try by the agent |
| --- | --- | --- |
| **check could not run** | the evidence below | no |
| **check timed out** | it was still running after 20 minutes | no |
| **failed check** | everything else that ends with an error | one |
| **no final report** | the agent ended without an answer and there is no passing check | one, with a built-in command |

The 20 minutes start when the check starts, not while it waits for its place, and do not count against the 90 minutes of the agent. When they end, Whipster stops the check with the programs it started, keeps the change for a decision and says in the report how long the check ran.

An agent or a check can end while a program it started, such as a dev server, still holds its output. Whipster then waits 3 seconds for the rest of the output, stops that program and goes on with the exit code of the agent or the check. That is not a timeout, also when the time limit passes meanwhile. On Linux and macOS Whipster also stops a program that was left running without holding the output, for example a dev server that writes to a file. It does so as soon as the agent or the check has ended, and their result does not change. A program that ignores this is killed after 1 second.

Whipster cannot always stop everything. On Windows it finds the programs of an agent or a check only while the process that Whipster started still runs, so it cannot stop a program left behind after that. On every system a program can detach itself. When something still holds the output 2 seconds after the stop, the task goes on and the report says that a program may still run and change the files. Read the change only after that program has ended; if it does not end by itself, end it yourself. Until then Whipster does not accept or reject the change, does not let an agent judge it and keeps the worktree. It also starts no agent there: a failed check gets no second try, and a change you send back at that time waits for a decision again, which still counts as one of the two times. Whipster does not notice a program that detached itself and no longer holds the output. On Windows it notices no program that was left without holding the output.

The same rules hold after a restart. Whipster keeps the agents and checks at work in `~/.whipster/programs.json`, with their process id and start time. When one still runs after Whipster crashed or was killed, the report of its task says so. Whipster does not end such a program after a restart, because its id may already belong to another one. On Linux and macOS it also finds what an agent or a check left running after its own end, on Windows only the process that Whipster started itself. The first run of an agent with its own command in `commands` is not covered: that command makes the worktree itself, and Whipster learns where it is only at the end.

A worktree in which `prepare` had not finished when Whipster closed or crashed is never used: no agent starts there and there is no change in it to decide about. Whipster removes it at the next start. While a program may still run there, the report names the folder and Whipster removes it at a later start.

**Files that changed after the check**: Whipster remembers the content of the change at the moment the check passed. When the files differ later, it refuses to accept them and no agent judges them. Send the change back or reject it. To accept it anyway, the lead calls `decide_change` with `accept` and the reason in `override`; in the Dashboard tab, press **Accept** first, then type the reason and press **Accept anyway**. This does not cover an agent with its own command in `commands`, or tasks from older versions.

A check counts as one that could not run only when:

- its shell did not start,
- a setup step before the check failed, such as `npm ci` in `npm ci && npm test`, so the check itself did not start,
- it ended with code 126 or 127, or on Windows with 9009 or the message that a command is not recognized,
- its last lines say that `JAVA_HOME` is missing or wrong,
- on Windows, `bash` started the Windows Subsystem for Linux and that has no distribution,
- on Windows, the check reached a step that starts with `bash` and there is none, or only the one of the Windows Subsystem for Linux. Whipster says so and does not start that step, also when that subsystem has a working distribution. The steps before it run, and when one of them fails, that failure counts. A `bash` behind another operator, or one with another way out, as in `npm test || bash report.sh` and `bash check.sh || npm test`, is left to the shell.

It stays a failed check when the output shows test results, except in a failed setup step. It also stays failed when the change itself may be the cause: the agent changed a dependency or build file, such as `package.json`, or a file named in the check or its last lines, or the project's own install script broke. When the evidence is not clear, the check stays failed. A missing Java or a `bash` without a distribution is the agent's failure only when it changed a file named in the check or its last lines, or a file of the program in the failed step: `package.json` and the like for npm, pnpm, yarn and bun, Gradle files for `gradlew`.

The report to the sender, the task and the Dashboard tab show which step failed, its exit code, signal or that time ran out, and the end of its output, at most about 3000 characters. In them and in the text of every report from a background agent, Whipster hides common kinds of tokens, private keys, passwords, also in addresses, and the values of environment variables whose names look secret. This cannot catch every secret, so do not print secrets in a check.

An environment error never starts another round of the agent. Steps are told apart only in a check that joins them with `&&` and has no other operators. An outcome that is not the agent's fault does not lower its place in a **smart** pool.

**Accepting anyway**: after a check that failed, timed out or could not run, the lead can call `decide_change` with `verdict` `accept` and `override` set to the reason. In the Dashboard tab, type the reason and press **Accept anyway**. Whipster records who accepted (`acceptedBy` in the results) and why, in the report, in the task and in the results in `tasks.json`. Without a reason the change is refused. After any other end without a passing check, such as a missing final report, an error, a stop or a restart, it is refused also with one. When you decide about changes in a pool, the lead cannot override. An agent that Whipster started never can, neither for its own change nor for its parts, and an agent chosen to decide only sees changes that passed.

Whipster also removes some causes itself:

- On Windows, when the first `bash` on the path is the one of the Windows Subsystem for Linux or there is none, agents and checks get the `bash` of Git for Windows, if it is installed.
- `uv venv` in a check runs with `--allow-existing`, so it reuses the environment from an earlier try. Write `uv venv --clear` to start with an empty one, as in `uv venv --clear && uv pip install -e . && uv run pytest`.
- Checks get the environment of Whipster. After you set `JAVA_HOME`, restart Whipster.

With [your own command](runners.md) your program runs the check and reports the outcome, so the evidence above is not used, and the check shares the 90 minutes with the agent.

## When Whipster restarts

Background tasks survive an update or a planned restart. When you choose **Quit** in the tray, or the service without a window gets `SIGTERM`, Whipster stops its agents, waits up to 15 seconds until they end and saves which ones did. After the next start, once the limits are read:

- An interrupted task returns to the queue under the same id, with the same role, difficulty, check, `prepare` command and shared folders, ahead of tasks sent later. The agent that began it goes first, and in a pool that asks only agents named in the approval can take it.
- A task with a check continues in the same worktree, and one with `output` in the same folder. The agent is told that the work is unfinished and must be reviewed first. When `prepare` had not finished, the task gets a new worktree and prepares it again. A task that only reads starts again, and so does one of an agent with its own command; the report then names the worktree it left.
- Queued tasks keep their place, and the same rule about the approval holds for them. The interrupted run is in the results once, as **Whipster closed**, and uses up no round of corrections.
- The lead calls `wait_for_result` with the same id. A lead that is waiting while Whipster closes is told to do so.

A task ends as not finished instead when:

- Whipster crashed, was killed or the agent did not end in time. On Windows it is enough that nothing confirms the end of all its processes. The old agent may still be working, so nothing starts in its worktree. Queued tasks end too after a crash or a kill, except those that wait for a limit reset. Shutting down Windows, or an installer that closes Whipster by force, counts as a kill, so quit Whipster first.
- it had already returned once and was interrupted again.
- it is a part passed on by another task, or was handed to an open session.
- its worktree or project folder is gone, or its role has changed. The report says which.

After the first three, you can still send a change with a check back or reject it, as long as its worktree exists.

## Passing work on

A background agent can be allowed to pass parts of its task to other background agents. It is off by default. Two things are needed: the pool allows it (`"delegate": true`), and the lead asks for it with `delegate: true` in `send_task`. The approval, when there is one, says so.

- Such an agent sends parts only to background pools of the same flow, inside the folder of its own task. This also works when that folder is a Git worktree outside the allowed folders, as long as the lead's own folder is allowed; the lead's other projects stay closed to it, and so do other worktrees of the repository, unless they lie in the lead's allowed folder. Its parts cannot pass work on again.
- You are asked as for the lead: when the pool asks, or a check command is new and either you decide in that pool or the command is one of the [exceptions](#check-commands).
- One task can start at most 16 parts in total, with at most 8 open at once. The Normal and Turbo limits still count. In Normal the agent that passes work on is busy, so a part goes to someone else.
- A part without `check` and `output` reads the folder the agent works in, with its uncommitted changes. A part with `check` or `output` starts from the project itself (with `check` from the last commit), so it does not see them, and an accepted change goes to the project folder.
- A part never waits in a queue. When nobody is free, it is refused and the agent does the work itself or tries later. The same holds when a part moves to another agent or is sent back.
- When the task ends in any way, its unfinished parts are stopped. Their changes stay and wait for a decision.
- The agent never accepts or rejects a change of its part. While it runs, it may only send it back with notes, within the same two rounds, or leave it. The lead of the task decides, or the agent chosen to decide in the pool of that part, or you in the Dashboard tab.
- The report of the whole task ends with one line for each part, and says which reports the agent did not read. The Dashboard tab shows parts under their task; stopping the task stops them.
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

Set `settings.rolesDir` in `~/.whipster/config.json` to a folder such as `C:/example/roles`. Put instructions in `example-role.md`. Names use 1–40 lowercase ASCII letters, digits or hyphens. `list_agents` lists the names. With `"role": "example-role"` in `send_task`, Whipster reads the file on the host and puts its contents before the task. The agent receives the text even in a sandbox. A role may have at most 20000 characters, apart from the limit of the task; a longer one is refused with its size. The approval shows the start of the role, and **Full role text** opens all of it. If Whipster restarts while a task is open and its role has changed or is gone, the task is stopped instead of started with other instructions.

A decision about a change rates the task by itself, whoever makes it: accept gives `accepted`, redo `rework` and reject `rejected`. A decision that fails records nothing. A task that was sent back once stays `rework` after a later accept, and `rejected` always wins. This also holds for a `rework` or `rejected` the lead gave before the decision: a decision keeps the outcome or makes it stronger, never weaker. An `abandoned` given before the decision gives way to its outcome. The cause and note stay only if the outcome stays the same. A new outcome from a decision has no `cause` until the lead gives one.

The lead can call `rate_task` with `{"id":"1","outcome":"accepted","cause":"none"}` and an optional `note`, to add the cause and note or to rate a task without a change, such as a review. The latest rating replaces the previous one in `tasks.json`. It cannot turn `rework` or `rejected` from a decision into `accepted`: Whipster then keeps the outcome, saves the cause and note, and says so. `abandoned` is always possible. The report asks the lead for a rating only when there is none and no change waits for a decision. Use `decide_change` separately to apply a change.

## When the whip stops

The whip stops after three uses per prompt, at a question, in plan mode and during background work. After one reminder it stays quiet until the agent asks for approval, starts a subagent, updates its plan, you send a new prompt or a minute has passed. Other tool calls do not count, because the hooks do not report them. A question counts when the end of the reply asks one, even if a list of options or a closing quote follows, and a question mark in code or a URL does not. A whip you trigger yourself always lands.
