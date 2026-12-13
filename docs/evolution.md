# Evolution

The kit is versioned software, not a snapshot. This page covers how it changes, how changes reach projects, and how a mistake in one project becomes an improvement for all of them without turning every annoyance into a rule.

## How a project receives updates

1. A project records the kit version and commit in `gdk.json`. Its CI uses exactly that commit.
2. A new kit version changes nothing for the project until someone runs `gdk upgrade` with the new kit.
3. `gdk upgrade` rewrites the pin, updates the kit-owned files that were not edited by hand, reports conflicts for the ones that were, and runs `gdk check` so newly required items are visible at once.
4. The upgrade is an ordinary commit: reviewable and revertible.

`gdk status` shows drift at any time: files out of date, files edited by hand, files the kit no longer provides. `kit.sync` reports the same in CI.

## How the kit changes

Versioning is described at the top of the [changelog](../CHANGELOG.md). Two rules protect projects:

- **Advisory first.** A new check is advisory for at least one minor version before it is required at any level. Projects see the warning, the kit sees whether the check is noisy.
- **Deprecate, then remove.** A check or managed file to be removed is announced in the changelog one minor version ahead. Removed managed files show up in projects as orphans and are deleted only with `gdk sync --prune`.

## The learning loop

```
observe  ->  record  ->  recur or severe?  ->  propose  ->  validate  ->  adopt or reject
(project)   (learning)      (evidence)         (smallest fix)  (one real project)  (owner decides)
```

1. **Record.** When something goes wrong (rework, a near miss, an incident), `gdk new learning "<what happened>"`. Facts and root cause, a few lines.
2. **Wait for evidence.** One occurrence is an anecdote. Bump `occurrences` when it happens again, in this or another project. Severity can substitute for recurrence.
3. **Propose the cheapest fix**, in this order of preference:
   1. remove the cause (delete the step, simplify the design);
   2. automate a check;
   3. change a template or default;
   4. write a rule for humans and agents to follow.
4. **Validate** the change in one real project before it becomes general. Measure what it cost: how many findings, how many false ones.
5. **Decide.** The owner sets the learning to `adopted` or `rejected`, with the reason. A project-level fix stays in the project. A kit-level fix lands as an advisory check or a template change, with a changelog entry that links the learning.

Nothing is promoted automatically. A rule that exists because of one bad afternoon is how frameworks become bureaucracies.

## Retiring rules

Rules cost attention for ever, so they need to earn their place. At each minor release, look at the waivers accumulated across projects: a check that is waived more often than it is satisfied is wrong, too strict for its level, or badly explained. Fix or remove it.

## Measuring whether the kit helps

The claim is fewer errors, less rework, less risk, without more overhead. Signals worth looking at once a quarter:

- learnings recorded, and how many recurred;
- tasks reopened after being marked done;
- checks failing in CI that passed locally (a drift or tooling gap);
- active waivers, and their age;
- time from `gdk init` to a green `gdk check` on a new project.

If the last number grows release after release, the kit is getting heavier, not better.
