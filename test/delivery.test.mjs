import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runChecks } from '../src/checks.mjs';
import { EXIT, findTask, fingerprint, loadEvidence, nextSummary, parseCriteria, reviewTask, runTask, signature } from '../src/delivery.mjs';
import { defaultManifest } from '../src/manifest.mjs';
import { KIT_ROOT, KIT_VERSION, parseFrontMatter, read, write } from '../src/util.mjs';

const manifest = (level = 'mvp', extra = {}) => ({ ...defaultManifest({ name: 'demo', type: 'cli', level, ecosystems: ['other'], modules: ['governance'], kitVersion: KIT_VERSION, kitRef: null }), ...extra });

// A project with a "feature" file the criteria inspect, so tests can make criteria pass or fail by editing it.
function project(criteria, { implementer = 'agent-a', status = 'todo' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gdk-delivery-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  write(root, 'feature.txt', 'off\n');
  write(root, 'docs/tasks/0001-demo.md', `---\nid: 0001\ntitle: Demo\nstatus: ${status}\nimplementer: ${implementer}\nreviewer:\n---\n\n# Demo\n\n## Acceptance criteria\n\n${criteria.join('\n')}\n\n## Evidence\n\n## Review\n\n## Handoff\n`);
  return root;
}
const ON = 'node -e "process.exit(require(\'fs\').readFileSync(\'feature.txt\',\'utf8\').trim()===\'on\'?0:1)"';
const task = (root) => findTask(root, 1);
const NEW = ['work.evidence', 'work.red-first', 'work.blocked'];
const status = (root) => task(root).data.status;

test('criteria parsing: command is the last run: span, ids follow text and command', () => {
  const c = parseCriteria('- [ ] quotes `run: <cmd>` in prose `run: npm test`\n- [x] manual one\n- [ ] \nnot a criterion');
  assert.equal(c.length, 2);
  assert.equal(c[0].command, 'npm test');
  assert.equal(c[0].text, 'quotes `run: <cmd>` in prose');
  assert.equal(c[1].command, null);
  assert.equal(c[1].checked, true);
  assert.notEqual(parseCriteria('- [ ] a `run: x`')[0].id, parseCriteria('- [ ] a `run: y`')[0].id);
});

test('task run records evidence against a fingerprint and drives the checkbox', () => {
  const root = project([`- [ ] feature is on \`run: ${ON}\``]);
  const fp0 = fingerprint(root);
  assert.equal(runTask(root, manifest(), 1).code, EXIT.fail);
  assert.equal(status(root), 'doing', 'starting work moves todo to doing');
  assert.equal(task(root).criteria[0].checked, false);

  write(root, 'feature.txt', 'on\n');
  assert.notEqual(fingerprint(root), fp0, 'code change changes the fingerprint');
  const r = runTask(root, manifest(), 1);
  assert.equal(r.code, EXIT.pass, r.lines.join('\n'));
  assert.equal(task(root).criteria[0].checked, true);
  const ev = loadEvidence(root, '0001');
  const entry = Object.values(ev.criteria)[0];
  assert.equal(entry.everFailed, true);
  assert.equal(entry.runs.at(-1).fingerprint, fingerprint(root), 'writing evidence and ticking boxes does not change the fingerprint');

  // Ticking by hand without evidence is caught; ticking backed by evidence is not.
  assert.equal(runChecks(root, manifest()).results.filter((x) => x.id === 'work.evidence' && x.severity === 'warn').length, 0);
});

test('a failure is not re-run on unchanged code unless forced, and the reason is kept', () => {
  const root = project([`- [ ] feature is on \`run: ${ON}\``]);
  runTask(root, manifest(), 1);
  const refused = runTask(root, manifest(), 1);
  assert.equal(refused.code, EXIT.refused);
  assert.match(refused.lines.join('\n'), /unchanged|exact code/);
  assert.equal(loadEvidence(root, '0001').attempts.length, 1, 're-runs on the same code are not attempts');
  assert.equal(runTask(root, manifest(), 1, { force: 'flaky network suspected' }).code, EXIT.fail);
  assert.equal(Object.values(loadEvidence(root, '0001').criteria)[0].runs.at(-1).forced, 'flaky network suspected');
});

test('same error on new code is called out; exhausting the attempt budget blocks the task with a reason', () => {
  const root = project([`- [ ] feature is on \`run: ${ON}\``]);
  const m = manifest('mvp', { delivery: { maxAttempts: 3 } });
  runTask(root, m, 1);
  write(root, 'other.txt', '1');
  assert.match(runTask(root, m, 1).lines.join('\n'), /same error/);
  write(root, 'other.txt', '2');
  const r = runTask(root, m, 1);
  assert.equal(r.code, EXIT.blocked);
  assert.equal(status(root), 'blocked');
  assert.match(task(root).data.blocker, /budget exhausted \(3\/3\)/);
  assert.match(read(root, 'docs/tasks/0001-demo.md'), /## Handoff\n\n- \d{4}-\d{2}-\d{2} blocked after 3/);
  assert.equal(runTask(root, m, 1).code, EXIT.blocked, 'a blocked task stays blocked until a human changes it');
  assert.equal(runChecks(root, m).results.filter((x) => x.id === 'work.blocked' && x.severity === 'warn').length, 0, 'the blocker reason satisfies work.blocked');
});

test('fingerprint follows content only: a commit, a deletion and the loop records behave as expected', () => {
  const root = project(['- [ ] x `run: node -e "0"`']);
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'base', '--allow-empty'], { cwd: root });
  const before = fingerprint(root);
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'all'], { cwd: root });
  assert.equal(fingerprint(root), before, 'committing identical content keeps the fingerprint');
  write(root, '.gdk/evidence/0001.json', '{}');
  write(root, 'docs/tasks/0001-demo.md', 'changed');
  assert.equal(fingerprint(root), before, 'task records and evidence are not code');
  fs.rmSync(path.join(root, 'feature.txt'));
  assert.notEqual(fingerprint(root), before, 'deleting a file changes it');
});

test('signatures ignore times, durations, addresses and temp paths', () => {
  assert.equal(signature('fail at 2026-01-01T10:00:00Z in 12ms /tmp/abc/x 0xdeadbeef'), signature('fail at 2027-05-05T11:11:11Z in 99ms /tmp/zzz/x 0x1234'));
  assert.notEqual(signature('expected 1 got 2'), signature('expected 1 got 3'));
});

test('criterion commands go through the guard: refused or asking commands are not run', () => {
  const root = project(['- [ ] prints env `run: printenv`', '- [ ] installs `run: npm install left-pad`']);
  let calls = 0;
  const r = runTask(root, manifest(), 1, { runner: () => (calls++, { exit: 0, output: '' }) });
  assert.equal(calls, 0);
  assert.equal(r.code, EXIT.fail);
  assert.match(r.lines.join('\n'), /not run: criteria run unattended/);
});

test('evidence output is redacted', () => {
  const root = project(['- [ ] leaks `run: node -e "x"`']);
  runTask(root, manifest(), 1, { runner: () => ({ exit: 1, output: `token ghp_${'a'.repeat(36)}\n` }) });
  assert.ok(!read(root, '.gdk/evidence/0001.json').includes('ghp_'));
});

test('review: independent, on current evidence, with manual criteria attested, bound to the code', () => {
  const root = project([`- [ ] feature is on \`run: ${ON}\``, '- [ ] reads well (manual)']);
  runTask(root, manifest(), 1); // red first
  write(root, 'feature.txt', 'on\n');
  runTask(root, manifest(), 1);

  assert.equal(reviewTask(root, 1, { by: 'agent-a' }).code, EXIT.refused, 'implementer cannot review');
  assert.equal(reviewTask(root, 1, {}).code, EXIT.usage);
  const manual = reviewTask(root, 1, { by: 'human:ana' });
  assert.equal(manual.code, EXIT.refused);
  assert.match(manual.lines.join('\n'), /manual criterion not attested/);

  write(root, 'docs/tasks/0001-demo.md', read(root, 'docs/tasks/0001-demo.md').replace('- [ ] reads well', '- [x] reads well'));
  write(root, 'feature.txt', 'on\n\n');
  assert.match(reviewTask(root, 1, { by: 'human:ana' }).lines.join('\n'), /evidence is for other code/);

  runTask(root, manifest(), 1);
  const ok = reviewTask(root, 1, { by: 'human:ana' });
  assert.equal(ok.code, EXIT.pass, ok.lines.join('\n'));
  const { data } = parseFrontMatter(read(root, 'docs/tasks/0001-demo.md'));
  assert.deepEqual([data.status, data.reviewer, data.reviewed], ['done', 'human:ana', fingerprint(root)]);
  assert.equal(runChecks(root, manifest('production')).results.filter((x) => NEW.includes(x.id) && x.severity !== 'pass').length, 0);

  // Changes requested go back to doing with the note kept.
  write(root, 'docs/tasks/0001-demo.md', read(root, 'docs/tasks/0001-demo.md').replace('status: done', 'status: review'));
  assert.equal(reviewTask(root, 1, { by: 'codex', changes: 'error message unclear' }).code, EXIT.fail);
  assert.equal(status(root), 'doing');
  assert.match(read(root, 'docs/tasks/0001-demo.md'), /codex: changes requested - error message unclear/);
});

test('checks: hand-ticked criteria, stale approval and never-red criteria are flagged (advisory)', () => {
  const root = project([`- [x] feature is on \`run: ${ON}\``], { status: 'review' });
  const warns = (level) => runChecks(root, manifest(level)).results.filter((x) => x.severity === 'warn' && NEW.includes(x.id)).map((x) => x.id);
  assert.deepEqual(warns('mvp'), ['work.evidence'], 'ticked by hand, no run');

  write(root, 'feature.txt', 'on\n');
  write(root, 'docs/tasks/0001-demo.md', read(root, 'docs/tasks/0001-demo.md').replace('status: review', 'status: doing'));
  runTask(root, manifest(), 1);
  write(root, 'docs/tasks/0001-demo.md', read(root, 'docs/tasks/0001-demo.md').replace('status: doing', 'status: done\nreviewed: 0000000000000000').replace('reviewer:', 'reviewer: human:ana'));
  assert.deepEqual(warns('production').sort(), ['work.evidence', 'work.red-first']);
  assert.ok(!runChecks(root, manifest('production')).results.some((x) => NEW.includes(x.id) && x.severity === 'error'), 'new checks never fail a build in this version');
});

test('next: short resume summary', () => {
  const root = project([`- [ ] feature is on \`run: ${ON}\``]);
  assert.match(nextSummary(root, [{ num: '0001', name: 'x', data: { status: 'todo', title: 'Demo' }, body: read(root, 'docs/tasks/0001-demo.md') }]).join('\n'), /^next {2}0001 Demo {2}\[0\/1 criteria\]/);
  write(root, 'gdk.json', JSON.stringify(manifest()));
  const r = spawnSync(process.execPath, [path.join(KIT_ROOT, 'bin/gdk.mjs'), 'next'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim().split('\n').length <= 12);
  assert.match(r.stdout, /0001 Demo/);
});
