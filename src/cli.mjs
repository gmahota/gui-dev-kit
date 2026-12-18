import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHECKS, KINDS, makeContext, records, runChecks } from './checks.mjs';
import { audit, changedPackages, fetchFacts, judge } from './deps.mjs';
import { COMMAND_SLOTS, MANIFEST, MODULES, TYPES, defaultManifest, detectEcosystems, detectNodePackageManager, loadManifest, validateManifest } from './manifest.mjs';
import { policyMarkdown } from './policy.mjs';
import { apply } from './sync.mjs';
import { nextSummary, reviewTask, runTask } from './delivery.mjs';
import { KIT_ROOT, KIT_VERSION, LEVELS, color, exists, fill, git, read, slugify, today, write } from './util.mjs';

const HELP = `gui-dev-kit ${KIT_VERSION} - engineering rules that adapt to a project's maturity, and verify themselves

  gdk init [dir] [--name N] [--type T] [--level L] [--ecosystems a,b] [--modules a,b]
                              start governing a new or existing project
  gdk check [--json]          verify the project against its level (offline, deterministic)
  gdk verify [--install] [--only lint,test]
                              run the declared quality commands in order
  gdk status                  show what "gdk sync" would change
  gdk sync [--force] [--prune]  apply the kit: create or update kit-managed files
  gdk upgrade                 adopt the running kit version in this project
  gdk level <level>           change maturity level and see what it now requires
  gdk new <task|spec|prd|adr|learning> "<title>"
  gdk tasks                   list tasks by status
  gdk next                    where things stand: in progress, awaiting review, blocked, next
  gdk task run <id> [--force "<reason>"]
                              run the task's \`run:\` criteria, record evidence, tick the boxes
  gdk task review <id> --by <actor> [--changes "<note>"]
                              approve (only on verified code) or send back
  gdk deps assess <name[@version]> [--ecosystem npm|pypi]
  gdk deps audit [--since <git-ref>]   age-check locked versions (new since ref, or all)
  gdk policy                  print the level/check matrix

  types:  ${TYPES.join(', ')}
  levels: ${LEVELS.join(' < ')}
`;

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      opt[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true);
    } else pos.push(a);
  }
  return { pos, opt };
}

const out = (s = '') => console.log(s);
const fail = (msg) => {
  console.error(color.red(`gdk: ${msg}`));
  return 2;
};

function project(root) {
  const { manifest, errors } = loadManifest(root);
  if (errors.length) {
    console.error(color.red(`gdk: ${MANIFEST} problems:`));
    for (const e of errors) console.error(`  - ${e}`);
    return null;
  }
  return manifest;
}

const saveManifest = (root, m) => write(root, MANIFEST, `${JSON.stringify(m, null, 2)}\n`);

function kitCommit() {
  const top = git(KIT_ROOT, ['rev-parse', '--show-toplevel']);
  if (!top || path.resolve(top.trim()) !== path.resolve(KIT_ROOT)) return null;
  return git(KIT_ROOT, ['rev-parse', 'HEAD'])?.trim() || null;
}

function guessCommands(root, ecosystems) {
  const commands = {};
  if (ecosystems.includes('node') && exists(root, 'package.json')) {
    const pm = detectNodePackageManager(root);
    let scripts = {};
    let pkg = {};
    try {
      pkg = JSON.parse(read(root, 'package.json'));
    } catch {
      /* reported below as "no commands detected" */
    }
    scripts = pkg.scripts ?? {};
    if (Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length)
      commands.install = { npm: 'npm ci', pnpm: 'pnpm install --frozen-lockfile', yarn: 'yarn install --immutable', bun: 'bun install --frozen-lockfile' }[pm];
    for (const slot of COMMAND_SLOTS) if (scripts[slot]) commands[slot] = `${pm} run ${slot}`;
  } else if (ecosystems.includes('python') && exists(root, 'uv.lock')) commands.install = 'uv sync --locked';
  return commands;
}

function printSteps(steps, { verbose = false } = {}) {
  const mark = { create: color.green('create  '), update: color.green('update  '), forced: color.yellow('forced  '), conflict: color.red('conflict'), orphan: color.yellow('orphan  '), pruned: color.yellow('pruned  '), ok: color.dim('ok      '), keep: color.dim('keep    ') };
  for (const s of steps) {
    if (!verbose && (s.action === 'ok' || s.action === 'keep')) continue;
    out(`  ${mark[s.action]} ${s.path}${s.note ? color.dim(`  (${s.note})`) : ''}${s.action === 'orphan' ? color.dim('  (no longer provided by the kit; remove with --prune if unedited)') : ''}`);
  }
}

function enableGitHooks(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top || path.resolve(top.trim()) !== path.resolve(root)) return 'not a git repository yet - after "git init", run: git config core.hooksPath .gdk/hooks';
  const current = git(root, ['config', '--local', 'core.hooksPath'])?.trim();
  if (current && current !== '.gdk/hooks') return `git hooks path is already "${current}" - call "node .gdk/guard.mjs staged" from your existing pre-commit hook`;
  git(root, ['config', '--local', 'core.hooksPath', '.gdk/hooks']);
  try {
    fs.chmodSync(path.join(root, '.gdk/hooks/pre-commit'), 0o755);
  } catch {
    /* no-op on filesystems without modes */
  }
  return 'pre-commit secret scan enabled (git config core.hooksPath .gdk/hooks)';
}

function cmdInit(pos, opt) {
  const root = path.resolve(pos[0] ?? '.');
  if (exists(root, MANIFEST)) return fail(`${MANIFEST} already exists here - use "gdk sync" or "gdk level"`);
  fs.mkdirSync(root, { recursive: true });
  const level = opt.level ?? 'experimental';
  const detected = detectEcosystems(root);
  const ecosystems = opt.ecosystems ? String(opt.ecosystems).split(',') : detected.length ? detected : ['other'];
  const modules = opt.modules ? String(opt.modules).split(',') : level === 'experimental' ? ['agents', 'supply-chain'] : [...MODULES];
  const m = defaultManifest({ name: opt.name ?? path.basename(root), type: opt.type ?? 'web', level, ecosystems, modules, kitVersion: KIT_VERSION, kitRef: kitCommit() });
  m.commands = guessCommands(root, ecosystems);
  const errors = validateManifest(m);
  if (errors.length) return fail(errors.join('; '));
  saveManifest(root, m);
  out(color.bold(`${m.project.name}: type ${m.project.type}, level ${level}, ecosystems ${ecosystems.join(', ')}, modules ${modules.join(', ')}`));
  if (!opt.type) out(color.dim('  type defaulted to "web" - change it in gdk.json if that is wrong'));
  printSteps(apply(root, m));
  out(`  ${enableGitHooks(root)}`);
  const declared = Object.keys(m.commands);
  out(declared.length ? `  commands detected: ${declared.join(', ')}` : '  no quality commands detected - declare them under "commands" in gdk.json when the project has code');
  out(`\nNext: review ${MANIFEST}, then run "gdk check".`);
  return 0;
}

function cmdSync(root, opt, dryRun) {
  const m = project(root);
  if (!m) return 2;
  if (m.kit.version !== KIT_VERSION) return fail(`project is pinned to kit ${m.kit.version}, this is ${KIT_VERSION}. Run "gdk upgrade" to adopt this version, or use the pinned one.`);
  const steps = apply(root, m, { force: Boolean(opt.force), prune: Boolean(opt.prune), dryRun });
  printSteps(steps, { verbose: Boolean(opt.verbose) });
  const pending = steps.filter((s) => !['ok', 'keep'].includes(s.action));
  if (!pending.length) out(color.green('  in sync'));
  else if (dryRun) out(`\n${pending.length} change(s) pending - run "gdk sync"${steps.some((s) => s.action === 'conflict') ? ' (conflicts need --force, or move your edit out of the managed file)' : ''}`);
  return steps.some((s) => s.action === 'conflict') ? 1 : 0;
}

function cmdCheck(root, opt) {
  const m = project(root);
  if (!m) return 2;
  const r = runChecks(root, m);
  if (opt.json) {
    out(JSON.stringify({ project: m.project, kit: KIT_VERSION, ...r }, null, 2));
    return r.errors ? 1 : 0;
  }
  out(color.bold(`${m.project.name} - level ${m.project.level}, type ${m.project.type}`));
  const tag = { pass: color.green('pass  '), error: color.red('FAIL  '), warn: color.yellow('warn  '), waived: color.dim('waived') };
  for (const x of r.results) {
    if (x.severity === 'pass' && !opt.verbose) continue;
    out(`  ${tag[x.severity]} ${color.dim(x.id)}  ${x.message}${x.waiver ? color.dim(`  [until ${x.waiver.expires}: ${x.waiver.reason}]`) : ''}`);
  }
  const passed = r.results.filter((x) => x.severity === 'pass').length;
  out(`\n${passed} passed, ${r.errors} failed, ${r.warnings} advisory, ${r.waived} waived`);
  if (r.errors) out(color.dim('A finding that is wrong for this project can be waived in gdk.json: {"check": "<id>", "reason": "...", "expires": "YYYY-MM-DD"}'));
  return r.errors ? 1 : 0;
}

function cmdVerify(root, opt) {
  const m = project(root);
  if (!m) return 2;
  const only = opt.only ? String(opt.only).split(',') : null;
  const slots = [...(opt.install ? ['install'] : []), ...COMMAND_SLOTS].filter((s) => typeof m.commands?.[s] === 'string' && (!only || only.includes(s) || s === 'install'));
  if (!slots.length) {
    out('no quality commands declared in gdk.json - nothing was verified');
    return 0;
  }
  const done = [];
  for (const slot of slots) {
    out(color.bold(`\n> ${slot}: ${m.commands[slot]}`));
    const r = spawnSync(m.commands[slot], { cwd: root, shell: true, stdio: 'inherit' });
    if (r.status !== 0) {
      out(color.red(`\n${slot} failed (exit ${r.status ?? r.signal}). Passed before it: ${done.join(', ') || 'none'}. Not run: ${slots.slice(slots.indexOf(slot) + 1).join(', ') || 'none'}.`));
      return 1;
    }
    done.push(slot);
  }
  out(color.green(`\nverified: ${done.join(', ')}`));
  return 0;
}

function cmdNew(root, pos) {
  const [kind, ...rest] = pos;
  const title = rest.join(' ').trim();
  const def = KINDS[kind === 'prd' ? 'spec' : kind];
  if (!def || !title) return fail('usage: gdk new <task|spec|prd|adr|learning> "<title>"');
  const dir = path.join(root, def.dir);
  const nums = fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => Number(/^(\d{4})-/.exec(n)?.[1] ?? 0)) : [];
  const id = String(Math.max(0, ...nums) + 1).padStart(4, '0');
  const rel = `${def.dir}/${id}-${slugify(title) || kind}.md`;
  write(root, rel, fill(fs.readFileSync(path.join(KIT_ROOT, 'kit/templates/records', `${kind}.md`), 'utf8'), { id, title, date: today() }));
  out(rel);
  return 0;
}

function cmdTasks(root) {
  const m = project(root);
  if (!m) return 2;
  const tasks = records(makeContext(root, m), 'task');
  if (!tasks.length) out('no tasks - create one with: gdk new task "<title>"');
  for (const status of KINDS.task.statuses) {
    const group = tasks.filter((t) => t.data.status === status);
    if (!group.length) continue;
    out(color.bold(status));
    for (const t of group) out(`  ${t.num ?? '????'}  ${t.data.title ?? t.name}${t.data.implementer ? color.dim(`  [${t.data.implementer}]`) : ''}`);
  }
  return 0;
}

function cmdLevel(root, pos) {
  const m = project(root);
  if (!m) return 2;
  const level = pos[0];
  if (!LEVELS.includes(level)) return fail(`level must be one of: ${LEVELS.join(', ')}`);
  const from = m.project.level;
  m.project.level = level;
  if (level !== 'experimental') m.modules = MODULES.filter((x) => m.modules.includes(x) || x === 'governance');
  saveManifest(root, m);
  out(`level: ${from} -> ${level}`);
  if (m.kit.version === KIT_VERSION) printSteps(apply(root, m));
  out('');
  return cmdCheck(root, {});
}

function cmdUpgrade(root) {
  const m = project(root);
  if (!m) return 2;
  const from = m.kit.version;
  m.kit = { version: KIT_VERSION, ref: kitCommit() };
  saveManifest(root, m);
  out(`kit: ${from} -> ${KIT_VERSION}${from === KIT_VERSION ? ' (same version, refreshing pinned commit)' : ' - read CHANGELOG.md for what changed and why'}`);
  printSteps(apply(root, m));
  out('');
  return cmdCheck(root, {});
}

async function cmdDeps(root, pos, opt) {
  const { manifest } = loadManifest(root);
  const m = manifest ?? { dependencies: {} };
  if (pos[0] === 'assess' && pos[1]) {
    const at = pos[1].lastIndexOf('@');
    const [name, version] = at > 0 ? [pos[1].slice(0, at), pos[1].slice(at + 1)] : [pos[1], null];
    const facts = await fetchFacts(opt.ecosystem ?? 'npm', name, version);
    const { verdict, signals } = judge(facts, m);
    if (opt.json) out(JSON.stringify({ facts, verdict, signals }, null, 2));
    else {
      const label = { ok: color.green('OK'), review: color.yellow('REVIEW'), block: color.red('BLOCK') }[verdict];
      out(`${label}  ${facts.name}${facts.version ? `@${facts.version}` : ''}`);
      if (facts.found) out(color.dim(`  version age ${facts.versionAge ?? '?'}d · package age ${facts.packageAge ?? '?'}d · weekly downloads ${facts.weeklyDownloads ?? 'n/a'} · provenance ${facts.provenance === null ? 'n/a' : facts.provenance ? 'yes' : 'no'}`));
      for (const s of signals) out(`  - ${s}`);
      if (verdict === 'ok') out(color.dim('  No automatic concern. This is not a security review: you still need a reason to add it.'));
    }
    return verdict === 'block' ? 1 : 0;
  }
  if (pos[0] === 'audit') {
    const since = typeof opt.since === 'string' ? opt.since : null;
    if (since && git(root, ['rev-parse', '--verify', '--quiet', `${since}^{commit}`]) === null) return fail(`git ref "${since}" not found (in CI, fetch full history)`);
    const pkgs = changedPackages(root, since);
    out(`auditing ${pkgs.length} locked version(s)${since ? ` added since ${since}` : ''}...`);
    const { blocked, errors } = await audit(pkgs, m);
    for (const b of blocked) out(`${color.red('BLOCK')}  ${b.pkg.name}@${b.pkg.version}  released ${b.age} day(s) ago`);
    for (const e of errors) out(`${color.yellow('warn ')}  ${e}`);
    if (blocked.length) out(`\n${blocked.length} version(s) inside the cooldown. Pin an older version, or record an expiring exception in gdk.json (dependencies.exceptions) for a security fix.`);
    else out(color.green('no locked version is inside the cooldown'));
    return blocked.length ? 1 : 0;
  }
  return fail('usage: gdk deps assess <name[@version]> [--ecosystem npm|pypi]  |  gdk deps audit [--since <git-ref>]');
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const { pos, opt } = parseArgs(rest);
  const root = path.resolve(typeof opt.cwd === 'string' ? opt.cwd : '.');
  try {
    switch (cmd) {
      case 'init':
        return cmdInit(pos, opt);
      case 'check':
        return cmdCheck(root, opt);
      case 'verify':
        return cmdVerify(root, opt);
      case 'status':
        return cmdSync(root, opt, true);
      case 'sync':
        return cmdSync(root, opt, false);
      case 'upgrade':
        return cmdUpgrade(root);
      case 'level':
        return cmdLevel(root, pos);
      case 'new':
        return cmdNew(root, pos);
      case 'next': {
        const m = project(root);
        if (!m) return 2;
        for (const l of nextSummary(root, records(makeContext(root, m), 'task'))) out(l);
        return 0;
      }
      case 'task': {
        const m = project(root);
        if (!m) return 2;
        const [verb, id] = pos;
        if (!id || !['run', 'review'].includes(verb)) return fail('usage: gdk task run <id> [--force "<reason>"]  |  gdk task review <id> --by <actor> [--changes "<note>"]');
        if (opt.force === true || opt.changes === true) return fail('--force and --changes need a reason in quotes');
        const r = verb === 'run' ? runTask(root, m, id, { force: opt.force ?? null }) : reviewTask(root, id, { by: typeof opt.by === 'string' ? opt.by : null, changes: opt.changes ?? null });
        for (const l of r.lines) out(l);
        return r.code;
      }
      case 'tasks':
        return cmdTasks(root);
      case 'deps':
        return await cmdDeps(root, pos, opt);
      case 'policy':
        out(policyMarkdown(CHECKS));
        return 0;
      case '--version':
      case '-v':
        out(KIT_VERSION);
        return 0;
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        out(HELP);
        return 0;
      default:
        return fail(`unknown command "${cmd}" - see "gdk help"`);
    }
  } catch (e) {
    return fail(e.message);
  }
}
