# Security and supply chain

Security here means three concrete things: secrets stay secret, third-party code is admitted carefully, and the pipeline cannot be turned against the project. Each threat below names the control and the check that verifies it.

## Principles

1. **Use the tool's own control, then verify it.** Package managers now implement minimum release age and script blocking natively. The kit configures those and checks the configuration; it does not reimplement resolution.
2. **Authoritative controls live outside the agent.** A hook that inspects command text can be evaded (`sh -c`, a script file). Hooks give fast feedback; CI and repository settings decide.
3. **Popularity is not safety.** Several widely used packages and actions were compromised in 2025 and 2026 by phished maintainers and repointed tags; the malicious versions were typically removed within hours to days. A cooldown turns that detection window into protection.
4. **Exceptions are explicit and expire.**

## Threats and controls

| Threat | Control | Verified by |
|---|---|---|
| Freshly published malicious release of a legitimate package | Cooldown: releases younger than `dependencies.cooldownDays` (default 7) are refused by the package manager | `deps.cooldown` offline; `gdk deps audit --since <base>` in CI re-checks every newly locked version against the registry |
| Malicious install script (worm-style propagation) | Install scripts off; rebuild only what you trust | `deps.install-scripts` |
| Typosquatting, hallucinated package names | `gdk deps assess <name>` before adding: missing package, very young package, low adoption and install scripts are surfaced; the guard asks before any install | Agent hook (early), human review |
| Dependency confusion, lockfile tampering | Every locked package must resolve from an allowed registry host | `deps.registries` |
| Unreproducible installs | Committed lockfile; CI installs frozen | `deps.lockfile` |
| Known vulnerabilities | OSV scan on every change and weekly; dependency review on pull requests | `security.yml` (from `mvp`) |
| Compromised CI action (repointed tag) | Actions pinned by full commit SHA, or the forge's workflow lockfile | `ci.pinned-actions` |
| Over-privileged CI token, hostile pull request | `permissions: contents: read` by default, credentials not persisted, no `pull_request_target` | `ci.permissions`, `ci.untrusted-triggers`; workflow static analysis from `production` |
| Committed secret | `.gitignore` defaults, pre-commit scan, repository scan in CI | `secrets.files`, `secrets.content`, secret-scanning job |
| Secret leaked into an agent transcript | Guard refuses commands that print credential files or secret variables | Agent hook (early) |
| Prompt injection through content the agent reads | Trust boundary in `AGENTS.md`; protected paths; least-privilege CI so a hijacked agent cannot do much | Judgement plus the layers above |
| Agent quietly weakening the rules | Protected paths need owner approval; managed files are hash-tracked | `kit.sync`, `waivers.expiry`, code-owner review |
| Unknown composition at release | SBOM (CycloneDX) generated in CI from `production` | `security.yml` |

## Cooldown exceptions

A security fix sometimes has to be adopted before it is seven days old. Record it, with an end date:

```json
"dependencies": {
  "cooldownDays": 7,
  "exceptions": [
    { "name": "example-lib", "version": "4.2.1", "reason": "fixes GHSA-xxxx-xxxx-xxxx, exploited in the wild", "expires": "2027-01-20" }
  ]
}
```

The package manager also needs its own per-package exclusion for that version (each manager has one). Once the version has aged past the cooldown the exception is dead weight; `waivers.expiry` fails when its date passes so it gets removed.

## Where each ecosystem stands

| Ecosystem | Cooldown setting checked | Lockfile | Age audit | Notes |
|---|---|---|---|---|
| Node (npm, pnpm, Yarn, Bun) | yes, in each manager's own file and unit | yes | npm, pnpm, Yarn lockfiles | The kit writes `.npmrc` for npm; for the others it tells you the line to add. |
| Python | `exclude-newer` for uv | uv, Poetry, PDM, Pipenv, pylock | uv.lock, poetry.lock, pinned requirements | Other installers: waive `deps.cooldown` naming the control you use. |
| Rust | `global-min-publish-age` | `Cargo.lock` | not yet | |
| Go | none exists in the toolchain | `go.sum` | not yet | Rely on the update bot's cooldown and the checksum database. |

## What the kit does not do

It does not sandbox agents, scan application code for vulnerabilities (SAST), or test a running system (DAST). Use the agent's own sandbox and permission modes, and add SAST or DAST as quality commands when the level justifies them. Branch protection and required reviews are repository settings the kit cannot see; turn them on from `production`.

## Reporting a vulnerability in the kit

See [SECURITY.md](../SECURITY.md).
