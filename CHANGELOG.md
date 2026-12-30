# Changelog

## Unreleased

- A background agent can run the tests itself from the start: `send_task` takes `prepare`, one command such as `npm ci`, and Whipster runs it in the fresh worktree before the agent, under the same rules and approval as the check. When it fails, takes too long or changes files that Git does not ignore, no agent starts and the report says why. Folders from `share` are linked only after it succeeds. See the [router guide](docs/router.md).
- With `later: true` in `send_task` a task is saved instead of started. It starts by itself when a weekly limit would otherwise be lost, by the setting **Use up a limit that resets within (h)**, or when you press **Start now** in the new list **Saved for later** in the Dashboard tab. A saved task keeps its `check` and `prepare` commands, and a new or forgotten one holds back the automatic start. The [router guide](docs/router.md#tasks-saved-for-later) has the rules.
- One notification says that a session at work has been silent for 10 minutes, and one reminder that a session has waited for you for 15 minutes. New activity starts both counts again, also a new line in the transcript of a waiting session.
- `npm run demo` starts its own Whipster and plays 60 seconds with made-up agents: a consent, a task passed on, its checked result and a switch to another agent near a usage limit. It works in a temporary folder and no longer needs Whipster open in another terminal.
- **Waiting for you** holds and counts only what you decide: approvals and changes of pools where you decide. Changes left to an agent are in a closed list, **Undecided changes of agents**, where you can still decide about each one or reject all.
- A reading task can work on an exact commit: `send_task` takes `commit`, a full or short hex SHA, and the agent reads it in a temporary worktree instead of the live folder.
- A task shows a short title, which agents now give in `send_task`. The full text opens on a click.
- Sessions, tasks and the figures next to the catgirl are named after the Git repository, also in a worktree. The full path is in the tooltip.
- Two new settings in the **Usage and results** tab, both off by default: a weekly reserve per subscription, below which an agent goes last, and hours before a reset in which smart pools use up a limit first.
- The **Router** tab shows agents in the order these settings give, and the arrow in a pool with your own order moves the right agent.
- A task with shared folders goes to an agent that can take them, and Whipster refuses it before asking you when there is none. Until now such a task could start and fail.
- On Linux and Windows, running sessions reconnect after a restart on their next tool call when no hook was missed and the agent process has the same id and start time, which Whipster checks again on every tool call. On macOS, or when a session was not reconnected or was dropped, send one more message in it. A new session in the same process drops the reconnected ones that have sent nothing since the restart, and a session continued by another process takes the folder of that process. The [router guide](docs/router.md) lists the exceptions.
- Connecting and disconnecting a tool no longer removes a hook of yours whose file name only contains `whipster-hook.mjs`, such as `my-whipster-hook.mjs`.
- An event in the hooks of a tool whose value is not a list is kept as it is. When Whipster needs that event, it refuses to connect and names it, instead of replacing the value.
- A check that calls a cloud, infrastructure, account or database tool, such as `terraform`, `kubectl`, `aws`, `gh` or `psql`, no longer starts without a question. Local uses such as `terraform validate`, `helm lint` and `ansible-playbook --check` still do, and so do scripts in the project.
- On macOS and Linux only you can open the `~/.whipster` folder. Whipster also corrects a folder that already exists.
- The OpenCode plugin of a connected OpenCode is brought up to date when Whipster starts, like the hooks of the other tools.
- When a background agent leaves files that Git ignores, such as `results.csv`, Whipster keeps its worktree and names the files in the report. Until now they were deleted without a word. Dependencies, caches and build output still go.
- Background runs are safer: programs come only from `PATH` on Windows, Whipster's own Git commands skip repository hooks, links are taken out before a worktree is deleted on Windows, and the time limit always ends a task.
- A report says when Whipster could not compare the project files before and after a run.
- The README and the guide lead to a first session step by step and say what was tried with real tools.
- The lead reads a change with the new tool `read_change`: the list of changed files, then the patch in pages, with secrets hidden. It also gives a seal. With it, `decide_change` refuses to accept a change that was edited after it was read, for example by tests.
- A decision about a change now rates the task by itself: accepted, rework or rejected. A task that was sent back stays rework after a later accept, and `rate_task` can no longer turn rework or rejected into accepted. It still adds the cause and a note. The report asks for a rating only where one is missing.
- When a background task with a check stops at a usage limit, the next agent continues in the same worktree and is told to review the unfinished work first. Until now it started over and used the limit twice. If the worktree is gone or cannot be used, the task starts again from the last commit. After a timeout the changes can be sent back or rejected, but not accepted. Agents with their own command work as before.
- Background tasks survive an update or a planned restart. On quitting, Whipster stops its agents and waits for them, at most 15 seconds. After the next start each interrupted task returns to the queue once, under the same id, and one with a check continues in the same worktree. Queued tasks keep their place. After a crash, and for parts passed on by another task, nothing changes. The [router guide](docs/router.md#when-whipster-restarts) lists the exceptions. A systemd service needs the new line `KillMode=mixed` from the [guide](docs/headless.md#run-as-a-service).
- A stopped background run ends only when all processes in its group have ended, or after 2 seconds. Until now a helper that ignored the signal could go on for a moment.
- Notices can reach you outside the panel, also without a window: Whipster gives each one as JSON to a command you set as `notify` in `config.json`. It names only the project and what waits. Off by default, see [the guide](docs/headless.md#notices-through-your-own-command).
- One notification when a session at work has been silent for 10 minutes, and one reminder when a session or a change has waited for you for 15 minutes. New activity in the session starts both times again.
- `list_agents` names the folder a session may send work from and the length limits of a task and a check. When one is too long, the refusal gives its real length.
- A task and the notes that send a change back may have 6000 characters instead of 2000. Longer notes, and a reason to accept anyway above 2000, are refused with their real length. Until now they were cut without a word.
- A damaged `tasks.json` is kept under another name instead of being replaced, its task numbers are not used again, and the panel says so. A file that cannot be read, for example because another program locks it, is left as it is: no tasks are saved until the next start, and the panel says so. The panel also says when tasks cannot be saved.
- `list_agents` and the **Usage and results** tab show how old a limit reading is. After 20 minutes without a new one the router treats the limit as unknown.
- The check of a background task has its own time limit of 20 minutes, apart from the 90 minutes of the agent. When a check hangs, Whipster stops it with the programs it started and keeps the change for a decision. The task then says **check timed out**, not that the agent ran out of time. A program can outlive this, for example on Windows when the shell of the check has already ended. When it still holds the output of the check, the report says that it may still run, and the change can be accepted, rejected or judged only after it has ended.
- When an agent or a check has ended but a program it started, such as a dev server, still holds its output, Whipster waits 3 seconds for the rest of the output, stops that program and goes on with the real exit code. Until now the task waited for the whole time limit and counted as out of time. On Windows Whipster cannot find such a program any more: the task still ends, and the report says that a program may still run.
- Accepting a change no longer deletes a folder that the agent made a Git repository of its own, with `git clone` or `git init`. Git keeps only a link to such a folder, so Whipster refuses to accept the change and names the folder. After a rejection the worktree stays, and the message says where. A submodule that did not change is no obstacle. A repository with commits in a folder that Git ignores, such as `dist/prototype`, is not part of the change, so the change can be accepted, but the worktree stays and the message says where.
- Whipster accepts only the files that passed the check. When they changed afterwards, for example because a program left behind by the check still wrote to them, it refuses the change, and only a reason to accept anyway lets it in. No agent judges such a change. Tasks from older versions work as before.
- While a program left behind may still change the files, Whipster starts no agent in that worktree, neither for the second try after a failed check nor when you send the change back. The change waits for a decision, and the report says why.
- Whipster remembers across a restart which agents and checks it started. When one still runs after Whipster crashed or was killed, the report says so, no agent starts in that worktree, and its change waits until the program has ended. On Linux and macOS this also covers a program that an agent or a check left running without holding its output. Until now a second agent could start next to it. After a restart Whipster does not end such a program: end it yourself if it does not end by itself.
- On Linux and macOS Whipster also stops a program that an agent or a check left running without holding its output, such as a dev server that writes to a file. The result of the task does not change, and the change does not have to wait until you end that program. A program that detached itself is not stopped.
- Starting Whipster a second time no longer touches the files of the one that runs. Until now the second start could overwrite `tasks.json` and mark running tasks as interrupted.
- The **Usage and results** tab shows the usage also when `usage.json` cannot be saved, for example on a full disk. The log says why it was not saved.
- An agent that ended in time no longer counts as out of time when its limit passes while Whipster waits for the rest of the output, and its check still runs.
- A background agent counts as out of its limit only when its own result or its last error line says so. Words such as "too many requests" in the output of a test, or a file named `rate_limit`, no longer count, and neither does a warning that a limit is near. A last line such as `HTTP 429 Too Many Requests` counts.
- Stopping an agent while it waits in a router tool, for example with Esc, now ends the wait at once. Until now the call lived on for up to 4 minutes and could swallow a report or a task, or send a task that you approved after the stop. Start a new session to load the current bridge.
- Your **Allow** or **Deny**, an automatic approval and a report reach the agent also when the numbers of the shift, a remembered check or the panel cannot be updated, for example on a full disk. Until now the decision could get lost. The numbers are saved again later.
- When many tasks wait for a limit reset, a new reading saves and shows them once instead of once per task.

## 0.2.0 - 2026-12-24

The first public version. 0.1.0 stayed a draft.

- The Linux version runs without a window on a real computer with Ubuntu 26.04, with Claude Code and Codex. The panel on Linux and the macOS version are still not tested on one.
- The guide says that on newer Ubuntu versions the AppImage turns its sandbox off by itself when there is no AppArmor profile.
- New layout of the panel. **Dashboard** shows what waits for you, approvals and changes together, then sessions at work with the agents they called, queued tasks, closed sections for the rest and the numbers of today. **Router** holds only its setup, **Usage and results** also the results, and **Settings** also the connections.
- The catgirl in the panel walks only along the bottom bar and no longer covers text or buttons. She is bigger there and drives your working agents, shown as small figures with their project names.
- The panel asks before it deletes a setup or a pool, shows the full text of a task, offers a retry when usage cannot be read and no longer scrolls sideways when it is narrow. Theme and language are only in the bottom bar.
- In a pool that does not ask and where an agent decides, any program or script inside the project can be the check: `.venv/bin/pytest`, `cd server && uv run pytest`, `bash scripts/check.sh`. Whipster still asks about dangerous commands, such as `sudo`, publishing, paths outside the project, pipes and inline code.
- The approval request, and the refusal without a window, name the word that needs approval and say how to change the command. The refusal asks the agent to correct the check and send the task again before it does the work itself.
- Claude Code and Grok in the background may run the commands of the approved check themselves, and the task asks them to do it before they end. Commands after `cd` and commands with special characters, such as brackets, commas or `*`, are left to Whipster.
- Sessions that ended without a word no longer look alive: after 2 hours without a sign of life they move to **Inactive sessions**, and their tasks no longer stay open for good. The lists of sessions and of tasks show 10 entries with **Show more**.
- A check that could not run is no longer shown as a failed check. The report says why: a command that was not found, a setup step that failed or Java that is missing. When the reason is not clear, the check stays failed.
- A failed check and one that could not run show the step, the exit code, signal or time limit and the end of the output in the report, the task and the Dashboard tab, with secrets hidden. A command of your own can report the same with `failedCheck`.
- On Windows a check stops at a step that calls `bash` when there is none or only the one of the Windows Subsystem for Linux, and the report says so. The steps before it run, and their failure counts.
- Secrets are hidden in every report of a background agent, also in the raw output of a command of your own. A quoted value is hidden whole.
- A refusal says why: you refused, time ran out, nobody could be asked or the request was withdrawn.
- A session that moved with `cd` into a worktree of a repository elsewhere can still name the folder it was opened in. Whipster remembers that folder once per session.
- `yarn --cwd <folder> test` and the like are no longer taken for an install step, a missing Java or bash counts against a change only when it touched a file of the program that failed or a file named in the command or its last lines, and a renamed file is judged by both its names.
- The results record who accepted a change without a passing check.
- A change whose check failed or could not run can be accepted with a reason, by the lead with `override` in `decide_change` or by you in the Dashboard tab. Whipster records the reason. Without one the change is still refused, and an agent that Whipster started cannot do it.
- An agent that ends without a final report and without a passing check gets "no final report" instead of "failed check".
- On Windows a check uses Git Bash when `bash` would start the Windows Subsystem for Linux.
- `uv venv` in a check reuses an environment that is already in the worktree.
- With your own command, `tests` set to `not run` next to a written report now means that the check could not run.

## 0.1.0 - 2026-12-22

The first release.

### Sessions and approvals

- One panel with the sessions of Claude Code, Codex, Grok and OpenCode.
- Listed commands are approved for you. Other requests wait in the panel, with a system notification. Grok has no approvals, because it has no hook for them.
- Approvals and the whip start enabled for Claude Desktop only. You can limit them to chosen folders.
- A button that brings the window of a session to the front. It works on Windows, is untested on macOS and does not work on Linux.

### The whip

- When an agent ends its turn with planned steps still open, Whipster sends it back to work, at most three times per prompt by default.
- A shift report counts approvals, cracks and tasks finished after a crack. An agent silent for ten minutes is marked.
- A pixel catgirl walks across the session cards. An optional setting lets her walk on the desktop instead, where she shows how many approvals wait. It is off by default.

### Router

- Pools of work with your agents in them. The router picks an agent by the limit it has left and its past results, or in your order. When an agent fails or runs out of its limit, the next one takes over.
- Tasks run in the background or in an open session. Agents pass them on over MCP.
- A task that changes files runs in a separate Git worktree and must pass your check command. Nothing is committed for you.
- A finished change can be accepted, sent back with notes or rejected, by the lead, another agent or you.
- Ignored folders can be shared with the worktree. A task can also write results to an ignored folder of the project.
- Models and effort for light, standard and hard tasks.
- Roles for agents from a local folder, and ratings of finished tasks.
- Your own commands for background agents.
- Tasks and reports are kept after a restart.

### Usage

- Limits left in Claude Code, Codex and Grok. For OpenCode you type the limit in.
- Tokens from the Claude Code and Codex logs, with an estimated cost at API prices. Data from cc-switch is added if you use it.

### Installing and running

- Installers for Windows x64, macOS (Apple silicon and Intel) and Linux x64. They are not signed. The macOS and Linux ones are experimental and not tested on a real computer.
- Whipster starts with the system and waits in the tray. You can turn both off.
- `--headless` runs it on a server without a desktop and denies requests that nobody can answer.
- One config file, `~/.whipster/config.json`, with a schema for editors.
- The panel and the guides are in English and Polish.
