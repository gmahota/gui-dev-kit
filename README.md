# GUI Dev Kit

A personal software engineering framework. It gives every project the same foundations (how work is specified, reviewed, secured and evolved) while leaving the stack, the architecture and the amount of process to the project.

It is not a boilerplate. It contains no application code and prefers no framework. It is a small manifest, a set of rules that state how they are enforced, and a dependency-free CLI that verifies them.

```
gdk init --type saas --level mvp     # describe the project once
gdk check                            # is it honouring what its level requires?
gdk verify                           # run its quality commands, in order
gdk level production                 # it got real: what do I owe now?
```

## Why

| A conventional template | This kit |
|---|---|
| Picks a stack | Stack-agnostic: Node, Python, Go, Rust or anything else |
| Same rules for a prototype and a payment system | Rigour follows a declared [maturity level](docs/maturity-levels.md) |
| Rules written as prose | Rules [say how they are enforced](docs/constitution.md); most are checked by `gdk check` in CI |
| Instructions for one AI assistant | One `AGENTS.md` for every agent and human; vendor files are pointers |
| Copied once, then drifts | Versioned; `gdk status` shows drift, `gdk upgrade` applies updates without overwriting your edits |
| The author says it is done | Criteria carry commands; the kit runs them and records the evidence |
| Grows by accretion | Mistakes become rules only [after evidence and approval](docs/evolution.md) |

## Quick start

Requires Node.js 20 or newer and git. No other dependencies.

```
git clone https://github.com/gmahota/gui-dev-kit
npm install --global ./gui-dev-kit        # puts "gdk" on your PATH (the kit has no dependencies to fetch)
```

In Claude Code, the kit is also a plugin: `gdk` for the agent, skills for each workflow and an independent reviewer agent. See [the guide](docs/guide.md#as-a-claude-code-plugin).

```
/plugin install gui-dev-kit --marketplace gmahota/gui-dev-kit
```

In a new or existing project:

```
cd my-project
gdk init --type api --level mvp
gdk check
```

`init` detects the ecosystem and existing scripts, writes `gdk.json`, and creates only what the chosen level needs. At `experimental` that is an `AGENTS.md`, a `.gitignore`, and a pre-commit secret scan: nothing else.

## Maturity levels

| Level | For | The kit asks for |
|---|---|---|
| `experimental` | Trying an idea | No secrets in git, safe CI if any. Nothing else. |
| `mvp` | Real users | + locked and aged dependencies, lint and tests, CI with secret and vulnerability scanning, tasks with acceptance criteria |
| `production` | People depend on it | + typecheck and build, independent review, ADRs, observability and risk documents, SBOM, install scripts off |
| `critical` | Failure is serious | + integration and contract tests, threat model, tested runbook |

Requirements also vary by project type (`web`, `saas`, `api`, `agent`, `mobile`, `library`, `cli`, `automation`): an AI agent owes evals from `mvp`, an API owes contract tests at `critical`. The full matrix is generated from the code in [docs/maturity-levels.md](docs/maturity-levels.md).

A requirement that is wrong for a project is waived in `gdk.json` with a reason and an expiry date. Expired waivers fail.

## What it puts in a project

| File | Owner | Purpose |
|---|---|---|
| `gdk.json` | you | Type, level, ecosystems, modules, quality commands, waivers |
| `AGENTS.md` | you + a kit block | Instructions for every contributor, human or agent |
| `CLAUDE.md` | kit | One line pointing to `AGENTS.md` |
| `.gdk/guard.mjs`, `.gdk/hooks/` | kit | Pre-commit secret scan and agent command guard |
| `.gdk/lock.json` | kit | Hashes of kit-owned files, for drift detection |
| `.npmrc` (npm projects) | you | Seven-day release cooldown, install scripts off |
| `.github/workflows/*.yml` (`ci-github` module) | kit | CI and security scanning, actions pinned by commit |
| `docs/tasks`, `docs/specs`, `docs/adr`, `docs/learnings` | you | Created on demand with `gdk new` |

Kit-owned files are updated by `gdk sync` only while you have not edited them. Your files are never rewritten.

## Commands

| Command | Does |
|---|---|
| `gdk init [dir]` | Start governing a project |
| `gdk check` | Verify the project against its level. Offline and deterministic. |
| `gdk verify` | Run the declared quality commands in order, stopping at the first failure |
| `gdk status` / `gdk sync` | Show / apply differences between the project and the kit |
| `gdk upgrade` | Adopt the kit version you are running |
| `gdk level <level>` | Change level and list what it now requires |
| `gdk new task\|spec\|prd\|adr\|learning "<title>"` | Create a numbered record from a template |
| `gdk tasks` | List tasks by status |
| `gdk next` | Resume summary for the start of a session |
| `gdk task run <id>` | Run the task's `run:` criteria, record evidence, tick the boxes |
| `gdk task review <id> --by <who>` | Approve only verified code, or send back with `--changes` |
| `gdk deps assess <name>` | Before adding a dependency: age, adoption, install scripts |
| `gdk deps audit [--since ref]` | Check locked versions against the release cooldown |
| `gdk policy` | Print the level and check matrix |

## Documentation

- [User guide](docs/guide.md): step by step, from install to production, with a command reference
- [Constitution](docs/constitution.md): the twelve universal rules and how each is enforced
- [Maturity levels](docs/maturity-levels.md): what each level requires
- [Architecture](docs/architecture.md): design decisions, alternatives and trade-offs
- [Working with AI agents](docs/ai-engineering.md): shared instructions, roles, handoff, trust boundary
- [Security and supply chain](docs/security.md): threats, controls, exceptions
- [Evolution](docs/evolution.md): versioning, updates, the learning loop
- [Roadmap](docs/roadmap.md): known limits and what comes next

For one file to read offline or print, run `npm run docs` (HTML) or `npm run docs:pdf` (PDF, needs Chrome, Edge or Chromium). It is built from these sources and not committed.

## Status

Version 0.2.0. The checks, the sync engine and the guard are covered by the kit's own test suite, and the kit passes its own `gdk check`. The generated GitHub workflows follow the documented inputs of the actions they use but have not yet run in a real repository; see the [roadmap](docs/roadmap.md).

## Licence

[MIT](LICENSE)
