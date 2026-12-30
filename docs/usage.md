# Usage

[Polska wersja](usage.pl.md) · [↑ README](../README.md)

![Account limits and daily cost (sample data)](usage.png)

The **Usage and results** tab shows what is left of each subscription and what you have spent. Below are the [results of the router](router.md).

- Claude Code, Codex and Grok report their own limits. Whipster asks the tools themselves every 5 minutes and never reads your passwords or tokens. Below the limits you see how old the reading is. When a tool stops answering, the last reading stays visible until the reset of its limit, or until a new reading when the reset time is not known. After 20 minutes without a new reading the router treats that limit as unknown, or uses the value you typed in within the last 24 hours.
- OpenCode does not share its limit, so you type it in.
- Next to the limits you set when the router holds an agent back or uses it first ([all rules](router.md)):
  - **Skip when at most this is left (%)**, default 10: at or below it the agent is skipped.
  - **Weekly reserve (%)** (not in 0.2.0 yet) for Claude Code, Codex and Grok, empty by default: at or below it the agent goes last, and its weekly limit, for Grok also the monthly one, blocks it only at 0%.
  - **Use up a limit that resets within (h)** (not in 0.2.0 yet), default 0 = off: smart pools prefer an agent whose weekly limit, for Grok also the monthly one, resets that soon with at least 30% left, and [tasks saved for later](router.md#tasks-saved-for-later) start by themselves.
- Tokens are counted from the Claude Code and Codex logs on this computer. Daily sums are kept even after the logs are deleted. If you use cc-switch, its local database is read too.
- The cost is an estimate at API prices downloaded from [models.dev](https://models.dev) once a day, not what your subscription charges.
