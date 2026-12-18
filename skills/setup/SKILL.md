---
name: setup
description: Start governing the current project with the GUI Dev Kit - choose its type and maturity level, run gdk init, explain what was created and what the level now requires. Use when a project has no gdk.json yet, or the user asks to adopt the kit.
disable-model-invocation: true
argument-hint: "[type] [level]"
---

# Set up the kit in this project

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

1. Check the ground: is this a git repository, and is there already a `gdk.json`? If there is, stop and suggest `/gui-dev-kit:upgrade` instead.
2. Decide **type** and **level** with the user, unless $ARGUMENTS gives them. Types: web, saas, api, agent, mobile, library, cli, automation. Levels, by what depends on the project:
   - `experimental`: you would delete it without telling anyone.
   - `mvp`: real people use it.
   - `production`: people depend on it, or it holds personal data or money.
   - `critical`: failure would seriously harm someone or be hard to undo.

   When unsure, start lower: moving up later is one command (`gdk level`).
3. Run `gdk init --type <type> --level <level>` from the project root. It detects the ecosystem and existing scripts.
4. Run `gdk check` and show the result. For each failure, say what it asks for in one line.
5. From `mvp`: help the user declare the quality commands in `gdk.json` (`commands.lint`, `commands.test`, ...) using the scripts the project already has, then run `gdk verify`.
6. Tell the user which new files to commit, and that `AGENTS.md` is now the instruction file for every agent: their own notes go above the kit's block.

Do not edit `gdk.json`, `.gdk/` or CI files beyond what the steps above need, and say what you changed.
