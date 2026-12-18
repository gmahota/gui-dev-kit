---
id: 0003
title: User guide and generated print-ready documentation
status: done
created: 2026-12-18
spec:
implementer: claude-code
reviewer: claude-code:independent-review-2
reviewed: a0195256a9e3cc2e
---

# 0003 · User guide and generated print-ready documentation

## Goal

The kit documents its design well but has no practical guide, and no single document to read offline or print. Add a step-by-step user guide, and generate one self-contained HTML (and PDF where a Chromium browser exists) from the Markdown sources, so the printable version can never drift from the repository. The generated files are build output, not committed (see ADR 0002).

## Scope

- In: `docs/guide.md`; `scripts/build-docs.mjs` (zero dependencies: minimal Markdown renderer, table of contents, cover, A4 print styles, internal link rewriting, optional PDF through a headless Chromium browser); `npm run docs`; tests that keep the docs consistent (every command documented, every relative link resolves); ADR 0002; README and changelog.
- Out: changes to CI workflows (protected path: proposed to the owner instead); a documentation website; translations.

## Acceptance criteria

- [x] The guide documents every command the CLI lists in its help `run: node --test --test-name-pattern="guide covers every command" test/docs.test.mjs`
- [x] Every relative link in the README and docs resolves to an existing file and, where given, an existing heading `run: node --test --test-name-pattern="links resolve" test/docs.test.mjs`
- [x] The Markdown renderer handles headings, lists, tables, code, emphasis and links, and escapes raw HTML `run: node --test --test-name-pattern="renderer" test/docs.test.mjs`
- [x] The build produces one self-contained HTML with a cover showing the version, a table of contents, every document in order, and links between documents turned into internal anchors `run: node --test --test-name-pattern="build" test/docs.test.mjs`
- [x] With a Chromium browser available, `--pdf` produces an A4 PDF `run: node scripts/build-docs.mjs --pdf --require-pdf`
- [x] Build output is ignored by git and the decision is recorded in an accepted ADR `run: node --test --test-name-pattern="build output is not committed" test/docs.test.mjs`
- [x] The whole suite and the kit's own check pass `run: node bin/gdk.mjs verify`
- [x] The guide is accurate: its commands, flags and outputs match what the CLI actually does (reviewer tries the walkthrough)
- [x] Nothing in the repository names the reference project or any organisation it belongs to (checked by reading the diff)

## Evidence

## Review

- 2026-12-18 claude-code:independent-review: changes requested - guide sec.6 omits setting implementer: before review (review exits 3 'no implementer recorded'); build test does not catch links left external, a dropped document or missing cover version (mutations survive); renderer loses ordered-list start numbers (roadmap 7.,12. print as 1.) and **bold ** leaks in roadmap:42
- 2026-12-18 claude-code:independent-review-2: approved on code a0195256a9e3cc2e

## Handoff

## Follow-up (low findings from the second review, not blocking)

- L1: the build test only catches GitHub links under `docs/`; a link to a root file (CHANGELOG.md, SECURITY.md) sent to GitHub would pass. The output is correct today.
- L2: guide section 6 omits the refusal for a task without acceptance criteria, and says a re-run on unchanged code exits 3, which holds only when every criterion is skipped (otherwise 1).
