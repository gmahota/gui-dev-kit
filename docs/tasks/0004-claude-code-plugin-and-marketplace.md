---
id: 0004
title: Claude Code plugin and marketplace
status: done
created: 2026-12-18
spec:
implementer: claude-code
reviewer: claude-code:independent-review-2
reviewed: 0d63b471eab01042
---

# 0004 · Claude Code plugin and marketplace

## Goal

Make the repository installable as a Claude Code plugin from its own marketplace, so that in Claude Code the kit is one install away: `gdk` on the agent's PATH without npm, skills for the kit's workflows, and an independent reviewer agent. The CLI stays the single source of behaviour; the plugin only packages and guides it, and other agents keep working from AGENTS.md.

## Scope

- In: `.claude-plugin/plugin.json` and `marketplace.json` at the repository root (plugin source `./`); a POSIX launcher `bin/gdk`; skills for setup, resume, deliver, review, dependencies and upgrade; a read-mostly reviewer agent; tests; install and update documentation.
- Out: plugin hooks (the guard stays per project, installed by `gdk sync`, so it is not run twice); MCP servers; a release version bump (needs the owner's approval to change `gdk.json` and `.gdk/`); submission to any public plugin directory.

## Acceptance criteria

<!-- Observable and checkable. The task is not ready to start without at least one.
     It is not done while any box is unchecked.
     When a command can check a criterion, end it with `run: <command>` (exit 0 means it holds):
     "gdk task run 0004" then runs it and ticks the box; nobody ticks it by hand.
     Run the criteria once before implementing: a check that never failed proves little.
     Criteria without a command are manual and are attested by the reviewer. -->

- [x] Manifest and marketplace are consistent: names match, plugin version equals the package version, marketplace source is the repository root `run: node --test --test-name-pattern="manifest" test/plugin.test.mjs`
- [x] Every skill and agent has valid frontmatter, and every `gdk` command they mention exists in the CLI help `run: node --test --test-name-pattern="skills|agent" test/plugin.test.mjs`
- [x] The launcher on the plugin's PATH runs the CLI from any directory `run: node --test --test-name-pattern="launcher" test/plugin.test.mjs`
- [x] Claude Code's own validator accepts the marketplace and the plugin with no errors `run: claude plugin validate .` (one warning is expected and accepted: the repository's CLAUDE.md is for contributors to the kit, not plugin context; `--strict` would turn it into a failure)
- [x] The whole suite and the kit's own check pass `run: node bin/gdk.mjs verify`
- [x] Installed from a local marketplace in a real Claude Code session, the skills and agent are listed and `gdk --version` works through the Bash tool
- [x] The guide explains how to install, update and remove the plugin, and the docs name no reference project or organisation

## Evidence

<!-- Executable criteria: recorded automatically in .gdk/evidence/. Manual criteria: what you did and saw. -->

Implementer's notes on the manual criteria (for the reviewer to confirm, not a substitute):

- Format facts were taken from the official Claude Code docs (plugins manifest, marketplace, skills, sub-agents, CLI reference pages on code.claude.com), not from another plugin.
- `claude --plugin-dir <repo> -p ...` in an empty git repo: `gdk --version` through the Bash tool printed `0.2.0`; the model saw skills deliver, dependency, resume, review and agent reviewer (setup and upgrade are hidden from the model by `disable-model-invocation`, as intended).
- With an isolated `CLAUDE_CONFIG_DIR`: `claude plugin marketplace add <repo>`, `claude plugin install gui-dev-kit@gui-dev-kit` succeeded; `claude plugin details` listed 6 skills, 1 agent, 0 hooks, about 480 tokens always-on; the cached copy's `bin/gdk --version` printed `0.2.0`; `claude plugin update` reported the latest version.
- Not tested: installing from GitHub (`gmahota/gui-dev-kit`), which needs this branch merged.

## Review

<!-- "gdk task review 0004 --by <actor>" by a different person, agent or fresh session. It appends the verdict here. -->
- 2026-12-18 claude-code:independent-review: changes requested - guide.md:36 says the reviewer agent cannot create files and only ticks boxes, but it has Bash (can create/modify any file) and its own step 3 tells it to mutate implementation lines; fix the claim. Low: test regex lets invalid subcommands (gdk task approve) pass; upgrade skill path /CHANGELOG.md should be ${CLAUDE_PLUGIN_ROOT}/CHANGELOG.md
- 2026-12-18 claude-code:independent-review-2: approved on code 0d63b471eab01042

## Handoff

<!-- When stopping mid-task: what is done, what is next, open questions. -->
