# Background commands

[Polska wersja](runners.pl.md) · [Router and settings](router.md)

Without `check` or `output` the agent only reads. With `output` it can run commands in the project and save results in the named folder. With `check` Whipster gives it a separate Git worktree and one more try if the check fails. Claude Code and Grok get 80 turns to read or run commands, or 200 to edit. If they reach the turn limit and give a session ID, Whipster resumes once for 40 turns to finish the work and write the report.

You see the answer as plain text. Whipster adds up the tokens from both attempts, including resumes. For Claude Code and Grok it counts input, output and cache writes, skipping cache reads. For Codex it reads `tokens used`. A missing count stays unknown.

## Your own command

In `~/.whipster/config.json` you can replace the built-in command for `claude`, `codex`, `grok` or `opencode`. Here is an example with a script of your own.

```json
{
  "commands": {
    "codex": {
      "read": ["node", "/tools/worker.mjs", "read", "{folder}", "{run}", "{brief}"],
      "edit": ["node", "/tools/worker.mjs", "edit", "{folder}", "{run}", "{brief}", "{check}"],
      "report": ["summary", "log"]
    }
  }
}
```

Give both `read` and `edit`. The first item is the program, followed by its arguments. Whipster starts it in the task folder without a shell. Each placeholder takes up a whole argument.

- `{folder}` is the task folder.
- `{run}` is a unique name such as `whipster-1a2b3c4d`.
- `{output}` is the project-relative results folder for the optional `run` command. If you omit this command, Whipster uses its built-in one.
- `{model}` and `{effort}` come from the selected tier. Whipster skips each empty value and the flag immediately before it.
- `{brief}` is a temporary file with the task. Read it before the command exits.
- `{check}` is the whole check command for an edit. Your program creates the separate worktree, runs the check and handles retries itself. Leave the changes there for a decision. Whipster cannot run `prepare` in a worktree that your program makes, so tasks with it go to other agents.

## Passing work on

Of the built-in commands, only the one for Claude Code can pass work on: for such a task Whipster also allows the Whipster tools `list_agents`, `send_task`, `wait_for_result`, `read_change` and `decide_change`. The router must be connected to Claude Code. The built-in commands for Codex, Grok and OpenCode do not give their agent this access to the router, so Whipster refuses `delegate` for them. With your own command Whipster trusts it to do this.

For a task that may pass work on, Whipster sets `WHIPSTER_DELEGATE=1` and `WHIPSTER_RUN_TOKEN` in the environment of your command. Your command must pass both to the agent's MCP bridge and to nothing else: not to the check command, logs, files, reports or command arguments. The token works only for this run. Without both variables the bridge refuses every call. Such an agent can list agents, pass parts of its task on and wait for their reports; [router and settings](router.md#passing-work-on) says what limits it has.

## What to print

Print a plain report or one JSON object on standard output. Send logs to standard error. Exit with zero on success and a nonzero code on failure.

```json
{
  "tokens": 1234,
  "stopReason": null,
  "tests": "pass",
  "limit": "",
  "worktree": "/runs/whipster-1a2b3c4d",
  "removed": false,
  "summary": "/runs/cart.md"
}
```

- `tokens` is the total for this run. Omit it if unknown.
- `stopReason` is `null` for a normal finish. Use `max-turns` for exhausted turns, `permission` for missing approval, `limit` for exhausted quota or `timeout` for elapsed time. The Dashboard tab and the MCP report show this reason even if a check also failed.
- `tests` says whether the check passed (`pass`), failed (`fail`), could not run (`not run`) or was absent (`none`). Use `not run` with exit code 0 and a written report when the check could not start, for example because a tool is missing; Whipster then shows "check could not run". Use `fail` when you are not sure. On a failed run, nonempty `limit` text such as `until 5 pm` indicates exhausted quota and takes precedence over `tests`. Without `limit` and `stopReason`, and when `tests` is not `fail`, Whipster looks for a limit only in the last line of standard error, and only when that line reads like an error, such as `ERROR: usage limit reached` or `HTTP 429 Too Many Requests`. A warning that a limit is near does not count. For a retained edit with a check command, return `tests` set to `pass` after a successful check. Exit code 0 alone does not allow acceptance. If your program exits with zero and leaves such an edit without `pass` or `fail`, a `stopReason` or a report file with text, Whipster shows "no final report" instead of a failed check. The worktree stays; you cannot accept the change, but you can send it back.
- `failedCheck` is optional and describes a failed check or one that could not run: `{"step": "npm test", "code": 1, "signal": null, "timedOut": false, "output": "..."}`. Whipster hides secrets in it and keeps the end of the output. Without it the report says that your command did not name the step, and shows how the command ended and the end of its error output.
- `worktree` is the absolute path of the separate worktree. Omit it for a read. Set `removed` to `true` if you deleted it.
- `report` in the config lists field names in order. Here Whipster takes the first nonempty path from `summary` or `log`. Use absolute paths to UTF-8 files. If the file is missing, unreadable or empty, Whipster shows the printed output. The agent that sent the task gets at most about 8000 characters, with the middle left out. A report cut this way ends with the path of its file, so keep the file after the run.
