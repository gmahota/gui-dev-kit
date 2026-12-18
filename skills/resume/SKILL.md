---
name: resume
description: Pick up work in a project that uses the GUI Dev Kit - what is in progress, awaiting review, blocked and next, and whether the project passes its checks. Use at the start of a session or when the user asks where things stand.
---

# Where things stand

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

1. Run `gdk next`. It prints at most 12 lines: work in progress, tasks awaiting review, blocked tasks, and what comes next.
2. For a task in progress, open its file in `docs/tasks/` and read its **Handoff** section: it says what is done, what is next and what is open.
3. Run `gdk check` and summarise failures, if any, in one line each.
4. Report in a few lines, then propose the single next step. Do not start work the user has not asked for.

If there is no `gdk.json`, say so and suggest `/gui-dev-kit:setup`.
