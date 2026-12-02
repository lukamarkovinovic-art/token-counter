# Changelog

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

## 0.2.0

### Changed
- Translated the interface and README to English; the command is now `/token-limit` (was `/granica-tokena`).

## 0.1.0

- First version: tokens used, share of the context window, 5-hour and weekly plan usage and a cost estimate above the prompt; a warning when the conversation passes a limit you set.
