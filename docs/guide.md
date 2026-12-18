# User guide

How to use the kit day to day, from an empty folder to a project in production. The other documents explain *why* the kit works the way it does; this one explains *how*. Every command shown here is real and can be pasted.

## 1. Install

You need Node.js 20 or newer and git. The kit has no dependencies to download. There are two ways to get it, and you can have both.

### As a command

```
git clone https://github.com/gmahota/gui-dev-kit
npm install --global ./gui-dev-kit
gdk --version
```

The global install puts `gdk` on your PATH, for you and for any AI agent. If you prefer not to install anything, every command also works as `node <path-to-kit>/bin/gdk.mjs <command>`; CI uses it that way.

To update it later, `git pull` in that folder.

### As a Claude Code plugin

The repository is also a Claude Code plugin marketplace. In Claude Code:

```
/plugin marketplace add gmahota/gui-dev-kit
/plugin install gui-dev-kit@gui-dev-kit
```

From a terminal, the same is `claude plugin marketplace add gmahota/gui-dev-kit` and `claude plugin install gui-dev-kit@gui-dev-kit`. Start a new session, or run `/reload-plugins`, to load it.

The plugin gives Claude Code:

- `gdk` on the agent's PATH, with no npm install. In your own terminal you still need the command install above.
- Skills for the kit's workflows, called as `/gui-dev-kit:<name>`: `setup` (adopt the kit in a project), `resume` (where things stand), `deliver` (a task through the evidence loop), `review` (hand a task to an independent reviewer), `dependency` (check a package before adding it) and `upgrade` (move a project to the installed kit version). Claude can choose `resume`, `deliver`, `review` and `dependency` on its own when they fit; `setup` and `upgrade` change files, so only you start them.
- An agent, `gui-dev-kit:reviewer`, that reviews a task from a fresh context and records the verdict with `gdk task review`. It has no Write tool, but it does have Bash and Edit, because it runs the project's commands, probes tests by changing a line and restoring it, and ticks manual criteria. That it leaves nothing else changed is an instruction, not a restriction: check `git status` after a review.

The plugin has no hooks. The guard that warns agents before risky commands is installed in each project by `gdk init` and `gdk sync`, so it works the same with or without the plugin, and never runs twice.

**Update.** The plugin follows the kit's releases: it updates when the version in its manifest changes, not on every commit. Run `claude plugin marketplace update gui-dev-kit` to refresh the listing, then `claude plugin update gui-dev-kit@gui-dev-kit`, or use the **Installed** tab of `/plugin`. To update automatically, turn on auto-update for the `gui-dev-kit` marketplace in the **Marketplaces** tab of `/plugin`; it is off by default for marketplaces you add yourself.

**Remove.** `claude plugin uninstall gui-dev-kit@gui-dev-kit`, then `claude plugin marketplace remove gui-dev-kit` if you no longer want the listing. Projects keep working: everything the kit puts in them is plain files.

### Either way

Updating the kit never changes your projects by itself. Each project moves when you run `gdk upgrade` in it (see [section 9](#9-keep-the-kit-up-to-date)).

## 2. Your first project

Start with something small. In a new or existing folder:

```
cd my-game-prototype
git init
gdk init --type cli
gdk check
```

`gdk init` writes `gdk.json`, detects the ecosystem (Node, Python, Go, Rust) and any existing scripts, and creates only what the level needs. A new project starts at `experimental`, which means:

| File | Why |
|---|---|
| `gdk.json` | What the project is. The only configuration file. |
| `AGENTS.md` | Instructions for every contributor and AI agent. Write your own notes at the top; the block between `gdk:begin` and `gdk:end` is maintained by the kit. |
| `CLAUDE.md` | One line, `@AGENTS.md`, for agents that look for that name. |
| `.gitignore`, `.gitattributes` | Keep `.env` and keys out of git; consistent line endings. |
| `.gdk/guard.mjs`, `.gdk/hooks/pre-commit` | Blocks commits that contain secrets; gives AI agents early warnings. |
| `.claude/settings.json` | Wires the guard into Claude Code. Yours to edit. |
| `.gdk/lock.json` | Hashes of kit-owned files, so updates never overwrite your edits. |

Commit all of it. `gdk check` should report no failures. That is the whole cost of an experimental project.

## 3. Choose type and level

Two values in `gdk.json` decide what the kit asks of a project.

**Type** is what you are building: `web`, `saas`, `api`, `agent`, `mobile`, `library`, `cli` or `automation`. It decides which quality commands are expected: an `api` owes contract tests at `critical`, an `agent` owes evals from `mvp`.

**Level** is how much depends on it:

| Level | Choose it when |
|---|---|
| `experimental` | You would delete it without telling anyone. |
| `mvp` | Real people use it, and you want to keep their trust. |
| `production` | People depend on it, or it holds personal data or money. |
| `critical` | Failure would seriously harm someone or be hard to undo. |

Set both at the start with `gdk init --type api --level mvp`, or edit `gdk.json` later. `gdk policy` prints exactly what each level requires for each type; the same table is in [maturity levels](maturity-levels.md#the-matrix).

## 4. Declare your quality commands

From `mvp`, the kit expects certain commands to exist, and `gdk verify` runs them in a fixed order (format, lint, typecheck, test, integration, e2e, contract, evals, a11y, build). Declare them in `gdk.json`:

```json
"commands": {
  "install": "npm ci",
  "lint": "npm run lint",
  "typecheck": "npm run typecheck",
  "test": "npm test",
  "build": "npm run build"
}
```

The kit does not care which tools you use; it runs whatever you declare.

```
gdk verify                      # every declared command, stopping at the first failure
gdk verify --only lint,test     # just these
gdk verify --install            # run "install" first, as CI does
```

When a command can never apply to a stack, say so once instead of leaving a gap: `"typecheck": {"na": "plain JavaScript, no type system"}`.

## 5. Plan and track work

From `mvp`, non-trivial work starts from a task with acceptance criteria. Records are Markdown files with a small header, created from templates:

```
gdk new task "Password reset by email"     # docs/tasks/0001-password-reset-by-email.md
gdk new spec "Notification service"         # docs/specs/...
gdk new prd "Team plans"                    # product brief, also in docs/specs/
gdk new adr "Use Postgres for storage"      # docs/adr/...
gdk new learning "Deploy broke on a Friday" # docs/learnings/...
```

Then:

```
gdk tasks     # all tasks grouped by status
gdk next      # what is in progress, awaiting review, blocked, and next
```

A task moves through `todo`, `doing`, `review`, `done` (or `blocked`, `dropped`). Lists are always computed from the files; there is no index to keep in sync.

When to write what:

- **Task**: anything you would not finish in one sitting, or that someone else will review.
- **Spec or product brief**: a feature that needs more than one task, or a design someone else should agree with first.
- **ADR**: a choice that is expensive to undo (database, framework, hosting, an API contract). Mark it `accepted` when decided; from `production` at least one is required.
- **Learning**: something went wrong and might again. See [evolution](evolution.md#the-learning-loop) for when a learning becomes a rule.

## 6. The evidence loop

The kit's core habit: whoever does the work does not decide that it is done. Write criteria that a command can check, and let the kit check them.

**Write the criteria.** In the task file, end each checkable criterion with the command that proves it (exit code 0 means it holds). Criteria without a command are manual; the reviewer will attest them.

```markdown
## Acceptance criteria

- [ ] An expired reset link is rejected with a clear message `run: npm test -- reset/expired`
- [ ] A used reset link cannot be used twice `run: npm test -- reset/reuse`
- [ ] The email reads well on a phone
```

**Run them before you start.** They should fail. A criterion that already passes is not testing the new behaviour.

```
gdk task run 1
```

The kit runs each command, ticks or unticks the box from the result, and stores the run in `.gdk/evidence/0001.json` together with a fingerprint of the code. The task moves to `doing`.

**Work, and run again after each change.** Things the kit does for you:

- Re-running a failure on code that has not changed is refused (exit code 3). If you really need to, for example a flaky network, use `gdk task run 1 --force "<reason>"`; the reason is kept.
- If the same error comes back after a change, it says so: the change did not reach the cause.
- After 5 failed attempts (`delivery.maxAttempts` in `gdk.json`) the task becomes `blocked` and the reason is written into it. Stop, and decide what to do. To continue, set `status: doing` in the file; that starts a fresh budget, and the history is kept.

**Hand over.** When every executable criterion passes, make sure `implementer:` in the task's header names who did the work (for example `implementer: claude-code` or `implementer: human:joao`), set `status: review`, and give the task to someone else: another person, another agent, or a fresh agent session that did not write the code.

**Review.** The reviewer checks the manual criteria, ticks them, and runs:

```
gdk task review 1 --by human:ana
```

It refuses if the task is not in `review`, if no implementer is recorded, if the reviewer is the implementer, if any executable criterion has no passing run on the *current* code, or if a manual criterion is unticked. On approval the task is `done`, with the reviewer and the code fingerprint recorded. To send it back instead:

```
gdk task review 1 --by human:ana --changes "error message is unclear on mobile"
```

Commit the task file and `.gdk/evidence/` with the code. More background, including what this does not prove, is in [working with AI agents](ai-engineering.md#the-evidence-loop).

## 7. Dependencies

Before adding any dependency, look at it:

```
gdk deps assess left-pad
gdk deps assess requests --ecosystem pypi
gdk deps assess express@5.1.0
```

It reports the age of the version and of the package, weekly downloads (npm), whether it runs code at install time, and whether it is deprecated. It blocks a version younger than the cooldown (7 days by default) and a name that does not exist, which is often a typo or a name an AI invented. Everything else is a signal for you to judge.

In CI, and whenever you like:

```
gdk deps audit                      # every locked version
gdk deps audit --since origin/main  # only versions added since that ref
```

To adopt a version inside the cooldown, for example an urgent security fix, record an exception in `gdk.json` with a reason and an end date:

```json
"dependencies": {
  "cooldownDays": 7,
  "exceptions": [
    { "name": "example-lib", "version": "4.2.1", "reason": "fixes GHSA-xxxx-xxxx-xxxx", "expires": "2027-01-20" }
  ]
}
```

The details per ecosystem are in [security](security.md#where-each-ecosystem-stands).

## 8. Move up a level

When the project becomes more serious:

```
gdk level production
```

This updates `gdk.json`, adds the `governance` module if it was off, creates the outlines the level requires (for `production`: observability and risk documents; for `critical`: threat model and runbook), regenerates the CI workflows if the `ci-github` module is on, and runs `gdk check` so you see the new list of obligations at once. Fill in the sections marked `gdk:todo` in the new documents; the check fails while any remain.

A project started at `experimental` has no CI module. When it needs one (from `mvp` the check requires a pipeline), add `"ci-github"` to `modules` in `gdk.json` and run `gdk sync`, or set up your own pipeline (see [section 11](#11-ci)).

Going down a level works the same way. Kit-owned files the level no longer needs are reported as orphans and are only removed with `gdk sync --prune`; documents you filled in stay.

## 9. Keep the kit up to date

```
gdk status           # what "gdk sync" would change, without changing anything
gdk sync             # create or update kit-owned files
gdk upgrade          # adopt the kit version you are running, then check
```

Kit-owned files are updated only while you have not edited them. If you did, `gdk status` shows a **conflict** and `gdk sync` leaves your file alone. Either move your change out (into your own file, or into `gdk.json` if it is a setting) and run `gdk sync --force`, or turn the module off in `gdk.json`.

Read `CHANGELOG.md` in the kit before upgrading. New checks always arrive as advisory first.

## 10. When a check fails

Every finding says what to do. Most of the time, do it. When a rule is wrong for this project, waive it rather than work around it, with a reason and an end date:

```json
"waivers": [
  { "check": "quality.commands:e2e", "reason": "single static page, covered by the build", "expires": "2027-06-30" }
]
```

`gdk check --json` gives the same results for scripts. The format and rules for waivers are in [maturity levels](maturity-levels.md#waivers).

## 11. CI

With the `ci-github` module (on by default from `mvp`), the kit writes:

- `.github/workflows/ci.yml`: fetches the kit at the exact version the project pinned, then runs `gdk check`, the dependency age audit on pull requests, and `gdk verify --install`.
- `.github/workflows/security.yml` (from `mvp`): secret scanning, known-vulnerability scanning, dependency review on pull requests; from `production` also workflow analysis and an SBOM.
- `.github/dependabot.yml`: update pull requests that respect the cooldown.

Every action is pinned to a full commit, and tokens are read-only. For another CI system, run the same three commands: `gdk check`, `gdk deps audit --since <base>`, `gdk verify --install`.

## 12. Working with AI agents

Agents read `AGENTS.md`; tell yours to start every session with `gdk next` (the kit's block already says so). A good division of labour:

1. You, or a planning session, write the task and its criteria.
2. An agent implements and runs `gdk task run` until the criteria pass.
3. A different agent session, or you, reviews with `gdk task review`.

With the Claude Code plugin these steps have shortcuts: `/gui-dev-kit:deliver <id>` for step 2 and `/gui-dev-kit:review <id>` for step 3, which hands the task to the `gui-dev-kit:reviewer` agent. Other agents follow the same steps from `AGENTS.md`.

The guard warns agents before risky commands (printing secrets, installing packages, force-pushing). It is an early warning, not a wall: CI is what decides. See [working with AI agents](ai-engineering.md).

## 13. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `gdk.json not found` | Run `gdk init` first, or run the command from the project root (`--cwd <dir>` also works). |
| `kit.sync`: project is pinned to kit X but this is kit Y | Your installed kit is newer or older than the project's. Run `gdk upgrade`, or use the version in `gdk.json`. |
| `conflict` in `gdk status` | You edited a kit-owned file. See [section 9](#9-keep-the-kit-up-to-date). |
| A commit is blocked with "possible secrets" | Remove the value and rotate it if it was real. For a deliberate test value, add `gdk:allow-secret` on the same line. |
| `gdk task run` says "failed on this exact code" | Nothing changed since the failure. Change the code, or `--force "<reason>"` if the failure was not the code's fault. |
| `gdk task run` exits 4, task blocked | The attempt budget is spent. Decide how to proceed, then set `status: doing`. |
| `gdk task review` says "evidence is for other code" | The code changed after the last run. Run `gdk task run <id>` again, then review. |
| `deps.cooldown` fails | Add the setting it names to your package manager's config file; the message shows the exact line. |
| `gdk verify` says nothing was verified | No commands are declared in `gdk.json` yet. See [section 4](#4-declare-your-quality-commands). |

## 14. Command reference

Every command also exits with 2 on wrong usage, a missing or invalid `gdk.json`, or (for `status` and `sync`) a project pinned to a different kit version. The table lists the other codes.

| Command | Purpose | Exit codes |
|---|---|---|
| `gdk init [dir] [--name N] [--type T] [--level L] [--ecosystems a,b] [--modules a,b]` | Start governing a project | 0 ok, 2 already initialised |
| `gdk check [--json] [--verbose]` | Verify the project against its level, offline | 0 pass, 1 failures |
| `gdk verify [--install] [--only a,b]` | Run declared quality commands in order | 0 pass, 1 a command failed |
| `gdk status` | Show what sync would change | 0, or 1 if there are conflicts |
| `gdk sync [--force] [--prune]` | Apply kit-owned files | 0, or 1 if conflicts remain |
| `gdk upgrade` | Adopt the running kit version | as `gdk check` |
| `gdk level <level>` | Change level, show new obligations | as `gdk check` |
| `gdk new <task\|spec\|prd\|adr\|learning> "<title>"` | Create a numbered record | 0 |
| `gdk tasks` | Tasks by status | 0 |
| `gdk next` | Resume summary, at most 12 lines | 0 |
| `gdk task run <id> [--force "<reason>"]` | Run `run:` criteria, record evidence | 0 pass, 1 fail, 3 refused, 4 blocked |
| `gdk task review <id> --by <who> [--changes "<note>"]` | Approve or send back | 0 approved, 1 sent back, 3 refused |
| `gdk deps assess <name[@version]> [--ecosystem npm\|pypi] [--json]` | Look before adding a dependency | 0 ok or review, 1 blocked |
| `gdk deps audit [--since <ref>]` | Age-check locked versions | 0 ok, 1 inside the cooldown |
| `gdk policy` | Print the level and check matrix | 0 |

## 15. Build this documentation

The Markdown files in this repository are the documentation. To get one file you can read offline or print:

```
npm run docs       # dist/gui-dev-kit-docs.html
npm run docs:pdf   # also dist/gui-dev-kit-docs.pdf, using Chrome, Edge or Chromium if installed
```

The cover shows the version and commit it was built from. The output is not committed; see [ADR 0002](adr/0002-generated-documentation.md).
