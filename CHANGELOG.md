# Changelog

The kit follows semantic versioning, read from a project's point of view:

- **major**: a check becomes required at a level where it was not, a managed file moves, or the manifest changes shape.
- **minor**: new advisory checks, new optional modules, new commands.
- **patch**: fixes, wording, pinned-action updates.

A check is introduced as advisory for at least one minor version before it is required anywhere.

## 0.1.0

First version.

- Manifest (`gdk.json`) with project type, maturity level, ecosystems, modules, quality commands, waivers.
- `gdk init | check | verify | status | sync | upgrade | level | new | tasks | deps | policy`.
- 21 offline checks, selected by level.
- Modules: `agents`, `governance`, `supply-chain`, `ci-github`.
- Guard for agent pre-tool hooks and git pre-commit.
- Dependency assessment and lockfile age audit for npm and PyPI.
