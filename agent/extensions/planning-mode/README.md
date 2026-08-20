# Planning Mode

A Codex/OpenCode-style planning workflow for pi with internal execution tracking.

## Workflow

Planning and execution share internal state without keeping the plan visible during execution:

1. `/plan on` enters read-only planning mode.
2. When requirements are ambiguous, the agent uses `ask_user` to show selectable clarification options before producing plan steps.
3. The agent inspects the project and creates or refines todos with `update_plan` after the direction is confirmed.
4. `/plan implement` approves the plan, exits planning mode, marks the first pending todo active, and immediately starts an agent turn with an implementation kickoff.
5. During implementation, `update_plan` or `/todo` keeps progress current without showing the plan widget or footer status.
6. When every step completes, the stored plan clears automatically.

`/plan off` only leaves planning mode; it does not implicitly start a todo.

## Behavior

- `/plan`, `Cmd+P`, or `Ctrl+Alt+P` toggles planning mode.
- Planning mode disables `edit` and `write` and limits `bash` to read-only inspection commands.
- `ask_user` is active only in plan mode and supports single-select, multi-select, grouped questions, and an automatic Other response.
- The options UI uses `↑`/`↓` to move, `Space` to select, `Enter` to confirm, and `Esc` to return to normal input.
- Completed answers render as a compact conversation summary; narrow terminals wrap without dropping content.
- `update_plan` supports stable `id` values plus `pending`, `in_progress`, `blocked`, and `completed` statuses.
- Planning-only plans may keep every item `pending`; at most one item may be `in_progress`.
- Multiple `in_progress` items are rejected rather than silently rewritten.
- `blocked` items require a note explaining the blocker.
- Plan state remains available internally during execution and across reload, resume, and tree navigation.
- The plan widget and footer status are visible only while plan mode is active.
- Completed plans clear automatically instead of lingering as a todo list.
- Tool restoration tracks only tools removed by planning mode, preserving tools added by other extensions.
- `.env` edits and writes are always blocked.
- `[DONE:s1]` and `[DONE:1]` remain supported as backward-compatible completion markers; `update_plan` is preferred.

## Plan commands

- `Cmd+P` — toggle planning mode (requires a terminal that forwards Super/Cmd, usually Kitty keyboard protocol)
- `Ctrl+Alt+P` — toggle planning mode fallback
- `/plan` — toggle planning mode
- `/plan on|off` — explicit mode control
- `/plan implement` — approve, leave planning mode, activate the first pending todo, and trigger implementation
- `/plan status` — show current mode and todos
- `/plan clear` — clear todos and leave planning mode

## Todo commands

Todos accept a stable ID such as `s2` or the current display number such as `2`.

- `/todo` or `/todo list` — show todos
- `/todo add <text>` — append a pending todo
- `/todo start <id|number>` — make one todo active and demote any previous active todo
- `/todo done <id|number>` — complete a todo
- `/todo block <id|number> <reason>` — block a todo with an explanation
- `/todo unblock <id|number>` — return a blocked todo to pending
- `/todo remove <id|number>` — remove a todo without recycling its stable ID
- `/todo clear` — clear todos without leaving planning mode
- `/todos expand|collapse|toggle` — control widget detail while plan mode is active

Starting a todo while planning mode is active is intentionally rejected; use `/plan implement` for the safe planning-to-execution transition.
