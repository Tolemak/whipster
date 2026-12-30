# Contributing

For a larger change, open an issue first. Report security problems as described in [SECURITY.md](SECURITY.md).

## Setup

You need Node.js 26 or newer and Git. The app runs on the Node.js 24 bundled with Electron, and the hooks in `bridge` run on the Node.js of the user, 24 or newer. Code in `electron` and `bridge` must work on Node.js 24, so `@types/node` stays at 24.

```sh
npm ci
npm start
```

Quit an installed Whipster before you start one from source. To see the app at work you need no agent: see [Demo](#demo).

The app uses `~/.whipster` and the settings of your agent tools. To keep yours untouched, point two variables at empty folders before `npm start`: `WHIPSTER_HOME` for Whipster's own data and `WHIPSTER_PERSON` for the home folder with the agent settings. **Connect router** still changes your real settings, because it runs the agent tool itself.

| Folder | What is in it |
| --- | --- |
| `src/core` | rules, router and session logic, without Electron |
| `src/ui` | the panel |
| `electron` | the app, the bridge, settings files and background jobs |
| `bridge` | the hook, the MCP server and the OpenCode plugin that agent tools run |

## Checks

All four must pass:

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Lint treats warnings as errors. `npm test` also fails when coverage of lines, functions, branches or statements drops below 80%.

## Tests

- Tests use Vitest and sit next to the code as `*.test.ts` or `*.test.tsx`.
- Test what a user or an agent tool gets. Name the result in a sentence, such as "leaves a patch behind when it is rejected".
- Check values, not only that something exists or was called.
- For a bug, add a test that fails without the fix.
- Tests must not need a real agent, an account or the network. `electron/jobs.test.ts` shows how to put a fake agent on `PATH`.
- Use a temporary home from `electron/test-home.ts`. Never touch the real one.

## Demo

The demo lasts 60 seconds and plays `scripts/demo-scenario.mjs` in the real app with made-up agents and projects. It works in a temporary folder that is removed at the end and does not touch your Whipster or agent settings.

1. `npm run demo` plays it in a window.
2. `npm run capture` records it as numbered frames in `release/demo-frames`. On Linux without a display: `xvfb-run -a -s "-screen 0 1280x1024x24" npm run capture`.
3. `npm run video` turns the frames into `release/demo.mp4`. It needs [ffmpeg](https://ffmpeg.org/download.html) on `PATH`.

Where Linux does not let Electron start its sandbox, add `-- --no-sandbox` to the first two commands. `npm run stills` makes the pictures in `docs` again.

## Add a runner

A runner is the command that starts an agent in the background.

To use your own command for Claude Code, Codex, Grok or OpenCode, you need no change here. Set it in the config file: [background commands](docs/runners.md).

To support a new agent tool, start with these files:

1. `src/core/types.ts`: its name in `CLIENTS` and `SOURCES`.
2. `src/core/runners.ts`: commands to read, run and edit, and the model flag. The read command must not be able to change files.
3. `electron/jobs.ts`: how to read its report, tokens and stop reason, if plain text is not enough.
4. `src/core/connect.ts` and `electron/integrations.ts`: its hooks, its settings file and how it adds the MCP server.
5. `src/core/normalize.ts` and `src/core/replies.ts`: its events and the replies it understands.
6. `bridge/config.schema.json` and `src/i18n.ts`: its name in the config and the panel.

`npm run typecheck` points to most other places. Add tests with a fake agent, and say in the pull request whether you tried the real tool and which version.

## Pull requests

- One topic per pull request.
- Texts in the panel exist in English and Polish in `src/i18n.ts`. The README and the guides in `docs` also have a `.pl.md` version. Say so if you need help with the Polish one.
- Add a line to [CHANGELOG.md](CHANGELOG.md) when users will notice the change.
- By contributing you agree that your work is under the [MIT license](LICENSE).

## What will not be accepted

- moving the mouse or reading the screen
- an AI model that answers approvals in the user's sessions
- reading passwords or tokens of the agent tools
- telemetry, or a new network address without an issue first
- automatic approval of commands with shell operators, variables, paths outside the project or names of secret files
- a bridge that listens outside `127.0.0.1` or works without the token
- commits or pushes made by Whipster in the user's project
- a check made weaker or a test removed only to get a green result
