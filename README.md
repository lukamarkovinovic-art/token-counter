# token-counter

**Know how much room you have left in Claude Code, and why it's going.**

A mod for Claude Code that puts one line above the prompt box:

```
Tokens: 84k / 150k (56%)  ·  5h 76% · full in ~48m  ·  weekly 31% · resets in 2d 2h
```

![The line above the prompt as usage grows: countdowns turn into forecasts, then the limit warning](docs/band.gif)

<sub>Sped up, with sample usage data.</sub>

- **Context:** how many tokens the conversation uses, against the limit you set with `/token-limit` (150k by default). How full the model's context is, `/token-usage` shows.
- **Plan limits, with a forecast:** how much of your 5-hour and weekly limits you have used, and **when each will run out at your current pace** (`weekly 71% · full in ~1d 4h`). If you're on track to hit one before it resets, you get a warning: about 30 minutes ahead for the 5-hour limit, a day ahead for the weekly one. If you're not, the line counts down to the reset instead.
- **`/token-usage`:** where the tokens go. By category, by tool, by MCP server, with tips on what's worth trimming, including the lists of skills and connector tools that ride along on every request.
- **Warnings** when the conversation passes a limit you set, and at 80% of each plan limit.

Everything runs locally. The mod sends nothing anywhere and makes no extra API requests.

![The line above the prompt and the output of /token-usage](docs/demo.gif)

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
Context: 110k of 200k (55%)

Where it goes:
  Messages                 71k   65%
    tool results           50k
    Claude's replies        7k
    tool calls              6k
    your messages           5k
    attachments             3k
      edited text file      2k
      todo reminder         1k
  MCP tools                14k   13%
  System tools             12k   11%
  Skills                   10k    9%
  System prompt             3k    3%

Heaviest tools in this conversation:
  Read                     39k
  Bash                     15k

MCP servers (sent with every request):
  linear (2 tools)         12k
  slack (1 tool)            2k

Tips:
  - Tool output is 45% of the context. Big file reads and long command output are the usual cause: ask for a range of lines or a summary instead.
  - The linear MCP server adds 12k to every request. Turn it off for this session if you are not using it.
  - The list of your skills adds 10k to every request, used or not. Turn off what this project does not need: plugins in /plugin, single skills in /skills.
```

## How it works

Claude Code runs mods in a sandbox with no file system or network access of their own. Everything goes through the engine's API, `$`. This mod uses only what Claude Code already measures:

- **Token counts** come from `session.measure`, the same event that feeds Claude Code's status line. They are the input tokens of the last API response (uncached, cache-written and cache-read together), not an estimate.
- **Plan limits** come from the rate-limit headers of that same response: the percentage used and the reset time for each window.
- **The forecast** keeps the 5-hour readings from the last 30 minutes and fits a straight line through the first and the last one. That gives your pace in percent per minute, and from there the time to 100%. Three rules keep it honest:
  - no estimate from less than 3 minutes of history, or from a rise of less than 2 points (readings are whole percents, so one point may be rounding);
  - if the window resets before you'd hit the limit, it shows the reset countdown instead;
  - when usage drops, the window has reset, so the history starts over.
- **The weekly forecast** works the same way on a longer history: the last two days, kept in the mod's own storage so it carries over between conversations. It needs at least a day of it, so that nights count too and one busy afternoon doesn't look like trouble. The week starts at 0%, which gives a fresh install something to measure from. The warning comes once a week.
- **`/token-usage`** asks for the same breakdown `/context` uses, in its `summary` mode. That mode estimates locally, so the command never sends a token-counting request. Tips appear only past fixed thresholds (`TIPS` in [`hooks/lib.ts`](hooks/lib.ts)): tool output over 40% of the context, an MCP server over 10k, the list of skills over 8k, the names of connector tools over 8k, memory files over 10k, the context over 60% full.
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
