---
id: 0001
title: Executable acceptance criteria and evidence loop
status: done
created: 2026-12-17
spec:
implementer: claude-code
reviewer: claude-code:independent-review-2
reviewed: 9ed55dca764c4572
---

# 0001 · Executable acceptance criteria and evidence loop

## Goal

Agents (and people) should not be the ones who declare a task done. A criterion that can be checked by a command carries that command; the kit runs it, records the result against the exact state of the code, refuses to re-run a failure when nothing changed, stops a task that keeps failing, and lets a different reviewer approve only the code that was actually verified. Any agent can drive this through the CLI; nothing depends on one vendor's hooks.

## Scope

- In: `run:` criteria in task files; `gdk task run`, `gdk task review`, `gdk next`; an evidence ledger per task; a `blocked` status; three advisory checks; docs and changelog; version 0.2.0.
- Out: an automatic continuation loop driven by agent hooks; plan import from JSON; metrics; size-based budgets.

## Acceptance criteria

- [x] A criterion written as text plus `run: <command>` is executed by `gdk task run`, its box is ticked or unticked from the exit code, and the result is stored with a fingerprint of the code `run: node --test --test-name-pattern="task run records evidence" test/delivery.test.mjs`
- [x] A failed criterion is not re-run while the code is unchanged, unless forced with a reason that is recorded `run: node --test --test-name-pattern="unchanged" test/delivery.test.mjs`
- [x] Repeating the same failure is reported as such, and a task that exhausts its attempt budget becomes blocked with the reason written in the task `run: node --test --test-name-pattern="budget" test/delivery.test.mjs`
- [x] Criterion commands pass through the guard: a command the guard refuses or would ask about is not run `run: node --test --test-name-pattern="guard" test/delivery.test.mjs`
- [x] `gdk task review` refuses a reviewer equal to the implementer, stale evidence, failing or unattested criteria, and on approval binds the review to the fingerprint `run: node --test --test-name-pattern="review" test/delivery.test.mjs`
- [x] `gdk next` prints a short resume summary any agent can read at the start of a session `run: node --test --test-name-pattern="next" test/delivery.test.mjs`
- [x] New checks are advisory only in this version, as the changelog policy requires, and the docs and matrix match the code `run: node --test --test-name-pattern="docs cannot drift|advisory first" test/kit.test.mjs`
- [x] The whole suite and the kit's own check pass `run: node bin/gdk.mjs verify`
- [x] Nothing in the repository names the reference project or any organisation it belongs to (checked by reading the diff)

## Evidence

## Review

- 2026-12-17 claude-code:independent-review: changes requested - unblocking per the printed instruction (status: doing) re-blocks on the next run because attempts are never reset (delivery.mjs:199); review test cannot fail for implementer==reviewer, failing or never-run criteria (mutants of delivery.mjs:234/251/252 survive); silent failures all share the empty-output signature and are reported as 'same error'
- 2026-12-17 claude-code:independent-review-2: approved on code 9ed55dca764c4572

## Handoff
