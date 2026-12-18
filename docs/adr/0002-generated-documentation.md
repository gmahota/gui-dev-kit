---
id: 0002
title: Generated documentation, not a committed PDF
status: accepted
date: 2026-12-18
supersedes:
---

# ADR 0002 · Generated documentation, not a committed PDF

## Context

People want to read the kit's documentation offline, print it, or hand it to someone as one file. The sources are a dozen Markdown files that GitHub renders well. A printable version is useful, but a document that exists in two forms will disagree with itself as soon as one of them changes, and a binary file in git cannot be reviewed in a diff.

## Options considered

1. **Commit a PDF produced by hand** (word processor or print-to-PDF). Easiest to start. It drifts the first time a Markdown file changes, nobody can review its changes, and every revision adds megabytes to the repository history for ever.
2. **Commit a generated PDF.** Reproducible, but still unreviewable and still grows the history; it is out of date between a change and the next regeneration.
3. **Generate on demand, do not commit.** A script builds one HTML file from the Markdown and prints it to PDF with a Chromium-based browser when one is installed. Output goes to `dist/`, which is ignored.
4. **A documentation website** generator. More than this needs, and a dependency.

## Decision

Option 3. `npm run docs` builds `dist/gui-dev-kit-docs.html`; `npm run docs:pdf` adds `dist/gui-dev-kit-docs.pdf`. The builder uses Node built-ins only, like the rest of the kit. Tests keep the sources consistent: every CLI command appears in the guide, every relative link and heading anchor resolves, and the built document contains every source in order.

## Consequences

- Easier: the printed form is always exactly the repository at that commit, and its cover says which commit and version.
- Harder: producing the PDF needs a Chromium-based browser on the machine; without one the HTML can still be printed from any browser. The renderer supports only the Markdown this repository uses; a construct it does not know is shown as plain text and caught by review of the built output.
- Revisit if the documentation is published somewhere that needs a committed artefact. Then build it in CI and attach it to a release, rather than committing it.
