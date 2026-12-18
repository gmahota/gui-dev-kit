// The evidence loop. A task's criteria can carry a command (`run: <cmd>`); the kit runs it,
// records the result against a fingerprint of the code, and decides what the checkbox says.
// The agent never declares a criterion met: it changes code, and the kit observes.
//
// State lives in two places only: the task file (human-readable: boxes, status, blocker,
// reviewer) and .gdk/evidence/<id>.json (machine-written runs). Nothing else is stored.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateCommand, scanText } from '../kit/runtime/guard.mjs';
import { git, listFiles, norm, parseFrontMatter, read, today, write } from './util.mjs';

export const EVIDENCE_DIR = '.gdk/evidence';
export const TASK_DIR = 'docs/tasks';
export const DEFAULT_ATTEMPTS = 5;
const KEEP_RUNS = 10;

// Exit codes, so any agent or script can drive the loop without parsing text.
export const EXIT = { pass: 0, fail: 1, usage: 2, refused: 3, blocked: 4 };

const CRITERION = /^(\s*[-*] )\[( |x|X)\]([ \t]+)(\S.*)$/;
const RUN = /`run:\s*([^`]+)`/;

/** Parses criteria from a task body. Each has a stable id derived from its text and command. */
export function parseCriteria(body) {
  const out = [];
  norm(body)
    .split('\n')
    .forEach((line, index) => {
      const m = CRITERION.exec(line);
      if (!m) return;
      // The command is the last `run:` span, so a criterion may quote the syntax in its own text.
      const last = [...m[4].matchAll(new RegExp(RUN.source, 'g'))].at(-1);
      const command = last ? last[1].trim() : null;
      const text = (last ? m[4].slice(0, last.index) + m[4].slice(last.index + last[0].length) : m[4]).trim();
      out.push({ index, checked: m[2] !== ' ', text, command, id: createHash('sha256').update(`${text}\n${command ?? ''}`).digest('hex').slice(0, 10) });
    });
  return out;
}

/**
 * Fingerprint of the code: a hash of every project file's content, ignoring the records this loop
 * itself writes. Content only - committing, branching or rebasing identical files keeps it, so
 * evidence survives a commit. In git, unmodified files reuse the index's blob ids (no re-reading).
 */
export function fingerprint(root) {
  const excluded = (f) => f.startsWith(`${TASK_DIR}/`) || f.startsWith(`${EVIDENCE_DIR}/`) || f.startsWith('.gdk-kit/');
  const blob = (f) => {
    const content = read(root, f);
    return content === null ? null : createHash('sha256').update(norm(content)).digest('hex');
  };
  const files = new Map();
  const top = git(root, ['rev-parse', '--show-toplevel'])?.trim();
  if (top && path.resolve(top) === path.resolve(root)) {
    const z = (args) => (git(root, args) ?? '').split('\0').filter(Boolean);
    for (const entry of z(['ls-files', '-z', '--stage'])) {
      const tab = entry.indexOf('\t');
      files.set(entry.slice(tab + 1), entry.slice(0, tab).split(' ')[1]);
    }
    // Modified and untracked files get the id git would give them once committed, so a commit
    // of identical content does not change the fingerprint. Deleted files drop out.
    const changed = [...new Set([...z(['diff', '-z', '--name-only']), ...z(['ls-files', '-z', '--others', '--exclude-standard'])])];
    const present = changed.filter((f) => fs.existsSync(path.join(root, f)));
    for (const f of changed) files.delete(f);
    if (present.length) {
      const ids = execFileSync('git', ['hash-object', '--stdin-paths'], { cwd: root, input: present.join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim().split('\n');
      present.forEach((f, i) => files.set(f, ids[i]));
    }
  } else {
    for (const f of listFiles(root)) files.set(f, blob(f));
  }
  const h = createHash('sha256');
  for (const f of [...files.keys()].filter((x) => !excluded(x)).sort()) if (files.get(f) !== null) h.update(`${f}\0${files.get(f)}\0`);
  return h.digest('hex').slice(0, 16);
}

/** Error signature: the output with the parts that change between identical failures removed. */
export function signature(output) {
  const stable = norm(output)
    .replace(/\b\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\b/g, '<time>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<addr>')
    .replace(/(?:[A-Za-z]:)?[\\/][^\s'"]*(?:te?mp|tmp)[\\/][^\s'"]*/gi, '<tmp>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec|seconds)\b/g, '<dur>')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return createHash('sha256').update(stable).digest('hex').slice(0, 12);
}

const redact = (text) =>
  norm(text)
    .split('\n')
    .map((l) => (scanText(l).length ? '[redacted: looked like a secret]' : l))
    .join('\n');

export function findTask(root, id) {
  const num = String(id).padStart(4, '0');
  const file = listFiles(root).find((f) => f.startsWith(`${TASK_DIR}/${num}-`) && f.endsWith('.md'));
  if (!file) return null;
  const text = read(root, file);
  const { data, body } = parseFrontMatter(text);
  return { num, file, text: norm(text), data, body, criteria: parseCriteria(text) };
}

export const loadEvidence = (root, num) => {
  try {
    return JSON.parse(read(root, `${EVIDENCE_DIR}/${num}.json`) ?? 'null') ?? { task: num, attempts: [], criteria: {} };
  } catch {
    return { task: num, attempts: [], criteria: {} };
  }
};
const saveEvidence = (root, num, ev) => write(root, `${EVIDENCE_DIR}/${num}.json`, `${JSON.stringify(ev, null, 2)}\n`);

/** Rewrites front-matter fields and checkbox states in a task file's text. */
export function editTask(text, { fields = {}, boxes = {} } = {}) {
  let lines = norm(text).split('\n');
  for (const [index, checked] of Object.entries(boxes)) lines[index] = lines[index].replace(/\[( |x|X)\]/, checked ? '[x]' : '[ ]');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end > 0) {
    for (const [k, v] of Object.entries(fields)) {
      const i = lines.slice(0, end).findIndex((l) => l.startsWith(`${k}:`));
      const line = `${k}: ${v}`.trimEnd();
      if (i > 0) lines[i] = line;
      else lines.splice(end, 0, line);
    }
  }
  return lines.join('\n');
}

/** Appends an entry at the end of a `## heading` section (after any template comment). */
const appendSection = (text, heading, entry) => {
  const start = text.search(new RegExp(`^## ${heading}\\n`, 'm'));
  if (start === -1) return `${text.trimEnd()}\n\n## ${heading}\n\n${entry}\n`;
  const after = start + heading.length + 4;
  const next = text.slice(after).search(/^## /m);
  const end = next === -1 ? text.length : after + next;
  return `${text.slice(0, end).trimEnd()}\n${text.slice(0, end).trimEnd().endsWith(`## ${heading}`) ? '\n' : ''}${entry}\n${next === -1 ? '' : `\n${text.slice(end)}`}`;
};

const lastRun = (ev, id) => ev.criteria[id]?.runs?.at(-1) ?? null;

/**
 * Runs a task's executable criteria. Returns {code, lines} for the CLI.
 * force: a reason string to re-run a failure on unchanged code.
 */
export function runTask(root, manifest, id, { force = null, runner = defaultRunner } = {}) {
  const task = findTask(root, id);
  if (!task) return { code: EXIT.usage, lines: [`task ${id} not found in ${TASK_DIR}/`] };
  if (['done', 'dropped'].includes(task.data.status)) return { code: EXIT.usage, lines: [`${task.file} is ${task.data.status}; reopen it (status: doing) before running it again`] };
  if (task.data.status === 'blocked') return { code: EXIT.blocked, lines: [`${task.file} is blocked: ${task.data.blocker ?? 'no reason recorded'}`, 'A human decides how to unblock it (set status: doing and record the decision in Handoff).'] };
  const executable = task.criteria.filter((c) => c.command);
  if (!executable.length) return { code: EXIT.usage, lines: [`${task.file} has no executable criteria - add \`run: <command>\` to the criteria that a command can check`] };

  const fp = fingerprint(root);
  const ev = loadEvidence(root, task.num);
  const notes = [];
  if (ev.blocked) {
    // The task was blocked and a human has since changed its status: that is the unblock decision.
    // The budget starts again; the earlier attempts stay on record.
    ev.history = [...(ev.history ?? []), { unblockedAt: new Date().toISOString(), attempts: ev.attempts.length, blocker: ev.blocked.reason }];
    ev.attempts = [];
    ev.blocked = null;
    notes.push(`attempt budget reset after a human unblocked the task (unblock ${ev.history.length})`);
  }
  const budget = manifest.delivery?.maxAttempts ?? DEFAULT_ATTEMPTS;
  const lines = [];
  const boxes = {};
  let failed = 0;
  let ran = 0;
  let repeated = 0;

  for (const c of executable) {
    const prev = lastRun(ev, c.id);
    if (prev && prev.exit !== 0 && prev.fingerprint === fp && !force) {
      lines.push(`  skip  ${c.text.slice(0, 70)}  (failed on this exact code; change something, or --force "<reason>")`);
      failed++;
      continue;
    }
    if (prev && prev.exit === 0 && prev.fingerprint === fp) {
      lines.push(`  pass  ${c.text.slice(0, 70)}  (already verified on this code)`);
      boxes[c.index] = true;
      continue;
    }
    const verdict = evaluateCommand(c.command, root);
    if (verdict.decision !== 'allow') {
      lines.push(`  ${verdict.decision === 'deny' ? 'deny' : 'ask '}  ${c.text.slice(0, 70)}`, `        not run: criteria run unattended, and the guard says: ${verdict.reason}`);
      boxes[c.index] = false;
      failed++;
      continue;
    }
    const r = runner(c.command, root);
    ran++;
    const sig = r.exit === 0 ? null : signature(r.output);
    const entry = ev.criteria[c.id] ?? { text: c.text, command: c.command, everFailed: false, runs: [] };
    // Output-less failures all look alike, so they never count as "the same error".
    if (sig && r.output.trim() && entry.runs.some((x) => x.signature === sig && x.fingerprint !== fp)) repeated++;
    entry.everFailed ||= r.exit !== 0;
    entry.runs = [...entry.runs, { at: new Date().toISOString(), fingerprint: fp, exit: r.exit, signature: sig, tail: redact(r.output).split('\n').slice(-15).join('\n'), ...(force ? { forced: force } : {}) }].slice(-KEEP_RUNS);
    ev.criteria[c.id] = entry;
    boxes[c.index] = r.exit === 0;
    if (r.exit !== 0) failed++;
    lines.push(`  ${r.exit === 0 ? 'pass' : 'FAIL'}  ${c.text.slice(0, 70)}${sig ? `  (signature ${sig})` : ''}`);
  }

  // Forget evidence of criteria that no longer exist (their text or command changed).
  const live = new Set(task.criteria.map((c) => c.id));
  for (const k of Object.keys(ev.criteria)) if (!live.has(k)) delete ev.criteria[k];

  // An attempt is a run on new code that still fails. Re-runs on the same code do not count.
  const newAttempt = ran > 0 && failed > 0 && !ev.attempts.some((a) => a.fingerprint === fp);
  if (newAttempt) ev.attempts.push({ at: new Date().toISOString(), fingerprint: fp, failed });

  const fields = task.data.status === 'todo' ? { status: 'doing' } : {};
  if (newAttempt && ev.attempts.length >= budget) {
    fields.status = 'blocked';
    fields.blocker = `attempt budget exhausted (${ev.attempts.length}/${budget}) - needs a human decision`;
    ev.blocked = { at: new Date().toISOString(), reason: fields.blocker };
  }
  saveEvidence(root, task.num, ev);
  let text = editTask(task.text, { fields, boxes });
  if (fields.status === 'blocked') text = appendSection(text, 'Handoff', `- ${today()} blocked after ${ev.attempts.length} failed attempts. Last failures are in ${EVIDENCE_DIR}/${task.num}.json.`);
  write(root, task.file, text);

  const manual = task.criteria.filter((c) => !c.command);
  lines.unshift(`${task.file}  (code ${fp})`, ...notes.map((n) => `  note  ${n}`));
  if (repeated) lines.push(`\n${repeated} criterion/criteria failed with the same error as on earlier code: the last change did not address the cause. Find the root cause before another attempt.`);
  if (fields.status === 'blocked') {
    lines.push(`\nBLOCKED: ${fields.blocker}. Stop working on this task; report what was tried.`);
    return { code: EXIT.blocked, lines };
  }
  if (failed) {
    lines.push(`\n${failed} failing. Attempt ${ev.attempts.length} of ${budget}.`);
    return { code: lines.some((l) => l.startsWith('  skip')) && !ran ? EXIT.refused : EXIT.fail, lines };
  }
  lines.push(`\nall executable criteria pass on this code.${manual.length ? ` ${manual.length} manual criterion/criteria remain for the reviewer to attest.` : ''} Next: set status: review and hand over to a different reviewer.`);
  return { code: EXIT.pass, lines };
}

function defaultRunner(command, root) {
  const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 });
  return { exit: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}` };
}

/** Reviewer's verdict. Approval only on the exact code the evidence was recorded on. */
export function reviewTask(root, id, { by, changes = null } = {}) {
  const task = findTask(root, id);
  if (!task) return { code: EXIT.usage, lines: [`task ${id} not found`] };
  if (!by) return { code: EXIT.usage, lines: ['--by <actor> is required (for example human:ana, codex, claude-code:fresh-session)'] };
  const impl = (task.data.implementer ?? '').trim();
  if (!impl) return { code: EXIT.refused, lines: [`${task.file} has no implementer recorded - the implementer sets it before review`] };
  if (impl.toLowerCase() === by.trim().toLowerCase()) return { code: EXIT.refused, lines: [`${by} implemented this task and cannot review it. Hand it to a different person, agent or fresh session.`] };

  if (task.data.status !== 'review') return { code: EXIT.refused, lines: [`${task.file} is "${task.data.status}", not "review" - the implementer hands it over by setting status: review`] };
  if (changes) {
    const text = appendSection(editTask(task.text, { fields: { status: 'doing' } }), 'Review', `- ${today()} ${by}: changes requested - ${changes}`);
    write(root, task.file, text);
    return { code: EXIT.fail, lines: [`${task.file}: changes requested, status back to doing`] };
  }

  const fp = fingerprint(root);
  const ev = loadEvidence(root, task.num);
  const problems = [];
  for (const c of task.criteria) {
    if (!c.command) {
      if (!c.checked) problems.push(`manual criterion not attested (tick it after verifying it yourself): ${c.text}`);
      continue;
    }
    const run = lastRun(ev, c.id);
    if (!run) problems.push(`never run: ${c.text}`);
    else if (run.exit !== 0) problems.push(`failing: ${c.text}`);
    else if (run.fingerprint !== fp) problems.push(`evidence is for other code (${run.fingerprint}, now ${fp}) - run "gdk task run ${task.num}" first: ${c.text}`);
  }
  if (!task.criteria.length) problems.push('the task has no acceptance criteria');
  if (problems.length) return { code: EXIT.refused, lines: [`${task.file}: cannot approve`, ...problems.map((p) => `  - ${p}`)] };

  const text = appendSection(editTask(task.text, { fields: { status: 'done', reviewer: by, reviewed: fp } }), 'Review', `- ${today()} ${by}: approved on code ${fp}`);
  write(root, task.file, text);
  return { code: EXIT.pass, lines: [`${task.file}: approved by ${by} on code ${fp}, status done`] };
}

/** A short summary to start a session from: what is in flight, what is next, what is stuck. */
export function nextSummary(root, tasks) {
  const by = (s) => tasks.filter((t) => t.data.status === s);
  const lines = [];
  const show = (t) => {
    const c = parseCriteria(t.body);
    const done = c.filter((x) => x.checked).length;
    return `${t.num} ${t.data.title ?? t.name}  [${done}/${c.length} criteria]`;
  };
  for (const t of by('doing')) {
    lines.push(`in progress  ${show(t)}`);
    const handoff = /## Handoff\n+([\s\S]*?)(?:\n## |$)/.exec(t.body)?.[1].trim();
    if (handoff && !handoff.startsWith('<!--')) lines.push(`  handoff: ${handoff.split('\n')[0].slice(0, 120)}`);
  }
  for (const t of by('review')) lines.push(`awaiting review  ${show(t)}  (implementer ${t.data.implementer ?? '?'})`);
  for (const t of by('blocked')) lines.push(`blocked  ${show(t)}: ${t.data.blocker ?? 'no reason recorded'}`);
  const todo = by('todo');
  if (!by('doing').length && todo.length) lines.push(`next  ${show(todo[0])}`);
  if (!lines.length) lines.push(tasks.length ? 'nothing in progress, nothing to do' : 'no tasks yet - create one with: gdk new task "<title>"');
  if (todo.length > 1 || (todo.length && by('doing').length)) lines.push(`(${todo.length} more to do: gdk tasks)`);
  return lines.slice(0, 12);
}
