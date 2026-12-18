---
name: upgrade
description: Move a project to the kit version that is installed - show what would change, read the changelog, apply it with gdk upgrade, and resolve files the user edited. Use when gdk check reports the project is pinned to another kit version, or the user asks to update the kit in a project.
disable-model-invocation: true
---

# Upgrade the kit in this project

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

1. Run `gdk --version` and read `kit.version` in `gdk.json`. If they are equal there is nothing to do.
2. Read the kit's `${CLAUDE_PLUGIN_ROOT}/CHANGELOG.md` from the project's version up to the installed one, and summarise what changes for this project.
3. Run `gdk status`. Kit-owned files the user edited show as **conflict**; they will not be overwritten. For each, propose either moving the edit somewhere the user owns (their part of `AGENTS.md`, their own file, or a setting in `gdk.json`), then `gdk sync --force`, or turning that module off.
4. With the user's agreement, run `gdk upgrade`. It updates `gdk.json`, refreshes the files that were not edited, and runs `gdk check`.
5. Report the check result and the files changed, and leave the commit to the user. New checks arrive as advisory first; mention any new warnings.
