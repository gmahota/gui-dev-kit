---
id: 0001
title: Manifest plus verifier with zero dependencies
status: accepted
date: 2026-12-13
supersedes:
---

# ADR 0001 · Manifest plus verifier with zero dependencies

## Context

The kit must serve projects of any stack and any seriousness, be usable by several AI agents and by people without one, and keep improving after projects have adopted it. It is maintained by one person, so its own upkeep has to stay small.

## Options considered

1. **Project template per stack.** Fast first day. Encodes stack choices, cannot be updated in place, multiplies with every stack.
2. **Plugin for one coding agent.** Rich in-session behaviour. Nothing works for another agent, for a human, or in CI.
3. **Manifest plus verifier.** The project declares what it is in one file; a CLI renders the few governance files and verifies the rest. No application code.
4. **Do nothing; rely on habit.** No upkeep, and no protection on the day habit fails.

## Decision

Option 3, implemented in Node.js with built-in modules only, distributed as a git repository pinned by commit.

Deciding reasons: governance is the part that is constant across stacks; verification in CI is the only enforcement that does not depend on which agent or person did the work; and a tool that enforces supply-chain rules should have no supply chain.

## Consequences

- Easier: adopting the kit in an existing project, mixing agents, upgrading, reading the whole implementation.
- Harder: no YAML or TOML parsing, so configuration checks use narrow patterns and treat the unparseable as unset. No scaffolding of application code.
- Revisit if the pattern-based readers produce false results in real projects, or if a second maintainer makes a package-registry release worth its cost.

Detailed trade-offs for each design choice are in [architecture.md](../architecture.md).
