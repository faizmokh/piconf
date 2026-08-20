# Planning Mode Extension

A small Codex/OpenCode-style plan helper for pi.

## Behavior

- `/plan`, `Cmd+P`, or `Ctrl+Alt+P` toggles plan mode.
- In plan mode, `edit` and `write` are disabled so the agent can inspect, reason, and produce a plan first.
- In plan mode, `bash` is limited to read-only inspection commands. Mutating shell commands are blocked until `/plan off`.
- `update_plan` tracks a short ordered plan with `pending`, `in_progress`, `blocked`, and `completed` statuses.
- The plan stays visible in a compact widget and remains available after `/plan off` while the agent implements it.
- `in_progress` is only for the step actively being executed; planning-only plans can leave every step `pending`.
- `blocked` steps must include a note explaining the blocker.
- `.env` edits/writes are always blocked.

## Commands

- `Cmd+P` — toggle plan mode (requires a terminal that forwards the Super/Cmd modifier, usually Kitty keyboard protocol)
- `Ctrl+Alt+P` — toggle plan mode fallback
- `/plan` — toggle plan mode
- `/plan on|off` — explicit control
- `/plan status` — show current state and plan
- `/plan clear` — clear the plan and exit plan mode
- `/todos` — show the current plan

## Usage

1. Run `/plan`.
2. Ask the agent to inspect and plan.
3. Review the plan.
4. Run `/plan off` and ask the agent to implement it.
5. During implementation, the agent can keep the widget in sync with `update_plan` or by emitting `[DONE:s1]` / `[DONE:1]` markers.
