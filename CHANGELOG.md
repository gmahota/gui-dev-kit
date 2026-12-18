# Changelog

The kit follows semantic versioning, read from a project's point of view:

- **major**: a check becomes required at a level where it was not, a managed file moves, or the manifest changes shape.
- **minor**: new advisory checks, new optional modules, new commands.
- **patch**: fixes, wording, pinned-action updates.

A check is introduced as advisory for at least one minor version before it is required anywhere.

## Unreleased

No change to the CLI or to the files the kit writes into projects.

- **Claude Code plugin.** The repository is a plugin and its own marketplace (`/plugin marketplace add gmahota/gui-dev-kit`). It puts `gdk` on the agent's PATH through a POSIX launcher, `bin/gdk`, and adds six skills: setup, resume, deliver, review, dependency and upgrade. It also adds a `reviewer` agent for independent review. It has no hooks: the guard stays per project. The plugin version follows the package version.

- `docs/guide.md`: a step-by-step user guide with troubleshooting and a full command reference.
- `npm run docs` / `npm run docs:pdf`: one self-contained, print-ready HTML (and PDF where a Chromium-based browser exists), generated from the Markdown sources; not committed (ADR 0002).
- Tests keep the documentation honest: every CLI command appears in the guide, every relative link and heading anchor resolves, the built document contains every source in order.

## 0.2.0

The evidence loop: criteria that a command can check are checked by the kit, not by whoever did the work.

- Task criteria may end with `` `run: <command>` ``. `gdk task run <id>` executes them, ticks or unticks the boxes from the exit code, and records each run in `.gdk/evidence/<id>.json` against a fingerprint of the code.
- A failure is not re-run on unchanged code (`--force "<reason>"` records why). The same error on new code is reported as such. After `delivery.maxAttempts` failed attempts (default 5) the task becomes `blocked`, with the reason in the task file; a human unblocks it by setting `status: doing`, which starts a fresh budget.
- Criterion commands pass through the guard; anything it would refuse or ask about is not run unattended. Recorded output is redacted.
- `gdk task review <id> --by <actor>` works on a task in `review` and approves only when every executable criterion passed on the current code and every manual one is ticked, refuses the implementer, and stores the fingerprint it approved. `--changes "<note>"` sends the task back.
- `gdk next`: a resume summary of at most 12 lines for the start of any session.
- New task status `blocked`.
- New advisory checks: `work.evidence` (from mvp), `work.red-first` (from production), `work.blocked` (all levels). Following the policy above, none is required in this version.
- Upgrading: run `gdk upgrade`. Existing task files keep working; criteria without `run:` stay manual.

## 0.1.0

First version.

- Manifest (`gdk.json`) with project type, maturity level, ecosystems, modules, quality commands, waivers.
- `gdk init | check | verify | status | sync | upgrade | level | new | tasks | deps | policy`.
- 21 offline checks, selected by level.
- Modules: `agents`, `governance`, `supply-chain`, `ci-github`.
- Guard for agent pre-tool hooks and git pre-commit.
- Dependency assessment and lockfile age audit for npm and PyPI.
