---
id: 0002
title: "Evidence loop: low findings from the 0001 review"
status: todo
created: 2026-12-17
spec:
implementer:
reviewer:
---

# 0002 · Evidence loop: low findings from the 0001 review

## Goal

Close the low-severity gaps the second independent review of task 0001 found, without changing the design. Left out of 0001 so that its approval stays bound to the code that was reviewed.

## Scope

- In: the five findings below, each with a test that fails before the fix.
- Out: new features; the design limits already documented in docs/ai-engineering.md.

## Acceptance criteria

<!-- Add `run:` commands to each criterion once the tests exist; run them before fixing. -->

- [ ] `gdk task review` refusing a task with no implementer recorded is covered by a test that fails if the refusal is removed
- [ ] `gdk next` listing blocked tasks with their reason is covered by a test
- [ ] Unblocking or approving a task clears the `blocker:` field from its front matter
- [ ] Review refuses an executable criterion whose box is unticked even when its last run passed (the file and the ledger must agree)
- [ ] Error signatures normalise raw epoch timestamps, so the same failure printed at different times is recognised as the same error

## Evidence

## Review

## Handoff

Found by the second independent review of 0001 (2026-12-17): L1 no-implementer refusal untested; L2 blocked tasks in next untested; L3 stale blocker field; L4 review trusts the ledger over the checkbox; L5 epoch numbers in signatures.
