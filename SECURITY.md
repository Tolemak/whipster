# Security

## Supported version

Only the latest release gets security fixes.

## Report a problem

Use [private vulnerability reporting](https://github.com/Tolemak/whipster/security/advisories/new) on GitHub. Do not open a public issue.

Include the Whipster version, the system, the agent tool and the steps to repeat the problem. Remove tokens, prompts and private paths first. Never attach `~/.whipster/bridge.json`.

## Scope

In scope:

- the app, the local bridge, the hooks and the MCP server in this repository
- a command approved automatically although the rules should stop it
- a check that starts without a question although it is not a plain check
- a web page or another user of the computer reaching the bridge
- a change to agent settings that loses or damages your own entries

Out of scope:

- faults in Claude Code, Codex, Grok, OpenCode or their sandboxes: report them to their makers
- the missing code signature of the installers, which is known
- a program that already runs with your full user rights, because it can do the same without Whipster
- commands you allowed yourself, in the panel or in the settings

## Threat model

Whipster runs with your user rights. It trusts you, your user account and the config in `~/.whipster`. It has no sandbox of its own.

### Local bridge

The hooks and the MCP server talk to the app over HTTP ([electron/server.ts](electron/server.ts)).

- It listens only on `127.0.0.1`, on a port the system picks.
- Each start makes a new random 32-byte token. A request without it gets a 401, and so does any request with an `Origin` header, which stops web pages.
- The port and token are in `~/.whipster/bridge.json`. On macOS and Linux the file is readable only by you. On Windows it has the access rights of your profile folder.
- Traffic is not encrypted, but it does not leave the computer.

What stays open: any program that can read this file and reach the port can use the bridge. It can report made-up sessions and, with the router on, pass tasks to your agents. This includes a sandboxed agent if its sandbox lets it read your home folder and open local connections.

### Agent settings

**Connect** changes the settings of an agent tool ([electron/integrations.ts](electron/integrations.ts), [electron/store.ts](electron/store.ts)). It shows the path and asks first.

| Tool | File | Copy of the old file |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `.whipster.bak` next to it |
| Codex | `~/.codex/hooks.json` | `.whipster.bak` next to it |
| Grok | `~/.grok/hooks/whipster.json`, only for Whipster | on connect, not on disconnect |
| OpenCode | `~/.config/opencode/plugins/whipster.js`, only for Whipster | none |

- The hooks run `node` with a script from `~/.whipster`, with your rights. Whoever can change that script can run code as you.
- A file that is not valid JSON is left alone.
- There is one backup per file. Each later change replaces it, so it is not a history. It holds everything the old file held, including any secrets.
- When Whipster starts, it updates the hooks of connected tools and the OpenCode plugin without asking again.
- **Connect router** runs the `mcp add` command of the tool after showing it. Whipster makes no backup for that step.
- **Disconnect** removes the hooks. The router entry of Claude Code, Codex and Grok has its own button. `~/.whipster` and the backups stay.

### Automatic approvals

Rules are in [src/core/policy.ts](src/core/policy.ts). When approvals are on for a tool, listed commands run without a question. So do Whipster's own MCP tools and `Read`, `Glob` and `Grep` inside the session folder, except for names that look like secrets.

- The check reads the text of the command. It does not follow symbolic links, so a link inside the project can point outside it.
- The list of secret names is a set of patterns. It will miss some files.
- The names are checked in the path and the file filter of a request. A `Grep` over a whole folder without a filter runs without a question and can show lines from any file the tool searches there.
- Listed test and lint commands run the code of the project. Remove them for projects you do not trust.
- If the app is closed or you do not answer within a minute, the tool shows its usual prompt. With `--headless`, requests the rules do not allow are denied.

### Check commands and background agents

The router is off until you turn on a flow. Then an agent can pass a task with a check command, and Whipster runs both ([electron/jobs.ts](electron/jobs.ts), [src/core/router.ts](src/core/router.ts)).

- **A check runs project code with your rights**, in a shell and without a sandbox. That includes code the background agent has just written. A separate Git worktree keeps changes apart. It does not limit what a program can read, write or send.
- Agents and checks get the environment variables of Whipster, except a few that belong to Claude Code and Codex. Do not start Whipster from a shell with secrets in its environment.
- When the lead or another agent decides about changes, which is the default, a check starts without a question unless a rule in [src/core/check.ts](src/core/check.ts) stops it. This is a list of what is stopped, not of what is allowed: for example `sudo`, publishing, paths outside the project, pipes, inline code, and cloud, infrastructure, account and database tools such as `terraform`, `kubectl`, `aws`, `gh` or `psql`. A program that is not on the list starts, and so does a script in the project, unless its name says that it publishes, deploys or the like. Whipster does not read what a script does. `npm ci && npm test` starts too, and it runs install scripts. A pool can still ask about each task.
- Filters and drivers configured in the project's Git setup can run when Whipster works with a worktree, with your rights.
- Whipster turns off repository hooks for its own Git commands.
- The lead can accept a change whose check failed or could not run, but only with a reason, which Whipster records. An agent that Whipster started cannot. To keep this decision yourself, choose **me** under **Decides about changes** in the pool.
- When you decide about changes, you approve each check command once per folder.
- A `prepare` command, which runs in the worktree before the agent, follows the same rules and approval as a check. Folders from `share` are linked only after it succeeds, so it cannot change the real data through them. It still runs with your rights, like a check.
- With `output`, the agent works in the real project folder with a shell and the network. You approve this once per folder. Whipster reports changed project files afterwards. It does not prevent the change.
- Folders passed with `share` are linked, not copied. What an agent writes there changes the real data.
- The limits of a background agent come from the flags in [src/core/runners.ts](src/core/runners.ts) and from the tool itself.
- Text in a repository or a report can mislead an agent, also the one that judges a change. For projects you do not trust, set the pool to ask and decide about changes yourself.
- Your own programs under `commands` in the config, and role files, are trusted as they are.

### Data and network

- Tasks and reports are plain text in `~/.whipster/tasks.json`. Rejected changes stay as patches in `~/.whipster/runs`. A worktree with files that Git ignores, or of a rejected change with a Git repository inside, also stays there until you delete it. Dependencies, caches and build output, such as `node_modules`, `.venv`, `.cache`, `dist` or `*.pyc`, do not count: when nothing else is left, they are deleted with the worktree.
- Whipster reads the Claude Code and Codex logs to count tokens, and the cc-switch database if there is one. The logs also hold your conversations, but Whipster keeps only the numbers.
- It reads the list of running processes and does not send it anywhere.
- Routed tasks, with changes and check output, go to the agents in the pool.
- Whipster itself downloads only a price list from `models.dev`, once a day. Every 5 minutes it starts the agent tools to ask for their limits. It does not read your passwords or login tokens. The tools use the network on their own.
