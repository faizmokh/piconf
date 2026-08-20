# Custom Footer

A quiet, responsive Pi footer for terminals with a Nerd Font.

It shows:

- working directory
- git branch and clean or dirty state
- plan progress and blockers when active
- context usage
- active model

The footer uses one line when space permits. At narrower widths it wraps complete segments onto additional lines instead of hiding status categories. Long paths, branch names, and model IDs truncate only when a single segment is wider than the terminal.

Git and plan state come from the existing `git-state` and `planning-mode` extension statuses.
