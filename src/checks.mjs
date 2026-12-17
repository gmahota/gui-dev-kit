// Offline, deterministic verification of a project against its declared level.
// No network and no command execution here: `gdk check` must give the same answer everywhere.
import { COMMAND_SLOTS, cooldownDays, detectNodePackageManager } from './manifest.mjs';
import { requiredCommands, requiredDocs, severity } from './policy.mjs';
import { plan } from './sync.mjs';
import { read, exists, listFiles, parseFrontMatter, today, norm, KIT_VERSION } from './util.mjs';
import { scanText, isSecretFile } from '../kit/runtime/guard.mjs';
import { loadEvidence, parseCriteria } from './delivery.mjs';

export const TODO_MARKER = 'gdk:todo';
export const SHIMS = ['CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursorrules', '.windsurfrules', '.clinerules'];
export const CI_FILES = ['.gitlab-ci.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'Jenkinsfile', '.woodpecker.yml'];

export const KINDS = {
  task: { dir: 'docs/tasks', statuses: ['todo', 'doing', 'review', 'blocked', 'done', 'dropped'] },
  adr: { dir: 'docs/adr', statuses: ['proposed', 'accepted', 'superseded', 'rejected'] },
  spec: { dir: 'docs/specs', statuses: ['draft', 'approved', 'shipped', 'dropped'] },
  learning: { dir: 'docs/learnings', statuses: ['observed', 'proposed', 'adopted', 'rejected'] },
};

const f = (message, subject) => ({ message, subject });
const workflows = (ctx) => ctx.files.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p));
const has = (ctx, mod) => ctx.manifest.modules.includes(mod);
const eco = (ctx, e) => ctx.manifest.ecosystems.includes(e);

export function records(ctx, kind) {
  const { dir } = KINDS[kind];
  return ctx.files
    .filter((p) => p.startsWith(`${dir}/`) && p.endsWith('.md') && !p.endsWith('/README.md'))
    .map((p) => {
      const name = p.slice(dir.length + 1);
      const { data, body } = parseFrontMatter(ctx.read(p) ?? '');
      return { path: p, name, num: /^(\d{4})-[a-z0-9-]+\.md$/.exec(name)?.[1] ?? null, data, body };
    });
}

/** Parses "7", "7d", "1w", "7 days", "P7D", "36h" into days; null when not understood. */
export function toDays(value, bareUnit = 'd') {
  const s = String(value).trim().replace(/^["']|["']$/g, '').toLowerCase();
  const iso = /^p(\d+)([dw])$/.exec(s);
  if (iso) return Number(iso[1]) * (iso[2] === 'w' ? 7 : 1);
  const m = /^(\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hours?|d|days?|w|weeks?)?$/.exec(s);
  if (!m) return null;
  const unit = (m[2] ?? bareUnit)[0];
  return Number(m[1]) * { s: 1 / 86400, m: 1 / 1440, h: 1 / 24, d: 1, w: 7 }[unit];
}

const setting = (text, key, sep) => new RegExp(`^\\s*${key}\\s*${sep}\\s*(.+?)\\s*$`, 'm').exec(text ?? '')?.[1] ?? null;

/** Where each package manager keeps its native minimum-release-age setting. */
function cooldownSetting(ctx) {
  const out = [];
  if (eco(ctx, 'node') && ctx.has('package.json')) {
    const pm = detectNodePackageManager(ctx.root);
    if (pm === 'npm') out.push({ where: '.npmrc', key: 'min-release-age', days: toDays(setting(ctx.read('.npmrc'), 'min-release-age', '=') ?? 'x', 'd'), hint: 'min-release-age=N  (days, npm 11.10+)' });
    if (pm === 'pnpm') out.push({ where: 'pnpm-workspace.yaml', key: 'minimumReleaseAge', days: toDays(setting(ctx.read('pnpm-workspace.yaml'), 'minimumReleaseAge', ':') ?? 'x', 'm'), hint: 'minimumReleaseAge: N  (minutes)' });
    if (pm === 'yarn') out.push({ where: '.yarnrc.yml', key: 'npmMinimalAgeGate', days: toDays(setting(ctx.read('.yarnrc.yml'), 'npmMinimalAgeGate', ':') ?? 'x', 'm'), hint: 'npmMinimalAgeGate: "Nd"' });
    if (pm === 'bun') out.push({ where: 'bunfig.toml', key: 'minimumReleaseAge', days: toDays(setting(ctx.read('bunfig.toml'), 'minimumReleaseAge', '=') ?? 'x', 's'), hint: '[install] minimumReleaseAge = N  (seconds)' });
  }
  if (eco(ctx, 'python') && ctx.has('pyproject.toml')) {
    const v = setting(ctx.read('pyproject.toml'), 'exclude-newer', '=') ?? setting(ctx.read('uv.toml'), 'exclude-newer', '=');
    out.push({ where: 'pyproject.toml', key: '[tool.uv] exclude-newer', days: toDays(v ?? 'x'), hint: 'exclude-newer = "N days" under [tool.uv]  (other installers: waive with the control you use)' });
  }
  if (eco(ctx, 'rust') && ctx.has('Cargo.toml')) {
    const v = setting(ctx.read('.cargo/config.toml'), 'global-min-publish-age', '=');
    out.push({ where: '.cargo/config.toml', key: '[registry] global-min-publish-age', days: toDays(v ?? 'x'), hint: 'global-min-publish-age = "N days" under [registry]  (Rust 1.100+)' });
  }
  return out;
}

const LOCKFILES = {
  node: ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'],
  python: ['uv.lock', 'poetry.lock', 'pdm.lock', 'Pipfile.lock', 'pylock.toml'],
  go: ['go.sum'],
  rust: ['Cargo.lock'],
};

function declaresDependencies(ctx, e) {
  if (e === 'node') {
    try {
      const pkg = JSON.parse(ctx.read('package.json') ?? '{}');
      return ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => Object.keys(pkg[k] ?? {}).length);
    } catch {
      return false;
    }
  }
  if (e === 'python') return /^\s*(?:dependencies\s*=\s*\[\s*["'\n]|\[tool\.poetry\.dependencies\])/m.test(ctx.read('pyproject.toml') ?? '') || /^[A-Za-z]/m.test(ctx.read('requirements.txt') ?? '');
  if (e === 'go') return /^\s*require\b/m.test(ctx.read('go.mod') ?? '');
  if (e === 'rust') return /^\[(?:dev-|build-)?dependencies\]\s*\n\s*\w/m.test(ctx.read('Cargo.toml') ?? '');
  return false;
}

export const CHECKS = [
  {
    id: 'kit.sync',
    title: 'Kit-managed files match the kit version and are not edited by hand',
    warn: 'experimental',
    error: 'production',
    run(ctx) {
      if (ctx.manifest.kit.version !== KIT_VERSION)
        return [f(`project is pinned to kit ${ctx.manifest.kit.version} but this is kit ${KIT_VERSION} - run "gdk upgrade" to adopt it (read CHANGELOG.md first), or use the pinned version`)];
      return plan(ctx.root, ctx.manifest)
        .steps.filter((s) => s.mode !== 'seeded' && ['create', 'update', 'conflict'].includes(s.action))
        .map((s) => f(s.action === 'conflict' ? `${s.path}: ${s.note} - review with "gdk status", then "gdk sync --force" or move your change out of the managed file` : `${s.path}: out of date - run "gdk sync"`, s.path));
    },
  },
  {
    id: 'waivers.expiry',
    title: 'Waivers and dependency exceptions have not expired',
    error: 'experimental',
    run(ctx) {
      const now = today();
      return [
        ...(ctx.manifest.waivers ?? []).filter((w) => w.expires < now).map((w) => f(`waiver for "${w.check}" expired on ${w.expires} - fix the finding or renew it with a fresh reason`, w.check)),
        ...(ctx.manifest.dependencies?.exceptions ?? []).filter((e) => e.expires < now).map((e) => f(`dependency exception ${e.name}@${e.version} expired on ${e.expires} - remove it (the version has aged past the cooldown) or re-justify`, e.name)),
      ];
    },
  },
  {
    id: 'secrets.files',
    title: 'No credential files are tracked or left un-ignored',
    error: 'experimental',
    run(ctx) {
      return ctx.files.filter((p) => isSecretFile(p)).map((p) => f(`${p}: credentials file is not ignored by git - add it to .gitignore (and rotate the secret if it was ever committed)`, p));
    },
  },
  {
    id: 'secrets.content',
    title: 'No recognisable secrets in project files',
    error: 'experimental',
    run(ctx) {
      const out = [];
      for (const p of ctx.files) {
        if (/(?:lock|\.lockb|\.min\.js|\.map|\.svg|\.png|\.jpe?g|\.gif|\.pdf|\.woff2?|\.ico|\.zip)$/i.test(p) || /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|go\.sum)$/.test(p)) continue;
        const text = ctx.read(p);
        if (!text || text.length > 512 * 1024 || text.includes('\u0000')) continue;
        for (const hit of scanText(norm(text))) out.push(f(`${p}:${hit.line}: looks like a ${hit.kind} - remove and rotate it (fixtures: add "gdk:allow-secret" on the line)`, p));
      }
      return out;
    },
  },
  {
    id: 'agents.canonical',
    title: 'AGENTS.md is the one instruction file, carrying the kit block',
    module: 'agents',
    error: 'experimental',
    run(ctx) {
      const text = ctx.read('AGENTS.md');
      if (text === null) return [f('AGENTS.md is missing - run "gdk sync"')];
      return /<!-- gdk:begin/.test(text) ? [] : [f('AGENTS.md has no kit-managed block - run "gdk sync"')];
    },
  },
  {
    id: 'agents.single-source',
    title: 'Agent-specific files only point to AGENTS.md (no second copy of the rules)',
    module: 'agents',
    error: 'experimental',
    run(ctx) {
      const out = [];
      for (const shim of SHIMS) {
        const text = ctx.read(shim);
        if (text === null) continue;
        const lines = norm(text).split('\n').filter((l) => l.trim() && !l.trim().startsWith('<!--'));
        if (!/AGENTS\.md/.test(text) || lines.length > 12)
          out.push(f(`${shim}: holds its own instructions (${lines.length} lines). Move them into AGENTS.md and leave a pointer, so every agent reads the same rules`, shim));
      }
      return out;
    },
  },
  {
    id: 'agents.size',
    title: 'AGENTS.md stays small enough to be read in full every session',
    module: 'agents',
    warn: 'experimental',
    run(ctx) {
      const n = norm(ctx.read('AGENTS.md') ?? '').split('\n').length;
      return n > 200 ? [f(`AGENTS.md is ${n} lines - move detail into docs/ and link it; instructions that are always loaded should be short`)] : [];
    },
  },
  {
    id: 'quality.commands',
    title: 'The quality commands this level and project type require are declared',
    warn: 'experimental',
    error: 'mvp',
    run(ctx) {
      const { type, level } = ctx.manifest.project;
      return requiredCommands(type, level)
        .filter((slot) => !ctx.manifest.commands?.[slot])
        .map((slot) => f(`commands.${slot} is not declared in gdk.json - give the command, or {"na": "<reason>"} if it truly does not apply to this stack`, slot));
    },
  },
  {
    id: 'deps.lockfile',
    title: 'Dependencies are locked',
    warn: 'experimental',
    error: 'mvp',
    run(ctx) {
      return Object.keys(LOCKFILES)
        .filter((e) => eco(ctx, e) && declaresDependencies(ctx, e) && !LOCKFILES[e].some((l) => ctx.files.includes(l)))
        .map((e) => f(`${e}: dependencies are declared but no lockfile is committed (expected one of: ${LOCKFILES[e].join(', ')})`, e));
    },
  },
  {
    id: 'deps.cooldown',
    title: 'The package manager itself refuses releases younger than the cooldown',
    warn: 'experimental',
    error: 'mvp',
    run(ctx) {
      const min = cooldownDays(ctx.manifest);
      if (min === 0) return [];
      return cooldownSetting(ctx)
        .filter((s) => s.days === null || s.days < min)
        .map((s) => f(`${s.where}: ${s.key} is ${s.days === null ? 'not set' : `${+s.days.toFixed(2)} day(s)`}, below the ${min}-day cooldown. Set: ${s.hint}`, s.where));
    },
  },
  {
    id: 'deps.registries',
    title: 'Lockfile entries resolve only from allowed registries',
    warn: 'experimental',
    error: 'mvp',
    run(ctx) {
      const allowed = new Set(['registry.npmjs.org', 'registry.yarnpkg.com', 'files.pythonhosted.org', 'pypi.org', ...(ctx.manifest.dependencies?.registries ?? [])]);
      const out = [];
      for (const lock of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'uv.lock']) {
        const text = ctx.read(lock);
        if (!text) continue;
        const bad = new Set();
        for (const m of text.matchAll(/(?:"resolved"|resolved|tarball|url)["']?\s*[:=]?\s*["']?((?:git\+)?(?:https?|ssh|git):\/\/[^\s"',}]+)/g)) {
          const host = /^(?:git\+)?\w+:\/\/(?:[^@/]+@)?([^/:#]+)/.exec(m[1])?.[1];
          if (host && !allowed.has(host)) bad.add(host);
        }
        for (const host of bad) out.push(f(`${lock}: packages resolve from "${host}", which is not an allowed registry. If intended, add it to dependencies.registries in gdk.json`, host));
      }
      return out;
    },
  },
  {
    id: 'deps.install-scripts',
    title: 'Dependency install scripts do not run by default',
    warn: 'mvp',
    error: 'production',
    run(ctx) {
      if (!eco(ctx, 'node') || !ctx.has('package.json')) return [];
      const pm = detectNodePackageManager(ctx.root);
      if (pm === 'npm' && !/^\s*ignore-scripts\s*=\s*true\s*$/m.test(ctx.read('.npmrc') ?? '')) return [f('.npmrc: set ignore-scripts=true, then run the few scripts you trust explicitly (npm rebuild <pkg>)', '.npmrc')];
      if (pm === 'yarn' && /^\s*enableScripts\s*:\s*true/m.test(ctx.read('.yarnrc.yml') ?? '')) return [f('.yarnrc.yml: enableScripts is true - turn it off and allow specific packages instead', '.yarnrc.yml')];
      return []; // pnpm 10+ and bun block dependency scripts unless allow-listed.
    },
  },
  {
    id: 'ci.present',
    title: 'A CI pipeline exists',
    error: 'mvp',
    run(ctx) {
      return workflows(ctx).length || CI_FILES.some((p) => ctx.has(p)) ? [] : [f('no CI configuration found - enable the ci-github module, or add your own pipeline that runs "gdk check" and "gdk verify"')];
    },
  },
  {
    id: 'ci.pinned-actions',
    title: 'Third-party CI actions are pinned to an immutable commit',
    error: 'experimental',
    run(ctx) {
      if (ctx.has('.github/workflows/actions.lock')) return [];
      const out = [];
      for (const wf of workflows(ctx)) {
        norm(ctx.read(wf) ?? '').split('\n').forEach((line, i) => {
          const m = /^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)/.exec(line);
          if (!m || m[1].startsWith('./') || /^docker:\/\/.+@sha256:[0-9a-f]{64}$/.test(m[1])) return;
          if (!/@[0-9a-f]{40}$/.test(m[1])) out.push(f(`${wf}:${i + 1}: "${m[1]}" is referenced by a movable tag or branch - pin the full commit SHA and keep the version in a comment`, wf));
        });
      }
      return out;
    },
  },
  {
    id: 'ci.permissions',
    title: 'CI workflows declare least-privilege token permissions',
    error: 'experimental',
    run(ctx) {
      return workflows(ctx)
        .filter((wf) => !/^permissions:/m.test(norm(ctx.read(wf) ?? '')))
        .map((wf) => f(`${wf}: no top-level "permissions:" - start from "permissions: {}" or "contents: read" and raise per job`, wf));
    },
  },
  {
    id: 'ci.untrusted-triggers',
    title: 'CI does not run untrusted pull-request code with repository privileges',
    warn: 'experimental',
    error: 'production',
    run(ctx) {
      return workflows(ctx)
        .filter((wf) => /^\s*(?:-\s*)?pull_request_target\b|\[\s*[^\]]*pull_request_target/m.test(norm(ctx.read(wf) ?? '')))
        .map((wf) => f(`${wf}: uses pull_request_target, which runs with secrets on attacker-controlled PRs - use pull_request, or waive with the reason it is safe`, wf));
    },
  },
  {
    id: 'work.records',
    title: 'Tasks, specs, ADRs and learnings have unique ids and a valid status',
    module: 'governance',
    error: 'experimental',
    run(ctx) {
      const out = [];
      for (const [kind, def] of Object.entries(KINDS)) {
        const seen = new Map();
        for (const r of records(ctx, kind)) {
          if (!r.num) out.push(f(`${r.path}: file name must look like 0001-short-title.md (create records with "gdk new ${kind}")`, r.path));
          else if (seen.has(r.num)) out.push(f(`${r.path}: id ${r.num} is already used by ${seen.get(r.num)} - renumber the newer one`, r.path));
          else seen.set(r.num, r.path);
          if (!def.statuses.includes(r.data.status)) out.push(f(`${r.path}: status "${r.data.status ?? ''}" is not one of ${def.statuses.join(', ')}`, r.path));
        }
      }
      return out;
    },
  },
  {
    id: 'work.acceptance',
    title: 'Started tasks state acceptance criteria; finished tasks have met them all',
    module: 'governance',
    warn: 'experimental',
    error: 'mvp',
    run(ctx) {
      const out = [];
      for (const t of records(ctx, 'task')) {
        const open = (t.body.match(/^\s*[-*] \[ \][ \t]*\S/gm) ?? []).length;
        const closed = (t.body.match(/^\s*[-*] \[[xX]\][ \t]*\S/gm) ?? []).length;
        if (['doing', 'review', 'done'].includes(t.data.status) && open + closed === 0) out.push(f(`${t.path}: status is "${t.data.status}" but there are no acceptance criteria (checkboxes) - a task is not ready without them`, t.path));
        if (t.data.status === 'done' && open > 0) out.push(f(`${t.path}: marked done with ${open} unchecked acceptance criteria`, t.path));
      }
      return out;
    },
  },
  {
    id: 'work.independent-review',
    title: 'Finished tasks were reviewed by someone other than the implementer',
    module: 'governance',
    warn: 'mvp',
    error: 'production',
    run(ctx) {
      return records(ctx, 'task')
        .filter((t) => t.data.status === 'done' && (!t.data.reviewer || !t.data.implementer || t.data.reviewer.toLowerCase() === t.data.implementer.toLowerCase()))
        .map((t) => f(`${t.path}: done without an independent review (implementer "${t.data.implementer ?? ''}", reviewer "${t.data.reviewer ?? ''}") - a different person, agent or fresh session must verify the criteria`, t.path));
    },
  },
  {
    id: 'work.decisions',
    title: 'Significant decisions are recorded (at least one accepted ADR)',
    module: 'governance',
    warn: 'mvp',
    error: 'production',
    run(ctx) {
      return records(ctx, 'adr').some((a) => a.data.status === 'accepted') ? [] : [f('no accepted ADR - record the main architectural choice (stack, data, hosting) with "gdk new adr"')];
    },
  },
  {
    id: 'work.evidence',
    title: 'Ticked criteria that carry a command are backed by a passing recorded run, and approval is bound to that code',
    module: 'governance',
    warn: 'mvp',
    run(ctx) {
      const out = [];
      for (const t of records(ctx, 'task').filter((x) => x.num && ['review', 'done'].includes(x.data.status))) {
        const ev = loadEvidence(ctx.root, t.num);
        const fps = new Set();
        for (const c of parseCriteria(t.body).filter((x) => x.command && x.checked)) {
          const run = ev.criteria[c.id]?.runs?.at(-1);
          if (!run || run.exit !== 0) out.push(f(`${t.path}: "${c.text.slice(0, 60)}" is ticked but has no passing run on record - run "gdk task run ${t.num}" instead of ticking by hand`, t.path));
          else fps.add(run.fingerprint);
        }
        if (t.data.status === 'done' && fps.size && t.data.reviewed && !fps.has(t.data.reviewed)) out.push(f(`${t.path}: approved on code ${t.data.reviewed}, but the evidence was recorded on other code - re-run and re-review`, t.path));
      }
      return out;
    },
  },
  {
    id: 'work.red-first',
    title: 'Each executable criterion of a finished task was seen failing before it passed',
    module: 'governance',
    warn: 'production',
    run(ctx) {
      const out = [];
      for (const t of records(ctx, 'task').filter((x) => x.num && x.data.status === 'done')) {
        const ev = loadEvidence(ctx.root, t.num);
        for (const c of parseCriteria(t.body).filter((x) => x.command)) {
          if (ev.criteria[c.id] && !ev.criteria[c.id].everFailed) out.push(f(`${t.path}: "${c.text.slice(0, 60)}" never failed - a check that has only ever passed may not test anything. Run criteria before implementing`, t.path));
        }
      }
      return out;
    },
  },
  {
    id: 'work.blocked',
    title: 'Blocked tasks say why, so a human can decide',
    module: 'governance',
    warn: 'experimental',
    run(ctx) {
      return records(ctx, 'task')
        .filter((t) => t.data.status === 'blocked' && (t.data.blocker ?? '').trim().length < 10)
        .map((t) => f(`${t.path}: blocked without a reason - set "blocker:" to what was tried and what decision is needed`, t.path));
    },
  },
  {
    id: 'docs.required',
    title: 'Operational documents for this level exist and are filled in',
    module: 'governance',
    error: 'production',
    run(ctx) {
      const out = [];
      for (const p of requiredDocs(ctx.manifest.project.level)) {
        const text = ctx.read(p);
        if (text === null) out.push(f(`${p}: missing - run "gdk sync" to create the outline`, p));
        else if (text.includes(TODO_MARKER)) out.push(f(`${p}: still has ${text.split(TODO_MARKER).length - 1} unfilled section(s) marked "${TODO_MARKER}"`, p));
      }
      return out;
    },
  },
];

export function makeContext(root, manifest) {
  const files = listFiles(root);
  const cache = new Map();
  return {
    root,
    manifest,
    files,
    has: (p) => exists(root, p),
    read: (p) => {
      if (!cache.has(p)) cache.set(p, read(root, p));
      return cache.get(p);
    },
  };
}

const waiverFor = (manifest, id, subject) => (manifest.waivers ?? []).find((w) => (w.check === id || (subject && w.check === `${id}:${subject}`)) && w.expires >= today());

/** Runs every applicable check. Returns {results, errors, warnings, waived}. */
export function runChecks(root, manifest) {
  const ctx = makeContext(root, manifest);
  const level = manifest.project.level;
  const results = [];
  for (const check of CHECKS) {
    const sev = severity(check, level);
    if (sev === 'off' || (check.module && !has(ctx, check.module))) continue;
    let findings;
    try {
      findings = check.run(ctx);
    } catch (e) {
      findings = [f(`check crashed: ${e.message} (this is a kit bug - please report it)`)];
    }
    for (const x of findings) {
      const w = waiverFor(manifest, check.id, x.subject);
      results.push({ id: check.id, severity: w ? 'waived' : sev, message: x.message, waiver: w ? { reason: w.reason, expires: w.expires } : undefined });
    }
    if (!findings.length) results.push({ id: check.id, severity: 'pass', message: check.title });
  }
  const count = (s) => results.filter((r) => r.severity === s).length;
  return { results, errors: count('error'), warnings: count('warn'), waived: count('waived') };
}

export { COMMAND_SLOTS };
