> ## This is the canonical checkout.
>
> `C:\occ-web` (branch `feat/analysis-screen`) is the only active OpenChessCoach build.
> The other `C:\occ-*` folders are archived pre-redesign snapshots and their `AGENTS.md` says so.
> Do not copy UI, layout or component structure from them, and do not fix the running app in a sibling checkout.
* * *

# OpenChessCoach — Agent Instructions

## Protected paths

Do not read, search, list, or open `packages/chess-core/data/` or `C:\Base\chess-data`. These folders contain large rating-pilot artifacts and are out of scope for agent work. Scope all searches to `apps/` and `packages/chess-core/src` (or `packages/chess-core/test`).

## House rules

- One file per task; no subagent nesting; no commits.
- After each task, run `npm test --workspaces --if-present` and report pass/fail counts.
