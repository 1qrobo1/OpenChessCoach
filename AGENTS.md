# OpenChessCoach — Agent Instructions

## Protected paths

Do not read, search, list, or open `packages/chess-core/data/` or `C:\Base\chess-data`. These folders contain large rating-pilot artifacts and are out of scope for agent work. Scope all searches to `apps/` and `packages/chess-core/src` (or `packages/chess-core/test`).

## House rules

- One file per task; no subagent nesting; no commits.
- After each task, run `npm test --workspaces --if-present` and report pass/fail counts.
