# Architecture

## The problem

A starter template solves day one and then rots: the stack it chose is wrong for the next project, its rules are prose nobody verifies, improvements never reach projects already created, and its agent instructions are written for one vendor. The kit is built around the opposite choices.

## Shape

```
              gdk.json  (what the project is: type, level, ecosystems, modules, commands, waivers)
                 |
     +-----------+------------+
     |                        |
  gdk sync                 gdk check / verify / deps audit
  renders files            verifies the project
     |                        |
  managed   seeded   block    offline checks      commands      registry
  (kit's)  (yours)  (AGENTS)  selected by level   you declared  age audit
     |
  .gdk/lock.json  (hash of every kit-owned file -> drift detection, safe updates)
```

One manifest in, two operations out. Nothing in a project is configured in two places.

## Decisions and their trade-offs

### 1. A manifest plus a verifier, not a template

*Alternatives:* a cookiecutter-style template; a monorepo starter per stack; a plugin for one agent.
*Chosen because:* a template encodes a stack, and the stack is the thing that varies most between a SaaS, a mobile app and an AI agent. What stays constant is how work is governed. So the kit owns governance and stays out of application code entirely.
*Cost:* the kit does not scaffold your framework for you. Use the framework's own generator, then `gdk init` on top.

### 2. Rigour selected by a declared maturity level

*Alternative:* one rule set with opt-outs.
*Chosen because:* opt-outs make the strict path the default and the light path a chore, so prototypes either drown in ceremony or disable everything. Levels make proportionality the default and make "what do I owe when this becomes real?" a single command.
*Cost:* four levels are a simplification. Waivers cover the gaps, with an expiry date.

### 3. Every rule names its enforcement

Rules are sorted into CI, tool setting, git hook, agent hook, or judgement (see the [constitution](constitution.md)). Only the first two are trusted. This avoids the common failure where a long instruction file feels like governance while nothing checks it.
*Cost:* some valuable rules (scope discipline, honest reporting) remain judgement, and the kit says so rather than pretending.

### 4. `gdk check` is offline and deterministic

It reads files, never the network, never runs project code. Same input, same answer, on a laptop or in CI. Anything that needs the network (`gdk deps`) or executes commands (`gdk verify`) is a separate verb.
*Cost:* the offline cooldown check verifies configuration, not behaviour. `gdk deps audit` closes that gap in CI.

### 5. Three file ownership modes instead of a three-way merge

| Mode | Owner | On `gdk sync` |
|---|---|---|
| managed | kit | Rewritten only if the project copy still matches the recorded hash. A hand edit is reported as a conflict, never overwritten silently. |
| seeded | project | Created once, never touched again. |
| block | shared | Only the marked region inside the file (the rules block in `AGENTS.md`) is kit-owned. |

*Alternative:* re-render the old template, diff against the project, and three-way merge, as template updaters do.
*Chosen because:* merges of generated YAML fail in confusing ways, and need the old kit version at hand. Clear ownership needs only a hash. To customise a managed file, change the manifest, add your own file beside it, or turn the module off.
*Cost:* less flexible than a merge. A project cannot tweak one line of a managed workflow.

### 6. No stored indexes

Task lists and id allocation are computed from the files on demand. A stored index is a second source of truth that drifts; computing it removes that failure class instead of policing it.
*Cost:* two branches can allocate the same id. `work.records` catches it at merge, and renumbering one file is cheap.

### 7. Zero dependencies, Node built-ins only

A tool that polices supply-chain risk should not have one. The whole kit is readable in an afternoon (under 2,000 lines).
*Cost:* no YAML or TOML parser. The kit reads the few keys it needs with narrow patterns and treats what it cannot parse as "not set", which fails safe.

### 8. Distribution by pinned commit

Projects record the kit version and commit. CI checks the kit out at that commit, so a project is verified by the exact rules it adopted, and a kit release cannot break a project until the project runs `gdk upgrade`.
*Alternative:* publish to a package registry. Deferred until there is a reason; a git checkout has no registry in its trust path.

### 9. Agent-neutral by construction

The canonical instruction file is `AGENTS.md`, the cross-vendor convention. Vendor files are pointers to it. The guard speaks the pre-tool hook JSON shape and is also a plain command and a git hook, so the same logic serves any agent and no agent. See [AI engineering](ai-engineering.md).

## Core, optional, project-specific

| Layer | Contents | Who decides |
|---|---|---|
| **Core** (always) | Manifest, constitution, levels, secrets checks, waivers, guard, sync and drift | Kit |
| **Modules** (opt-in) | `agents` · `governance` (tasks, specs, ADRs, registers, level documents) · `supply-chain` · `ci-github` | Project, in `gdk.json` |
| **Project-specific** (never in the kit) | Stack, architecture, test tools, deployment, domain rules | Project, in its ADRs and `AGENTS.md` notes |

The test for adding something to the core: would it be true for a game prototype, a payment API and a CLI library alike? If not, it is a module or it belongs to the project.

## Layout of this repository

| Path | Role |
|---|---|
| `bin/`, `src/` | The CLI: `manifest` (schema), `policy` (levels), `render` (files wanted), `sync` (ownership, lock), `checks` (verification), `deps` (registry), `cli` |
| `kit/runtime/guard.mjs` | Self-contained guard, copied into projects |
| `kit/templates/` | The agents block, record templates, level documents |
| `docs/` | This documentation and the kit's own ADRs and tasks |
| `test/` | The kit's tests, including "the docs match the code" and "the kit passes its own check" |
