import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import os from 'node:os';
import { KIT_ROOT, KIT_VERSION } from '../src/util.mjs';

const json = (rel) => JSON.parse(fs.readFileSync(path.join(KIT_ROOT, rel), 'utf8'));
const frontMatter = (text) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  assert.ok(m, 'missing front matter');
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const f = /^([\w-]+):\s*(.*)$/.exec(line);
    if (f) fields[f[1]] = f[2].trim();
  }
  return { fields, body: m[2] };
};
const helpCommands = () => {
  const help = execFileSync(process.execPath, [path.join(KIT_ROOT, 'bin/gdk.mjs'), 'help'], { encoding: 'utf8' });
  return new Set([...help.matchAll(/^ {2}gdk ([a-z]+)(?: ([a-z]+))?/gm)].flatMap((m) => [m[1], m[2] ? `${m[1]} ${m[2]}` : null]).filter(Boolean));
};
// Every "gdk <word> [<word>]" in prose must be a real command (or a real subcommand pair).
// Commands that take a subcommand are checked as a pair, so "gdk task approve" fails.
const WITH_SUBCOMMAND = new Set(['task', 'deps']);
const mentionedCommands = (text) =>
  [...text.replace(/gdk\.json|gdk:[a-z-]+|gdk\.mjs/g, '').matchAll(/\bgdk ([a-z]+)(?: ([a-z]+))?/g)].map((m) => (WITH_SUBCOMMAND.has(m[1]) && m[2] ? `${m[1]} ${m[2]}` : m[1]));

test('manifest: plugin and marketplace are consistent with the package', () => {
  const plugin = json('.claude-plugin/plugin.json');
  const market = json('.claude-plugin/marketplace.json');
  const pkg = json('package.json');
  assert.equal(plugin.name, 'gui-dev-kit');
  assert.equal(plugin.version, pkg.version, 'plugin version must follow the package version');
  assert.equal(plugin.version, KIT_VERSION);
  assert.equal(plugin.license, pkg.license);
  assert.ok(plugin.description && plugin.author?.name && plugin.repository);
  assert.equal(market.name, 'gui-dev-kit');
  assert.ok(market.owner?.name);
  assert.equal(market.plugins.length, 1);
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, './', 'the plugin is the repository root');
  assert.ok(!('version' in market.plugins[0]), 'version lives in plugin.json only, so the two cannot disagree');
  assert.ok(!fs.existsSync(path.join(KIT_ROOT, 'hooks/hooks.json')), 'no plugin hooks: the guard is installed per project');
});

test('skills: valid front matter, real commands, existing files', () => {
  const dir = path.join(KIT_ROOT, 'skills');
  const names = fs.readdirSync(dir);
  assert.ok(names.length >= 5, 'expected the kit workflows as skills');
  const commands = helpCommands();
  for (const name of names) {
    const text = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8');
    const { fields, body } = frontMatter(text);
    assert.equal(fields.name, name, `${name}: name must match its folder`);
    assert.ok(fields.description?.length > 40, `${name}: description too short to be chosen well`);
    for (const c of mentionedCommands(body)) assert.ok(commands.has(c), `${name}: "gdk ${c}" is not a command`);
    for (const m of body.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) assert.ok(fs.existsSync(path.join(KIT_ROOT, m[1])), `${name}: ${m[1]} does not exist`);
    // A variable lost while writing the file leaves a path at the filesystem root.
    assert.ok(!/[`"]\/(?:CHANGELOG|bin|README|docs)\b/.test(body), `${name}: a path starts at the root, \${CLAUDE_PLUGIN_ROOT} was probably lost`);
  }
});

test('agent: the reviewer has no Write, NotebookEdit or Agent tool, and records its verdict', () => {
  const { fields, body } = frontMatter(fs.readFileSync(path.join(KIT_ROOT, 'agents/reviewer.md'), 'utf8'));
  assert.equal(fields.name, 'reviewer');
  assert.ok(fields.description?.length > 40);
  const tools = fields.tools.split(',').map((t) => t.trim());
  for (const t of ['Write', 'NotebookEdit', 'Agent']) assert.ok(!tools.includes(t), `reviewer must not have ${t}`);
  assert.match(body, /gdk task review/);
  const commands = helpCommands();
  for (const c of mentionedCommands(body)) assert.ok(commands.has(c), `reviewer: "gdk ${c}" is not a command`);
});

test('launcher: bin/gdk runs the CLI from any directory', (t) => {
  const sh = spawnSync('sh', ['-c', 'exit 0']);
  if (sh.error) return t.skip('no POSIX shell on this machine');
  const launcher = path.join(KIT_ROOT, 'bin/gdk');
  assert.ok(fs.readFileSync(launcher, 'utf8').startsWith('#!/bin/sh\n'), 'POSIX shebang, LF line endings');
  const mode = spawnSync('git', ['ls-files', '-s', 'bin/gdk'], { cwd: KIT_ROOT, encoding: 'utf8' }).stdout;
  if (mode) assert.match(mode, /^100755/, 'bin/gdk must be committed as executable');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gdk-launch-'));
  const r = spawnSync('sh', [launcher.replace(/\\/g, '/'), '--version'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), KIT_VERSION);
});
