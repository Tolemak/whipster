# Usage

[Polska wersja](usage.pl.md) · [↑ README](../README.md)

![Account limits and daily cost (sample data)](usage.png)

The **Usage and results** tab shows what is left of each subscription and what you have spent. Below are the [results of the router](router.md).

- Claude Code, Codex and Grok report their own limits. Whipster asks the tools themselves every 5 minutes and never reads your passwords or tokens.
- OpenCode does not share its limit, so you type it in.
- Tokens are counted from the Claude Code and Codex logs on this computer. Daily sums are kept even after the logs are deleted. If you use cc-switch, its local database is read too.
- The cost is an estimate at API prices downloaded from [models.dev](https://models.dev) once a day, not what your subscription charges.
