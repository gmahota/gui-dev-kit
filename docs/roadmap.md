# Roadmap

Ordered by what was learned validating version 0.1.0, not by ambition. Each item names the limitation that motivates it. Items graduate through the [learning loop](evolution.md): validated in a real project first, advisory before required.

## Validation done for 0.1.0

Three throwaway projects were initialised and exercised end to end on Windows with Node 26 and npm 11:

| Project | Level | Exercised | Found and fixed |
|---|---|---|---|
| Game prototype, no stack | experimental | init, check | Nothing imposed beyond `AGENTS.md`, ignore rules and the secret scan, as intended |
| SaaS, Node | mvp, raised to production | init, check, lockfile, verify, tasks, a commit containing a token (blocked), level change | The task template's empty checkbox counted as an acceptance criterion; `npm ci` was proposed for projects with no dependencies |
| Ledger API, Python with uv | critical | init, check, drift of a managed file, lockfile age audit and package assessment against the live registries | Kit checkout directory in CI would have been scanned as project files |

Not validated: the generated GitHub workflows have not run on GitHub; no agent other than Claude Code has been driven through the guard; nothing was tested on macOS or Linux beyond the CI matrix definition.

## Next (0.2): prove it on a real project

1. **Run the generated workflows for real.** Adopt the kit in one real repository at `mvp`, fix whatever the first CI run reveals, and only then tag a release. *Limitation: the workflows are built from the actions' documented inputs and pinned commits, but are unexecuted.*
2. **Tag releases.** `v0.1.0` and onwards, so projects can pin a tag-plus-commit and the constitution link in `AGENTS.md` is stable. *Limitation: a project initialised from an unpushed kit commit records a commit CI cannot fetch.*
3. **More agent adapters, verified.** Ship hook configuration for other agents that support pre-tool hooks, and the setting some agents need in order to read `AGENTS.md`. Each one only after being exercised with the real tool. *Limitation: only one agent's hook is wired today; the others get the instructions and the CI checks, but no early feedback.*
4. **Extension points for managed workflows.** Let `gdk.json` add setup steps and services to the generated CI. *Limitation: a project that needs a database in CI must currently turn the module off or add a second workflow.*

## Then (0.3): wider and deeper

5. **Repository settings check.** An online `gdk doctor` that reads branch protection, required reviews and secret-scanning settings through the forge CLI, and a generated code-owners file for protected paths. *Limitation: the strongest control over protected paths is a repository setting the kit cannot see.*
6. **Ecosystem depth.** Age audit for Go and Rust lockfiles; write the cooldown setting for pnpm, Yarn and Bun instead of only describing it; Deno. *Limitation: see the table in [security](security.md).*
7. **Name-similarity warning** in `gdk deps assess`, without shipping a hand-maintained list of popular packages. *Limitation: typosquatting is currently caught only by the indirect signals of age and adoption.*
8. **Monorepos.** One manifest per workspace with a shared root. *Limitation: the kit assumes one project per repository.*
9. **Licence policy and SAST/DAST slots** as optional checks at `production`.

## Later: the loop across projects

10. **Cross-project view.** A command that reads several project checkouts and reports levels, kit versions, active waivers and recurring learnings, to drive the quarterly review described in [evolution](evolution.md). *Limitation: the learning loop is per project and manual.*
11. **Waiver statistics feeding rule retirement.**
12. **Interactive `gdk init`** for first-time use.
13. **Registry distribution with provenance**, if and when a git checkout stops being enough.

## Deliberately not planned

- Scaffolding application code or choosing frameworks.
- An orchestration layer for multiple agents. The kit defines the files agents hand work over with; running them is the agents' job.
- Any dependency.
