#!/usr/bin/env node
// Builds one self-contained, print-ready HTML from the repository's Markdown, and a PDF when a
// Chromium-based browser is available. Output goes to dist/ and is never committed (ADR 0002):
// the Markdown is the source of truth, the printable form is regenerated from it.
//
//   node scripts/build-docs.mjs [--pdf] [--require-pdf] [--out <dir>]
//
// Node built-ins only. The Markdown renderer covers what this repository uses, nothing more.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KIT_ROOT, KIT_VERSION, git, norm, read, today } from '../src/util.mjs';

const REPO_URL = 'https://github.com/gmahota/gui-dev-kit';

/** Reading order of the printed document. Part names group the table of contents. */
export const DOCS = [
  { file: 'README.md', part: 'Start here' },
  { file: 'docs/guide.md', part: 'Start here' },
  { file: 'docs/constitution.md', part: 'Rules' },
  { file: 'docs/maturity-levels.md', part: 'Rules' },
  { file: 'docs/ai-engineering.md', part: 'Practice' },
  { file: 'docs/security.md', part: 'Practice' },
  { file: 'docs/architecture.md', part: 'Design' },
  { file: 'docs/evolution.md', part: 'Design' },
  ...fs
    .readdirSync(path.join(KIT_ROOT, 'docs/adr'))
    .filter((f) => /^\d{4}-.*\.md$/.test(f))
    .sort()
    .map((f) => ({ file: `docs/adr/${f}`, part: 'Decisions' })),
  { file: 'docs/roadmap.md', part: 'Reference' },
  { file: 'CHANGELOG.md', part: 'Reference' },
  { file: 'SECURITY.md', part: 'Reference' },
];

export const anchorFor = (file) => file.replace(/\.md$/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

/** GitHub-compatible heading slug, so links written for GitHub also work in the printed form. */
export const slug = (text) =>
  text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-');

/** Slugs of every heading in a Markdown text, in GitHub's style (duplicates get -1, -2...). */
export function headingSlugs(md) {
  const seen = new Map();
  const out = [];
  for (const line of norm(md).replace(/```[\s\S]*?```/g, '').split('\n')) {
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const base = slug(m[1]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push(n ? `${base}-${n}` : base);
  }
  return out;
}

function inline(text, link) {
  // Code spans are literal: swap them for placeholders, format the rest, then put them back,
  // so emphasis and links may still wrap code ("**the `gdk init` command**").
  const codes = [];
  let s = text.replace(/`([^`]*)`/g, (all, code) => `\u0000${codes.push(`<code>${escapeHtml(code)}</code>`) - 1}\u0000`);
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, href) => `<a href="${escapeAttr(link(href.replace(/&amp;/g, '&')))}">${label}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (all, i) => codes[Number(i)]);
}

const splitRow = (line) => {
  const cells = [];
  let cur = '';
  let code = false;
  for (const ch of line.trim().replace(/^\||\|$/g, '')) {
    if (ch === '`') code = !code;
    if (ch === '|' && !code) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
};

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

function renderList(lines, link, ids) {
  const base = LIST_ITEM.exec(lines[0])[1].length;
  const ordered = /\d/.test(LIST_ITEM.exec(lines[0])[2]);
  const items = [];
  for (const line of lines) {
    const m = LIST_ITEM.exec(line);
    if (m && m[1].length === base) items.push([m[3]]);
    else items.at(-1).push(line.slice(Math.min(base + 3, line.length - line.trimStart().length)));
  }
  const body = items
    .map(([first, ...rest]) => {
      const more = rest.join('\n').trim() ? renderBlocks(rest.join('\n'), link, ids) : '';
      return `<li>${inline(first, link)}${more ? `\n${more}` : ''}</li>`;
    })
    .join('\n');
  const start = ordered ? Number.parseInt(LIST_ITEM.exec(lines[0])[2], 10) : 1;
  return ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>\n${body}\n</ol>` : `<ul>\n${body}\n</ul>`;
}

function renderBlocks(md, link, ids) {
  const lines = norm(md).replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```(\w*)\s*$/.exec(line);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i]);
      i++;
      out.push(`<pre><code${fence[1] ? ` class="language-${fence[1]}"` : ''}>${escapeHtml(body.join('\n'))}\n</code></pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      out.push(`<h${h[1].length} id="${ids(h[2])}">${inline(h[2], link)}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) {
      const head = splitRow(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(splitRow(lines[i]));
      out.push(
        `<table>\n<thead><tr>${head.map((c) => `\n<th>${inline(c, link)}</th>`).join('')}\n</tr></thead>\n<tbody>\n${rows.map((r) => `<tr>${r.map((c) => `\n<td>${inline(c, link)}</td>`).join('')}\n</tr>`).join('\n')}\n</tbody>\n</table>`,
      );
      continue;
    }
    if (line.startsWith('>')) {
      const body = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) body.push(lines[i].replace(/^>\s?/, ''));
      out.push(`<blockquote>\n${renderBlocks(body.join('\n'), link, ids)}\n</blockquote>`);
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const base = LIST_ITEM.exec(line)[1].length;
      const ordered = /\d/.test(LIST_ITEM.exec(line)[2]);
      // Another item of this list: deeper, or at this depth with the same kind of marker.
      const sameList = (l) => {
        const m = LIST_ITEM.exec(l ?? '');
        return Boolean(m) && (m[1].length > base || (m[1].length === base && /\d/.test(m[2]) === ordered));
      };
      const block = [];
      for (; i < lines.length; i++) {
        const l = lines[i];
        if (sameList(l)) block.push(l);
        else if (LIST_ITEM.test(l) && LIST_ITEM.exec(l)[1].length <= base) break;
        else if (l.trim() && l.length - l.trimStart().length > base) block.push(l);
        else if (!l.trim() && sameList(lines[i + 1])) continue;
        else break;
      }
      out.push(renderList(block, link, ids));
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !/^(?:#{1,6}\s|\s*```|>|\s*\|)/.test(lines[i]) && !LIST_ITEM.test(lines[i]); i++) para.push(lines[i].trim());
    out.push(`<p>${inline(para.join(' '), link)}</p>`);
  }
  return out.join('\n');
}

/** Renders Markdown to HTML. `link` maps each href; `idPrefix` keeps heading ids unique per document. */
export function renderMarkdown(md, { link = (h) => h, idPrefix = '' } = {}) {
  const seen = new Map();
  const ids = (text) => {
    const base = slug(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${idPrefix}${n ? `${base}-${n}` : base}`;
  };
  return renderBlocks(md, link, ids);
}

const stripFrontMatter = (md) => norm(md).replace(/^---\n[\s\S]*?\n---\n/, '');

function linkerFor(file, docAnchors) {
  return (href) => {
    if (/^[a-z]+:/i.test(href)) return href;
    const [rel, hash] = href.split('#');
    const target = rel ? path.posix.normalize(path.posix.join(path.posix.dirname(file), rel)) : file;
    if (docAnchors.has(target)) return `#${docAnchors.get(target)}${hash ? `--${hash}` : ''}`;
    return `${REPO_URL}/blob/main/${target}${hash ? `#${hash}` : ''}`;
  };
}

const CSS = `
@page { size: A4; margin: 20mm 18mm 22mm; @bottom-center { content: counter(page); font: 9pt system-ui, sans-serif; color: #777; } }
@page :first { @bottom-center { content: none; } }
:root { --ink: #1d232b; --muted: #5d6773; --rule: #d9dee4; --accent: #2457a6; --code: #f3f5f8; }
* { box-sizing: border-box; }
html { font: 10.5pt/1.55 "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; color: var(--ink); }
body { margin: 0 auto; max-width: 180mm; padding: 0 6mm; }
h1, h2, h3, h4 { line-height: 1.25; break-after: avoid; }
h1 { font-size: 21pt; margin: 0 0 10pt; padding-bottom: 6pt; border-bottom: 2px solid var(--ink); }
h2 { font-size: 14pt; margin: 18pt 0 6pt; }
h3 { font-size: 11.5pt; margin: 14pt 0 4pt; }
p, li { orphans: 3; widows: 3; }
a { color: var(--accent); text-decoration: none; }
code { font: 9pt/1.4 "Cascadia Mono", Consolas, "SFMono-Regular", Menlo, monospace; background: var(--code); padding: 0 3px; border-radius: 3px; }
pre { background: var(--code); padding: 8pt 10pt; border-radius: 4px; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre code { padding: 0; background: none; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0 12pt; font-size: 9.5pt; break-inside: auto; }
th, td { border-bottom: 1px solid var(--rule); padding: 4pt 6pt; text-align: left; vertical-align: top; }
th { border-bottom: 1.5px solid var(--ink); }
tr { break-inside: avoid; }
blockquote { margin: 8pt 0; padding: 2pt 12pt; border-left: 3px solid var(--rule); color: var(--muted); }
hr { border: 0; border-top: 1px solid var(--rule); margin: 14pt 0; }
.cover { height: 247mm; display: flex; flex-direction: column; justify-content: center; break-after: page; }
.cover h1 { font-size: 34pt; border: 0; margin: 0; }
.cover .tagline { font-size: 13pt; color: var(--muted); max-width: 120mm; margin: 10pt 0 28pt; }
.cover dl { display: grid; grid-template-columns: max-content auto; gap: 3pt 14pt; color: var(--muted); font-size: 10pt; }
.cover dt { font-weight: 600; color: var(--ink); }
.toc { break-after: page; }
.toc h2 { font-size: 16pt; margin-top: 0; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc .part { font-weight: 700; text-transform: uppercase; letter-spacing: .06em; font-size: 8.5pt; color: var(--muted); margin: 12pt 0 3pt; }
.toc li li { padding-left: 14pt; font-size: 9.5pt; }
.doc { break-before: page; }
.source { font-size: 8.5pt; color: var(--muted); margin: 0 0 4pt; }
@media screen { body { padding: 24px; } .doc { border-top: 1px solid var(--rule); padding-top: 24px; margin-top: 48px; } .cover { height: auto; padding: 80px 0; } }
`;

/** Builds the HTML (and optionally the PDF). Returns {html, pdf} paths; pdf is null when skipped. */
export function build({ outDir = path.join(KIT_ROOT, 'dist'), pdf = false, requirePdf = false } = {}) {
  const anchors = new Map(DOCS.map((d) => [d.file, anchorFor(d.file)]));
  const sections = [];
  const toc = [];
  let part = null;
  for (const d of DOCS) {
    const md = stripFrontMatter(read(KIT_ROOT, d.file) ?? '');
    const title = /^#\s+(.+)$/m.exec(md)?.[1].replace(/`/g, '') ?? d.file;
    const anchor = anchors.get(d.file);
    const html = renderMarkdown(md, { link: linkerFor(d.file, anchors), idPrefix: `${anchor}--` });
    const subs = [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map((m) => `<li><a href="#${m[1]}">${m[2].replace(/<[^>]+>/g, '')}</a></li>`);
    if (d.part !== part) {
      part = d.part;
      toc.push(`<li class="part">${escapeHtml(part)}</li>`);
    }
    toc.push(`<li><a href="#${anchor}">${escapeHtml(title)}</a>${subs.length && d.part !== 'Decisions' ? `<ol>${subs.join('')}</ol>` : ''}</li>`);
    sections.push(`<section class="doc" id="${anchor}">\n<p class="source">${escapeHtml(d.file)}</p>\n${html}\n</section>`);
  }
  const commit = git(KIT_ROOT, ['rev-parse', '--short', 'HEAD'])?.trim() ?? 'unknown';
  const dirty = (git(KIT_ROOT, ['status', '--porcelain', '--', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'docs']) ?? '').trim() ? ' (with uncommitted changes)' : '';
  const doc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GUI Dev Kit ${KIT_VERSION} - Documentation</title>
<style>${CSS}</style>
</head>
<body>
<section class="cover">
<h1>GUI Dev Kit</h1>
<p class="tagline">A personal software engineering framework: rules that adapt to a project's maturity, work with any AI agent, and verify themselves.</p>
<dl>
<dt>Version</dt><dd>${KIT_VERSION}</dd>
<dt>Built</dt><dd>${today()} from commit ${escapeHtml(commit)}${dirty}</dd>
<dt>Source</dt><dd>${REPO_URL}</dd>
</dl>
</section>
<nav class="toc">
<h2>Contents</h2>
<ol>
${toc.join('\n')}
</ol>
</nav>
${sections.join('\n')}
</body>
</html>
`;
  fs.mkdirSync(outDir, { recursive: true });
  const htmlFile = path.join(outDir, 'gui-dev-kit-docs.html');
  fs.writeFileSync(htmlFile, doc);
  const result = { html: htmlFile, pdf: null };
  if (!pdf) return result;

  const browser = findBrowser();
  if (!browser) {
    const msg = 'no Chromium-based browser found (set GDK_BROWSER to its path); PDF skipped';
    if (requirePdf) throw new Error(msg);
    console.warn(`build-docs: ${msg}`);
    return result;
  }
  const pdfFile = path.join(outDir, 'gui-dev-kit-docs.pdf');
  fs.rmSync(pdfFile, { force: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gdk-docs-browser-'));
  try {
    spawnSync(browser, ['--headless', '--disable-gpu', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`, '--no-pdf-header-footer', '--print-to-pdf-no-header', `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href], { stdio: 'ignore', timeout: 120000 });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  const ok = fs.existsSync(pdfFile) && fs.readFileSync(pdfFile).subarray(0, 5).toString() === '%PDF-';
  if (!ok) {
    if (requirePdf) throw new Error(`the browser did not produce a PDF (${browser})`);
    console.warn('build-docs: the browser did not produce a PDF; HTML only');
    return result;
  }
  result.pdf = pdfFile;
  return result;
}

export function findBrowser() {
  if (process.env.GDK_BROWSER && fs.existsSync(process.env.GDK_BROWSER)) return process.env.GDK_BROWSER;
  const candidates = {
    win32: ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'].flatMap((p) => [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root, p))),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  }[process.platform] ?? [];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try {
      const found = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (found) return found;
    } catch {
      /* not installed */
    }
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  try {
    const r = build({ outDir: outAt >= 0 ? path.resolve(args[outAt + 1]) : undefined, pdf: args.includes('--pdf') || args.includes('--require-pdf'), requirePdf: args.includes('--require-pdf') });
    console.log(`html: ${path.relative(process.cwd(), r.html)}`);
    if (r.pdf) console.log(`pdf:  ${path.relative(process.cwd(), r.pdf)}`);
  } catch (e) {
    console.error(`build-docs: ${e.message}`);
    process.exit(1);
  }
}
