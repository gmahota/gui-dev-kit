---
name: review
description: Get an independent review of a task that is in review status - a separate reviewer agent with a fresh context checks the criteria and the code and approves or sends it back with gdk task review. Use when a task is ready for review.
argument-hint: "<task id>"
---

# Independent review

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

You are coordinating, not reviewing: the session that wrote the code must not judge it.

1. Find the task: $ARGUMENTS, or the tasks awaiting review in `gdk next`. Check that its `status` is `review` and `implementer:` is filled in.
2. Launch the **gui-dev-kit:reviewer** agent with a short brief: the task file path, the branch or commit range under review, and what you would like checked in particular. Do not include your opinion of the work.
3. When the agent reports, relay its verdict to the user as it stands, including the defects it found. Do not argue it away.
4. If changes were requested, the task is back to `doing`: fix what was found and come back through `/gui-dev-kit:deliver`.

When another person reviews instead, they run `gdk task review <id> --by human:<name>` themselves.
