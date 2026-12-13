// Applies the kit to a project and records what it wrote, so later runs can tell
// "the kit changed" apart from "the project changed" without a 3-way merge.
//
// File modes:
//   managed - kit-owned. Updated only while the project copy is untouched.
//   seeded  - created once, then project-owned. Never rewritten.
//   block   - a marked region inside a project-owned file. Only the region is kit-owned.
import fs from 'node:fs';
import path from 'node:path';
import { read, write, sha, norm, KIT_VERSION } from './util.mjs';
import { desiredFiles } from './render.mjs';

export const LOCK = '.gdk/lock.json';
export const BLOCK_BEGIN = '<!-- gdk:begin (kit-managed block: edit gdk.json and run "gdk sync", do not edit by hand) -->';
export const BLOCK_END = '<!-- gdk:end -->';
const BLOCK_RE = /<!-- gdk:begin[^>]*-->\n?([\s\S]*?)\n?<!-- gdk:end -->/;

export function loadLock(root) {
  const text = read(root, LOCK);
  if (!text) return { kitVersion: null, files: {} };
  try {
    return JSON.parse(text);
  } catch {
    return { kitVersion: null, files: {} };
  }
}

export const extractBlock = (text) => {
  const m = BLOCK_RE.exec(norm(text));
  return m ? m[1] : null;
};

const wrapBlock = (inner) => `${BLOCK_BEGIN}\n${inner}\n${BLOCK_END}`;

/**
 * Decide what to do for every file the kit wants, without touching disk.
 * Actions: ok | create | update | conflict | keep (seeded, already there) | orphan
 */
export function plan(root, manifest) {
  const lock = loadLock(root);
  const wanted = desiredFiles(root, manifest);
  const steps = [];

  for (const f of wanted) {
    const current = read(root, f.path);
    const locked = lock.files[f.path]?.sha256;

    if (f.mode === 'seeded') {
      steps.push({ ...f, action: current === null ? 'create' : 'keep' });
      continue;
    }

    if (f.mode === 'block') {
      const inner = norm(f.content).trim();
      const want = sha(inner);
      if (current === null) {
        steps.push({ ...f, action: 'create', sha256: want, output: `${f.seed ?? ''}${wrapBlock(inner)}\n` });
        continue;
      }
      const have = extractBlock(current);
      const cur = norm(current);
      if (have === null) {
        steps.push({ ...f, action: 'update', sha256: want, output: `${cur.trimEnd()}\n\n${wrapBlock(inner)}\n`, note: 'block appended' });
      } else if (sha(have.trim()) === want) {
        steps.push({ ...f, action: 'ok', sha256: want });
      } else if (!locked || sha(have.trim()) === locked) {
        steps.push({ ...f, action: 'update', sha256: want, output: cur.replace(BLOCK_RE, () => wrapBlock(inner)) });
      } else {
        steps.push({ ...f, action: 'conflict', sha256: want, output: cur.replace(BLOCK_RE, () => wrapBlock(inner)), note: 'managed block was edited by hand' });
      }
      continue;
    }

    const want = sha(f.content);
    if (current === null) steps.push({ ...f, action: 'create', sha256: want, output: f.content });
    else if (sha(current) === want) steps.push({ ...f, action: 'ok', sha256: want });
    else if (locked && sha(current) === locked) steps.push({ ...f, action: 'update', sha256: want, output: f.content });
    else steps.push({ ...f, action: 'conflict', sha256: want, output: f.content, note: locked ? 'edited locally since last sync' : 'file exists and was not created by the kit' });
  }

  const wantedPaths = new Set(wanted.map((f) => f.path));
  for (const [p, info] of Object.entries(lock.files)) {
    if (wantedPaths.has(p) || info.mode !== 'managed') continue;
    const current = read(root, p);
    if (current !== null) steps.push({ path: p, mode: 'managed', action: 'orphan', pristine: sha(current) === info.sha256 });
  }
  return { steps, lock };
}

/** Execute a plan. `force` resolves conflicts in the kit's favour; `prune` deletes pristine orphans. */
export function apply(root, manifest, { force = false, prune = false, dryRun = false } = {}) {
  const { steps, lock } = plan(root, manifest);
  const files = {};
  for (const s of steps) {
    const overwrite = s.action === 'create' || s.action === 'update' || (s.action === 'conflict' && force);
    if (overwrite && !dryRun) write(root, s.path, s.mode === 'seeded' ? s.content : s.output);
    if (s.action === 'conflict' && force) s.action = 'forced';

    if (s.action === 'orphan') {
      if (prune && s.pristine && !dryRun) {
        fs.rmSync(path.join(root, s.path));
        s.action = 'pruned';
      } else files[s.path] = lock.files[s.path];
      continue;
    }
    if (s.mode === 'seeded') files[s.path] = { mode: 'seeded' };
    else if (s.action === 'conflict') files[s.path] = lock.files[s.path] ?? { mode: s.mode, sha256: null };
    else files[s.path] = { mode: s.mode, sha256: s.sha256 };
  }
  if (!dryRun) {
    const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
    write(root, LOCK, `${JSON.stringify({ kitVersion: KIT_VERSION, files: sorted }, null, 2)}\n`);
  }
  return steps;
}
