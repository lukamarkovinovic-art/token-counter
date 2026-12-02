# token-counter

**Know how much room you have left in Claude Code, and why it's going.**

A mod for Claude Code that puts one line above the prompt box:

```
Tokens: 84k / 150k (56%)  ·  5h 76% · full in ~48m  ·  weekly 31% · resets in 2d 2h
```

- **Context:** how many tokens the conversation uses, against the limit you set with `/token-limit` (150k by default). How full the model's context is, `/token-usage` shows.
- **Plan limits, with a forecast:** how much of your 5-hour and weekly limits you have used, and **when the 5-hour limit will run out at your current pace**. If you're on track to hit it before it resets, you get a warning about 30 minutes ahead. If you're not, the line counts down to the reset instead.
- **`/token-usage`:** where the tokens go. By category, by tool, by MCP server, with tips on what's worth trimming.
- **Warnings** when the conversation passes a limit you set, and at 80% of a plan limit.

Everything runs locally. The mod sends nothing anywhere and makes no extra API requests.

<!-- TODO: replace with a GIF of the band and /token-usage (e.g. recorded with Kap or asciinema) -->

## Install

In Claude Code in a terminal:

```
/plugin install token-counter --marketplace lukamarkovinovic-art/token-counter
```

From a shell:

```bash
claude plugin install token-counter --marketplace lukamarkovinovic-art/token-counter
```

In the desktop app: click + next to the prompt box, then Plugins, then Add marketplace with `lukamarkovinovic-art/token-counter`, then Add plugin.

It works in Claude Code: the Code tab of the Claude desktop app and the terminal. It does not work in the regular chat on claude.ai.

## Usage

The line above the prompt appears on its own after the first reply.

| Command | What it does |
| --- | --- |
| `/token-usage` | Shows where this conversation's tokens go, with tips |
| `/token-limit 120k` | Sets the token limit for the warning (also `120000`, `120.000`). Remembered across conversations |
| `/token-limit` | Shows the current limit. The default is 150k |

Example `/token-usage` output:

```
Context: 100k of 200k (50%)

Where it goes:
  Messages                 71k   71%
    tool results           50k
    Claude's replies        7k
    tool calls              6k
    your messages           5k
    attachments             3k
      skill listing         2k
      edited text file      1k
  MCP tools                14k   14%
  System tools             12k   12%
  System prompt             3k    3%

Heaviest tools in this conversation:
  Read                     39k
  Bash                     15k

MCP servers (sent with every request):
  linear (2 tools)         12k
  slack (1 tool)            2k

Tips:
  - Tool output is 50% of the context. Big file reads and long command output are the usual cause: ask for a range of lines or a summary instead.
  - The linear MCP server adds 12k to every request. Turn it off for this session if you are not using it.
```

## How it works

Claude Code runs mods in a sandbox with no file system or network access of their own. Everything goes through the engine's API, `$`. This mod uses only what Claude Code already measures:

- **Token counts** come from `session.measure`, the same event that feeds Claude Code's status line. They are the input tokens of the last API response (uncached, cache-written and cache-read together), not an estimate.
- **Plan limits** come from the rate-limit headers of that same response: the percentage used and the reset time for each window.
- **The forecast** keeps the 5-hour readings from the last 30 minutes and fits a straight line through the first and the last one. That gives your pace in percent per minute, and from there the time to 100%. Three rules keep it honest:
  - no estimate from less than 3 minutes of history, or while usage isn't rising;
  - if the window resets before you'd hit the limit, it shows the reset countdown instead;
  - when usage drops, the window has reset, so the history starts over.
- **`/token-usage`** asks for the same breakdown `/context` uses, in its `summary` mode. That mode estimates locally, so the command never sends a token-counting request. Tips appear only past fixed thresholds (`TIPS` in [`hooks/lib.ts`](hooks/lib.ts)): tool output over 40% of the context, an MCP server over 10k, memory files over 10k, the context over 60% full.
- **Cost** is Claude Code's own client-side estimate at list price. It is labeled as an estimate because it is not a bill. On a subscription, usage inside the plan isn't billed in dollars at all.

The logic that does the arithmetic (forecast, breakdown, parsing) lives in [`hooks/lib.ts`](hooks/lib.ts) as pure functions with no engine calls, so it can be tested on its own. [`hooks/register.tsx`](hooks/register.tsx) wires it to the engine: the commands, the warnings and the line above the prompt.

## Development

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

The tests in [`hooks/lib.test.ts`](hooks/lib.test.ts) cover the arithmetic. The ones in [`hooks/register.test.tsx`](hooks/register.test.tsx) run the mod against Claude Code's test engine with a mocked clock: they check the line above the prompt on the terminal and desktop surfaces, the warnings and both commands. GitHub Actions runs both on every push.

To try a change live, start Claude Code with `claude --plugin-dir .` from this folder. Saving a file reloads the mod.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

MIT
