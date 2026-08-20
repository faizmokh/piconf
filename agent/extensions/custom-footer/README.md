# Custom Footer

A quiet, responsive Pi footer for terminals with a Nerd Font.

It shows:

- working directory
- git branch, with `*` when the branch is dirty
- plan progress and blockers when active
- context usage percent and current token usage, e.g. `42% 114k/272k`
- active model with provider and thinking level, e.g. `gpt-5.5(openai, minimal)`

The footer uses one line when space permits. At narrower widths it wraps complete segments onto additional lines instead of hiding status categories. Long paths, branch names, and model IDs truncate only when a single segment is wider than the terminal.

Git dirty state and plan state come from the existing `git-state` and `planning-mode` extension statuses.
