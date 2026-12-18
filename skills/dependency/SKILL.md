---
name: dependency
description: Check a package before adding or upgrading it - age against the cooldown, existence, install scripts, deprecation and popularity, with gdk deps assess - and record a dated exception when a young version is needed. Use before any install, add or upgrade of a dependency.
argument-hint: "<package[@version]> [--ecosystem npm|pypi]"
---

# Add a dependency safely

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

1. Ask what the dependency is for. If a few lines of code or the standard library would do, say so: every dependency is a liability.
2. Run `gdk deps assess <name[@version]>` (add `--ecosystem pypi` for Python).
   - **block**: do not install. A name that does not exist is often a typo or an invented name. A version younger than the cooldown (7 days by default) waits, unless the user records an exception.
   - **review**: show the signals (install scripts, deprecation, low downloads, a very new package) and let the user decide.
3. Install with the project's package manager and lockfile, never bypassing the cooldown, the lockfile or install-script settings from the command line.
4. For a young version the user decides to adopt (an urgent security fix, say), add an exception in `gdk.json` under `dependencies.exceptions` with `name`, `version`, `reason` and an `expires` date a few weeks out. `gdk.json` is a protected file: show the change and get the user's approval first.
5. Run `gdk deps audit --since <base branch>` and `gdk check` before saying it is done.
