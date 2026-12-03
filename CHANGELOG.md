# Changelog

## 0.4.1 – 2026-12-03

### Fixed
- The warning at 80% was shared by both plan limits, so with the weekly limit past 80% the 5-hour one never got its own. Each limit now has its own warning, which names it.
- A rise of a single point could set off a false "you will hit your 5-hour limit" warning. Readings are whole percents, so a forecast now needs a rise of at least 2 points.

## 0.4.0 – 2026-12-03

### Added
- **Forecast for the weekly limit.** The band shows when it runs out at your current pace (`weekly 71% · full in ~1d 4h`) if that comes before the reset, and warns once a week when that is less than a day away. The history behind it is kept between conversations.
- `/token-usage` has two new tips: when the list of skills, or the names of connector tools, add 8k or more to every request, with how to turn off what you don't need.
- `/token-usage` names the three heaviest kinds of attachment under "attachments" (skill listing, deferred tools and so on), since that one line can be the biggest part of the context.
- A `LICENSE` file (MIT, as `plugin.json` already said).

### Fixed
- The band could show a forecast for a 5-hour window that had already reset, until the next reply.

## 0.3.0 – 2026-12-02

### Added
- **Forecast for the 5-hour limit.** The band above the prompt shows when the limit runs out at your current pace (`5h 62% · full in ~40m`), or when it resets if you are safe (`5h 20% · resets in 2h`). A warning appears when you are on track to hit it within 30 minutes.
- **Countdown to the weekly reset** (`weekly 31% · resets in 2d 2h`), kept current every minute.
- **`/token-usage`** shows where the conversation's tokens go: by category, by tool, by MCP server, with tips on what is worth trimming. It is computed locally and costs nothing.
- `/token-limit` accepts `120.000` and `120,000` as well as `120k` and `120000`.
- Tests (`claude plugin test .`) and a GitHub Actions workflow that validates and tests every push.

### Fixed
- Warnings (context limit passed, 80% of a plan limit) were never shown: the engine drops a toast that has a `key` unless it goes on the notification bar. They now show as normal toasts for 8 seconds.
- The band no longer breaks into two rows in a narrow terminal: it stays on one line and is cut at the end.
- At 100% of the 5-hour limit the band said `full in ~1m` and a forecast warning could appear for a limit already hit. It now shows when the limit resets.
- The forecast kept counting down while you were idle, as if you were still working at the same pace. Idle time now slows the pace, and with no reading for over 30 minutes there is no forecast.
- `/token-usage` listed parts under Messages that were bigger than Messages itself (the engine can count attachments outside it); those are left out. The numbers stay in one column when a label is long.
- Token counts read `1M` instead of `1000k` and `1.5k` instead of `2k`, and `/token-limit 1,5k` means 1500, not 15000.
- The percentage on the band is now the share of your own limit (`84k / 150k (56%)`). It used to be the share of the model's context window, which read as the share of the limit and did not match `/token-usage`, which counts against the smaller compaction window.

## 0.2.0

### Changed
- Translated the interface and README to English; the command is now `/token-limit` (was `/granica-tokena`).

## 0.1.0

- First version: tokens used, share of the context window, 5-hour and weekly plan usage and a cost estimate above the prompt; a warning when the conversation passes a limit you set.
