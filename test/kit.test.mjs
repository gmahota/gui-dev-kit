import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CHECKS, runChecks, toDays } from '../src/checks.mjs';
import { audit, judge, lockedPackages } from '../src/deps.mjs';
import { defaultManifest, validateManifest } from '../src/manifest.mjs';
import { policyMarkdown, requiredCommands } from '../src/policy.mjs';
import { ACTIONS, desiredFiles } from '../src/render.mjs';
import { apply, plan } from '../src/sync.mjs';
import { KIT_ROOT, KIT_VERSION, globToRegExp, read, write } from '../src/util.mjs';

const GDK = path.join(KIT_ROOT, 'bin/gdk.mjs');
const gdk = (cwd, ...args) => spawnSync(process.execPath, [GDK, ...args], { cwd, encoding: 'utf8' });

function tmpProject(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gdk-test-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [p, content] of Object.entries(files)) write(root, p, content);
  return root;
}

const manifest = (over = {}) => {
  const m = defaultManifest({ name: 'demo', type: 'web', level: 'mvp', ecosystems: ['node'], modules: ['agents', 'governance', 'supply-chain', 'ci-github'], kitVersion: KIT_VERSION, kitRef: 'a'.repeat(40) });
  m.commands = { lint: 'true', test: 'true' };
  return { ...m, ...over, project: { ...m.project, ...over.project } };
};
const failed = (root, m) => runChecks(root, m).results.filter((r) => r.severity === 'error').map((r) => r.id);
const future = '2999-01-01';

test('manifest validation rejects unknown values and unjustified waivers', () => {
  assert.deepEqual(validateManifest(manifest()), []);
  assert.ok(validateManifest(manifest({ project: { level: 'gold' } })).length);
  assert.ok(validateManifest(manifest({ waivers: [{ check: 'x', reason: 'because', expires: future }] })).length, 'reason too short');
  assert.ok(validateManifest(manifest({ waivers: [{ check: 'x', reason: 'a real explanation', expires: 'soon' }] })).length, 'bad date');
  assert.ok(validateManifest(manifest({ commands: { typecheck: { na: 'no' } } })).length, 'n/a needs a reason');
  assert.deepEqual(validateManifest(manifest({ commands: { typecheck: { na: 'plain JavaScript, no type system' } } })), []);
});

test('rigour grows with level and differs by project type', () => {
  assert.deepEqual(requiredCommands('web', 'experimental'), []);
  assert.deepEqual(requiredCommands('web', 'mvp'), ['lint', 'test']);
  assert.ok(requiredCommands('web', 'production').includes('e2e'));
  assert.ok(requiredCommands('api', 'critical').includes('contract'));
  assert.ok(requiredCommands('agent', 'mvp').includes('evals'));
  for (const c of CHECKS) assert.ok(c.error || c.warn, `${c.id} has no level`);
});

test('durations are read in each package manager unit', () => {
  assert.equal(toDays('7'), 7);
  assert.equal(toDays('10080', 'm'), 7);
  assert.equal(toDays('604800', 's'), 7);
  assert.equal(toDays('"1 week"'), 7);
  assert.equal(toDays('P7D'), 7);
  assert.equal(toDays('3d'), 3);
  assert.equal(toDays('soon'), null);
});

test('glob matching', () => {
  assert.ok(globToRegExp('.github/**').test('.github/workflows/ci.yml'));
  assert.ok(globToRegExp('*.json').test('gdk.json'));
  assert.ok(!globToRegExp('*.json').test('a/b.json'));
});

test('init then check passes for an experimental project, with no ceremony', () => {
  const root = tmpProject();
  const r = gdk(root, 'init', '--type', 'cli');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(root, '.github')), 'no CI imposed on a prototype');
  assert.ok(!fs.existsSync(path.join(root, 'docs')), 'no documents imposed on a prototype');
  assert.equal(read(root, 'CLAUDE.md').trim(), '@AGENTS.md');
  assert.equal(gdk(root, 'check').status, 0);
  assert.equal(gdk(root, 'init').status, 2, 'init refuses to run twice');
});

test('sync: updates untouched managed files, protects edited ones, never rewrites seeded ones', () => {
  const root = tmpProject({ 'package.json': '{}' });
  const m = manifest();
  apply(root, m);
  assert.ok(plan(root, m).steps.every((s) => ['ok', 'keep'].includes(s.action)), 'idempotent');

  // The kit changes its mind (level change re-renders the workflow): untouched file follows.
  const m2 = manifest({ project: { level: 'production' } });
  assert.equal(plan(root, m2).steps.find((s) => s.path === '.github/workflows/security.yml').action, 'update');

  // Local edit to a managed file is a conflict, and survives a normal sync.
  fs.appendFileSync(path.join(root, '.github/workflows/ci.yml'), '# local\n');
  assert.equal(plan(root, m).steps.find((s) => s.path === '.github/workflows/ci.yml').action, 'conflict');
  apply(root, m);
  assert.ok(read(root, '.github/workflows/ci.yml').includes('# local'));
  assert.ok(failed(root, manifest({ project: { level: 'production' } })).includes('kit.sync'));
  apply(root, m, { force: true });
  assert.ok(!read(root, '.github/workflows/ci.yml').includes('# local'));

  // Seeded files belong to the project.
  write(root, '.npmrc', 'min-release-age=30\n');
  apply(root, m);
  assert.equal(read(root, '.npmrc'), 'min-release-age=30\n');

  // The AGENTS.md block is replaced in place; text around it is the project's.
  write(root, 'AGENTS.md', `# Mine\n\nnotes above\n\n${read(root, 'AGENTS.md').slice(read(root, 'AGENTS.md').indexOf('<!-- gdk:begin'))}\nnotes below\n`);
  apply(root, m2);
  const agents = read(root, 'AGENTS.md');
  assert.ok(agents.includes('notes above') && agents.includes('notes below') && agents.includes('level `production`'));

  // A module that is switched off leaves an orphan, removed only on request.
  const m3 = { ...m2, modules: ['agents'] };
  assert.equal(apply(root, m3).find((s) => s.path === '.github/workflows/ci.yml').action, 'orphan');
  assert.equal(apply(root, m3, { prune: true }).find((s) => s.path === '.github/workflows/ci.yml').action, 'pruned');
});

test('checks: a healthy mvp project passes; each defect is caught', () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' } } });
  const root = tmpProject({ 'package.json': JSON.stringify({ dependencies: { a: '1.0.0' } }), 'package-lock.json': lock });
  const m = manifest();
  apply(root, m);
  assert.deepEqual(failed(root, m), []);

  fs.rmSync(path.join(root, 'package-lock.json'));
  assert.deepEqual(failed(root, m), ['deps.lockfile']);
  write(root, 'package-lock.json', lock.replace('registry.npmjs.org', 'evil.example'));
  assert.deepEqual(failed(root, m), ['deps.registries']);
  write(root, 'package-lock.json', lock);

  write(root, '.npmrc', 'min-release-age=2\nignore-scripts=true\n');
  assert.deepEqual(failed(root, m), ['deps.cooldown']);
  write(root, '.npmrc', 'min-release-age=7\nignore-scripts=true\n');

  write(root, 'CLAUDE.md', `${'Always do this.\n'.repeat(20)}`);
  assert.ok(failed(root, m).includes('agents.single-source'));
  apply(root, m, { force: true });

  write(root, '.github/workflows/extra.yml', 'on: push\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@v7\n');
  assert.deepEqual(failed(root, m).sort(), ['ci.permissions', 'ci.pinned-actions']);
  fs.rmSync(path.join(root, '.github/workflows/extra.yml'));

  write(root, 'src/config.js', `const t = "ghp_${'b'.repeat(36)}";\n`);
  write(root, '.env.production', 'A=1\n');
  fs.rmSync(path.join(root, '.gitignore'));
  assert.deepEqual(failed(root, m).sort(), ['secrets.content', 'secrets.files']);
});

test('governance: readiness, done and independent review are mechanical', () => {
  const root = tmpProject({ 'package.json': '{}' });
  const m = manifest({ project: { level: 'production' }, commands: { lint: 'true', test: 'true', typecheck: 'true', build: 'true', e2e: 'true' } });
  apply(root, m);
  const task = (fm, body) => write(root, 'docs/tasks/0001-a.md', `---\nid: 0001\ntitle: A\n${fm}\n---\n${body}`);
  const ids = () => failed(root, m).filter((id) => id.startsWith('work.'));
  write(root, 'docs/adr/0001-stack.md', '---\nid: 0001\nstatus: accepted\n---\n');

  task('status: todo', '- [ ] \n');
  assert.deepEqual(ids(), []);
  task('status: doing', '- [ ] \n');
  assert.deepEqual(ids(), ['work.acceptance'], 'empty placeholder is not a criterion');
  task('status: done\nimplementer: claude-code\nreviewer: claude-code', '- [x] works\n- [ ] fast\n');
  assert.deepEqual(ids(), ['work.acceptance', 'work.independent-review']);
  task('status: done\nimplementer: claude-code\nreviewer: human:owner', '- [x] works\n- [x] fast\n');
  assert.deepEqual(ids(), []);
  write(root, 'docs/tasks/0001-b.md', '---\nstatus: todo\n---\n');
  write(root, 'docs/tasks/Notes.md', '---\nstatus: later\n---\n');
  assert.equal(runChecks(root, m).results.filter((r) => r.id === 'work.records' && r.severity === 'error').length, 3);
});

test('waivers silence one finding until they expire, then fail on their own', () => {
  const root = tmpProject({ 'package.json': JSON.stringify({ dependencies: { a: '1' } }) });
  const m = manifest();
  apply(root, m);
  assert.deepEqual(failed(root, m), ['deps.lockfile']);
  const waived = manifest({ waivers: [{ check: 'deps.lockfile', reason: 'spike branch, dependencies not settled', expires: future }] });
  assert.deepEqual(failed(root, waived), []);
  assert.equal(runChecks(root, waived).waived, 1);
  const expired = manifest({ waivers: [{ check: 'deps.lockfile', reason: 'spike branch, dependencies not settled', expires: '2020-01-01' }] });
  assert.deepEqual(failed(root, expired).sort(), ['deps.lockfile', 'waivers.expiry']);
});

test('dependency judgement: cooldown blocks, exceptions are explicit, other signals ask for review', () => {
  const m = manifest();
  const base = { found: true, name: 'x', version: '1.0.0', versionAge: 400, packageAge: 900, installScripts: false, deprecated: false, provenance: true, weeklyDownloads: 50000 };
  assert.equal(judge(base, m).verdict, 'ok');
  assert.equal(judge({ ...base, versionAge: 2 }, m).verdict, 'block');
  assert.equal(judge({ ...base, versionAge: null }, m).verdict, 'block');
  assert.equal(judge({ found: false, name: 'x' }, m).verdict, 'block');
  assert.equal(judge({ ...base, installScripts: true }, m).verdict, 'review');
  assert.equal(judge({ ...base, packageAge: 10, weeklyDownloads: 12 }, m).signals.length, 2);
  const ex = manifest();
  ex.dependencies.exceptions = [{ name: 'x', version: '1.0.0', reason: 'fixes GHSA-xxxx', expires: future }];
  assert.equal(judge({ ...base, versionAge: 2 }, ex).verdict, 'ok');
});

test('lockfile parsing and audit against a fake registry', async () => {
  const npm = lockedPackages('package-lock.json', JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '1.0.0' }, 'node_modules/@s/b': { version: '2.0.0' }, 'node_modules/c': { version: '1.0.0', link: true } } }));
  assert.deepEqual([...npm.keys()].sort(), ['npm:@s/b@2.0.0', 'npm:a@1.0.0']);
  const uv = lockedPackages('uv.lock', '[[package]]\nname = "httpx"\nversion = "0.27.0"\nsource = { registry = "https://pypi.org/simple" }\n\n[[package]]\nname = "me"\nversion = "0.1.0"\nsource = { editable = "." }\n');
  assert.deepEqual([...uv.keys()], ['pypi:httpx@0.27.0']);
  assert.equal(lockedPackages('requirements.txt', 'requests==2.32.0 \\\n  --hash=sha256:abc\n# c\nflask>=3\n').size, 1);

  const now = Date.parse('2026-06-10T00:00:00Z');
  const fetcher = async (url) => ({
    ok: true,
    status: 200,
    json: async () => (url.includes('downloads') ? { downloads: 5 } : { 'dist-tags': { latest: '2.0.0' }, time: { created: '2020-01-01T00:00:00Z', '1.0.0': '2020-01-01T00:00:00Z', '2.0.0': '2026-06-08T00:00:00Z' }, versions: { '1.0.0': {}, '2.0.0': {} } }),
  });
  const r = await audit([{ ecosystem: 'npm', name: 'a', version: '1.0.0' }, { ecosystem: 'npm', name: 'a', version: '2.0.0' }], manifest(), { fetcher, now });
  assert.deepEqual(r.blocked.map((b) => `${b.pkg.version}:${b.age}`), ['2.0.0:2']);
});

test('generated workflows obey the rules the kit enforces on others', () => {
  const root = tmpProject({ 'package.json': '{}' });
  for (const level of ['mvp', 'critical']) {
    for (const f of desiredFiles(root, manifest({ project: { level } })).filter((x) => x.path.includes('workflows/'))) {
      assert.match(f.content, /^permissions:\n  contents: read$/m, f.path);
      for (const m of f.content.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f.path}: ${m[1]}`);
      assert.ok(!f.content.includes('pull_request_target'));
      assert.ok(!/run:.*\$\{\{/.test(f.content), 'no expression interpolation inside run steps');
    }
  }
  for (const ref of Object.values(ACTIONS)) assert.match(ref, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d/);
});

test('advisory first: checks added after 0.1.0 are never required in the version that introduces them', () => {
  const introduced = { '0.2.0': ['work.evidence', 'work.red-first', 'work.blocked'] };
  for (const id of introduced[KIT_VERSION] ?? []) {
    const c = CHECKS.find((x) => x.id === id);
    assert.ok(c, `${id} missing`);
    assert.equal(c.error, undefined, `${id} must be advisory in ${KIT_VERSION}`);
  }
});

test('docs cannot drift from the code', () => {
  const levels = read(KIT_ROOT, 'docs/maturity-levels.md');
  assert.ok(levels.includes(policyMarkdown(CHECKS)), 'docs/maturity-levels.md is stale: paste the output of "gdk policy" between the markers');
  const constitution = read(KIT_ROOT, 'docs/constitution.md');
  for (const m of read(KIT_ROOT, 'kit/templates/agents-block.md').matchAll(/\((C\d+(?:, C\d+)*)\)/g)) {
    for (const id of m[1].split(', ')) assert.match(constitution, new RegExp(`^## ${id} `, 'm'), `rule ${id} is cited to agents but missing from the constitution`);
  }
  for (const c of CHECKS) assert.ok(constitution.includes(`\`${c.id}\``) || read(KIT_ROOT, 'docs/security.md').includes(`\`${c.id}\``), `check ${c.id} is not tied to a rule in the docs`);
  assert.ok(read(KIT_ROOT, 'CHANGELOG.md').includes(`## ${KIT_VERSION}`), 'CHANGELOG has no entry for this version');
});

test('the kit holds itself to its own rules', () => {
  const r = gdk(KIT_ROOT, 'check');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
