import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DOCS, anchorFor, build, headingSlugs, renderMarkdown } from '../scripts/build-docs.mjs';
import { KIT_ROOT, KIT_VERSION, parseFrontMatter, read } from '../src/util.mjs';

const gdkHelp = () => spawnSync(process.execPath, [path.join(KIT_ROOT, 'bin/gdk.mjs'), 'help'], { encoding: 'utf8' }).stdout;

test('guide covers every command the CLI lists', () => {
  const guide = read(KIT_ROOT, 'docs/guide.md');
  assert.ok(guide, 'docs/guide.md is missing');
  const commands = [...gdkHelp().matchAll(/^ {2}gdk ([a-z]+(?: (?:run|review|assess|audit))?)/gm)].map((m) => m[1]);
  assert.ok(commands.length >= 14, `parsed only ${commands.length} commands from help`);
  for (const c of commands) assert.ok(guide.includes(`gdk ${c}`), `docs/guide.md does not mention "gdk ${c}"`);
});

test('links resolve: every relative link in README and docs points to an existing file and heading', () => {
  const files = ['README.md', 'CHANGELOG.md', 'SECURITY.md', ...fs.readdirSync(path.join(KIT_ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`), ...fs.readdirSync(path.join(KIT_ROOT, 'docs/adr')).map((f) => `docs/adr/${f}`)];
  const broken = [];
  for (const file of files) {
    const text = read(KIT_ROOT, file).replace(/```[\s\S]*?```/g, '');
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1];
      if (/^(?:https?:|mailto:|#$)/.test(href)) continue;
      const [rel, hash] = href.split('#');
      const target = rel ? path.posix.normalize(path.posix.join(path.posix.dirname(file), rel)) : file;
      const content = read(KIT_ROOT, target);
      if (content === null) broken.push(`${file}: ${href} (no such file)`);
      else if (hash && target.endsWith('.md') && !headingSlugs(content).includes(hash)) broken.push(`${file}: ${href} (no such heading)`);
    }
  }
  assert.deepEqual(broken, []);
});

test('renderer: block and inline Markdown, escaping', () => {
  const html = renderMarkdown(
    [
      '# Title',
      '',
      'Some *em*, **strong**, `code <b>`, a [link](other.md#x) and <script>alert(1)</script>.',
      '',
      '- one',
      '- two with `x`',
      '',
      '1. first',
      '2. second',
      '',
      '| A | B |',
      '|---|---|',
      '| `a|b` | 2 |',
      '',
      '```json',
      '{ "a": "<b>" }',
      '```',
      '',
      '> quoted',
      '',
      '<!-- a comment -->',
      '---',
    ].join('\n'),
    { link: (h) => h.toUpperCase() },
  );
  assert.match(html, /<h1 id="title">Title<\/h1>/);
  assert.match(html, /<em>em<\/em>, <strong>strong<\/strong>, <code>code &lt;b&gt;<\/code>/);
  assert.match(html, /<a href="OTHER.MD#X">link<\/a>/);
  assert.ok(!html.includes('<script>'), 'raw HTML is escaped');
  assert.match(html, /<ul>\s*<li>one<\/li>\s*<li>two with <code>x<\/code><\/li>\s*<\/ul>/);
  assert.match(html, /<ol>\s*<li>first<\/li>\s*<li>second<\/li>\s*<\/ol>/);
  assert.match(html, /<th>A<\/th>\s*<th>B<\/th>/);
  assert.match(html, /<td><code>a\|b<\/code><\/td>/, 'a pipe inside code does not split the cell');
  assert.match(html, /<pre><code class="language-json">\{ "a": "&lt;b&gt;" \}\n?<\/code><\/pre>/);
  assert.match(html, /<blockquote>\s*<p>quoted<\/p>\s*<\/blockquote>/);
  assert.ok(!html.includes('a comment'), 'HTML comments are dropped');
  assert.match(html, /<hr>/);

  const nested = renderMarkdown('1. outer\n   1. inner a\n   2. inner b\n2. next\n\n## Later\n\n7. seventh\n8. eighth');
  assert.match(nested, /<ol>\n<li>outer\n<ol>\n<li>inner a<\/li>\n<li>inner b<\/li>\n<\/ol><\/li>\n<li>next<\/li>\n<\/ol>/, 'nested ordered list');
  assert.match(nested, /<ol start="7">/, 'a list keeps its first number');
  assert.equal(renderMarkdown('**the `gdk init` command**'), '<p><strong>the <code>gdk init</code> command</strong></p>');
  assert.equal(renderMarkdown('`**not bold**`'), '<p><code>**not bold**</code></p>');
});

test('build: one self-contained document with cover, contents, every doc in order, internal links', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gdk-docs-'));
  const { html: file } = build({ outDir: out });
  const html = fs.readFileSync(file, 'utf8');

  const cover = /<section class="cover">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? '';
  assert.ok(cover.includes(`<dd>${KIT_VERSION}</dd>`), 'the cover shows the version');
  assert.match(html, /<nav class="toc">/);

  // Every document, from an independent list rather than DOCS itself.
  const expected = ['README.md', 'CHANGELOG.md', 'SECURITY.md', ...fs.readdirSync(path.join(KIT_ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`), ...fs.readdirSync(path.join(KIT_ROOT, 'docs/adr')).filter((f) => f.endsWith('.md')).map((f) => `docs/adr/${f}`)];
  for (const f of expected) assert.ok(html.includes(`<section class="doc" id="${anchorFor(f)}">`), `${f} is not in the built document`);
  let last = -1;
  for (const d of DOCS) {
    const at = html.indexOf(`<section class="doc" id="${anchorFor(d.file)}">`);
    assert.ok(at > last, `${d.file} out of order`);
    last = at;
    assert.ok(html.includes(`href="#${anchorFor(d.file)}"`), `${d.file} not in the table of contents`);
  }

  // Links between documents become anchors, including the heading part.
  const readme = /<section class="doc" id="readme">([\s\S]*?)<\/section>/.exec(html)[1];
  assert.match(readme, /<a href="#docs-guide">User guide<\/a>/, 'a link to another document becomes its anchor');
  const guide = /<section class="doc" id="docs-guide">([\s\S]*?)<\/section>/.exec(html)[1];
  assert.match(guide, /href="#docs-maturity-levels--waivers"/, 'a link to a heading in another document keeps the heading');
  assert.match(guide, /href="#docs-guide--9-keep-the-kit-up-to-date"/, 'a link to a heading in the same document stays inside it');
  assert.ok(!html.includes(`${'https://github.com/gmahota/gui-dev-kit'}/blob/main/docs/`), 'no link to a built document points to GitHub');
  assert.ok(!/href="[^"#:]+\.md/.test(html), 'a link to a .md file was not rewritten');
  for (const m of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${m[1]}"`), `dangling internal link #${m[1]}`);

  assert.ok(!/<(?:link|script)\b[^>]*(?:src|href)=/.test(html), 'no external resources');
  assert.match(html, /@page\s*\{[^}]*size:\s*A4/);
  const body = html.slice(html.indexOf('<body>')).replace(/<pre>[\s\S]*?<\/pre>|<code>[\s\S]*?<\/code>/g, '');
  for (const leak of ['**', '](', '|---', '&lt;!--', '`']) assert.ok(!body.includes(leak), `Markdown leaked into the output: ${leak}`);
});

test('build output is not committed, and the decision is an accepted ADR', () => {
  assert.match(read(KIT_ROOT, '.gitignore'), /^\/?dist\/?$/m);
  const adr = fs.readdirSync(path.join(KIT_ROOT, 'docs/adr')).map((f) => read(KIT_ROOT, `docs/adr/${f}`)).find((t) => /generated/i.test(parseFrontMatter(t).data.title ?? ''));
  assert.ok(adr, 'no ADR about generated documentation');
  assert.equal(parseFrontMatter(adr).data.status, 'accepted');
});
