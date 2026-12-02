# token-counter

A mod for Claude Code that shows, right above the prompt box, how many tokens the conversation has used, what share of the context window that is, and how much of your 5-hour and weekly plan limits you have used. When the conversation passes your limit, it warns you. It also warns you when you reach 80% of a plan limit.

It works in Claude Code: the Code tab of the Claude desktop app and the terminal. It does not work in the regular chat on claude.ai.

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

## Usage

- `/granica-tokena 350k` sets the token limit for the warning. The limit is remembered for later conversations.
- `/granica-tokena` shows the current limit. The default is 150k.

The token counts come straight from Claude Code, not from an estimate. Dollar amounts are an estimate, not a bill.

## License

MIT
