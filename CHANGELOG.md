# Changelog

## Unreleased

- In a pool that does not ask and where an agent decides, any program or script inside the project can be the check: `.venv/bin/pytest`, `cd server && uv run pytest`, `bash scripts/check.sh`. Whipster still asks about dangerous commands, such as `sudo`, publishing, paths outside the project, pipes and inline code.
- The approval request, and the refusal without a window, name the word that needs approval and say how to change the command. The refusal asks the agent to correct the check and send the task again before it does the work itself.
- Claude Code and Grok in the background may run the commands of the approved check themselves, and the task asks them to do it before they end. Commands after `cd` and commands with special characters, such as brackets, commas or `*`, are left to Whipster.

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
