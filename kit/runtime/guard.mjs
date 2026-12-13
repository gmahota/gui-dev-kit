#!/usr/bin/env node
// gdk guard - early feedback for humans and coding agents. Self-contained on purpose:
// it is copied into projects as .gdk/guard.mjs, so it may only use Node built-ins.
//
// It is NOT a security boundary. Text matching can be evaded, and the guard fails open.
// The authoritative controls are CI and repository settings; this just catches the
// common mistakes sooner and tells the caller what to do instead.
//
// Modes:
//   guard.mjs hook               JSON tool call on stdin (agent pre-tool hook), JSON decision on stdout
//   guard.mjs command "<cmd>"    exit 0 allow, 2 deny, 3 ask
//   guard.mjs staged             scan staged changes for secrets (git pre-commit), exit 1 on findings
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// High-confidence credential shapes only. A noisy scanner gets switched off.
export const SECRET_PATTERNS = [
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}\b/],
  ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{32,}\b/],
  ['OpenAI API key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/],
];
export const ALLOW_MARKER = 'gdk:allow-secret';

/** Returns [{line, kind}] for text. Lines carrying the allow marker are skipped (test fixtures). */
export function scanText(text) {
  const hits = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(ALLOW_MARKER)) continue;
    for (const [kind, re] of SECRET_PATTERNS) if (re.test(lines[i])) hits.push({ line: i + 1, kind });
  }
  return hits;
}

const SECRET_FILE = /(?:^|[\\/"'\s=])(?:\.env(?:\.[\w-]+)?|id_(?:rsa|ed25519|ecdsa)|[\w.-]+\.(?:pem|p12|pfx|key)|\.netrc|credentials(?:\.json)?|secrets?\.(?:json|ya?ml|toml))(?=$|["'\s])/i;
const SAFE_SECRET_FILE = /\.env\.(?:example|sample|template|dist)\b/i;
export const isSecretFile = (p) => SECRET_FILE.test(` ${p}`) && !SAFE_SECRET_FILE.test(p);

const SECRET_NAME = '[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|ACCESS_?KEY)[A-Za-z0-9_]*';
const READERS = /^(?:sudo\s+)?(?:cat|bat|less|more|head|tail|nl|strings|xxd|od|base64|type|gc|Get-Content|awk|sed|cut|sort|source|\.)\b/i;
const PRINTERS = /^(?:echo|printf|Write-Output|Write-Host|print)\b/i;
const FETCHERS = /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/i;
const SHELLS = /^(?:sudo\s+)?(?:sh|bash|zsh|dash|pwsh|powershell|iex|Invoke-Expression|node|python3?|ruby|perl)\b/i;

const allow = { decision: 'allow' };
const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

// Package-manager verbs that bring new code onto the machine.
const DEP_RULES = [
  [/^npm\s+(?:i|install|add|update|up|upgrade)\b(.*)$/i, 'npm'],
  [/^pnpm\s+(?:add|update|up|upgrade)\b(.*)$/i, 'npm'],
  [/^yarn\s+(?:add|up|upgrade)\b(.*)$/i, 'npm'],
  [/^bun\s+(?:add|update)\b(.*)$/i, 'npm'],
  [/^(?:python3?\s+-m\s+)?pip3?\s+install\b(.*)$/i, 'pypi'],
  [/^uv\s+(?:add|pip\s+install)\b(.*)$/i, 'pypi'],
  [/^poetry\s+add\b(.*)$/i, 'pypi'],
  [/^cargo\s+(?:add|install)\b(.*)$/i, null],
  [/^go\s+(?:get|install)\b(.*)$/i, null],
];
const REMOTE_EXEC = /^(?:npx|bunx|uvx|pipx\s+run|pnpm\s+dlx|yarn\s+dlx|bun\s+x)\s+(?:(?:-y|--yes|-q|--quiet)\s+)*([^\s-][^\s]*)/i;

// Arguments that name a package, as opposed to flags, local paths and requirement files.
function packageArgs(rest) {
  const out = [];
  const words = rest.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^(?:-r|--requirement|-c|--constraint|-e|--editable|--prefix|--registry|--index-url|-w|--workspace|--filter)$/.test(w)) i++;
    else if (!w.startsWith('-') && !/^(?:\.|\.\.|[./\\~]|[A-Za-z]:[\\/])/.test(w)) out.push(w);
  }
  return out;
}

function evaluateSegment(seg, next, root) {
  const s = seg.trim();
  if (!s) return allow;

  if (READERS.test(s) && isSecretFile(s))
    return deny('This would print a credentials file into the transcript. To confirm a variable is set without revealing it, use: grep -c "^NAME=" .env   (or read .env.example for the expected names).');

  const counted = next && /^(?:wc\b|grep\s+-[a-z]*c|Measure-Object)/i.test(next.trim());
  if (/^(?:env|printenv|export\s+-p|set|(?:gci|dir|ls|Get-ChildItem)\s+env:\\?)$/i.test(s) && !counted)
    return deny('This dumps the whole environment, secrets included. Ask for one non-secret variable by name, or test presence with: test -n "$NAME" && echo set');

  if (new RegExp(`^printenv\\s+${SECRET_NAME}$`, 'i').test(s) || (PRINTERS.test(s) && new RegExp(`(?:\\$\\{?|\\$env:|%)${SECRET_NAME}`, 'i').test(s)))
    return deny('This prints a secret value into the transcript. Check presence instead: test -n "$NAME" && echo set   (PowerShell: [bool]$env:NAME).');

  if (FETCHERS.test(s) && next && SHELLS.test(next.trim()))
    return deny('Piping a download straight into an interpreter runs unreviewed remote code. Download to a file, read it, then run it; or use the package manager.');

  if (/^git\s+(?:commit|push|merge)\b.*\s--no-verify\b/i.test(s) || /^git\s+(?:-c\s+core\.hooksPath=|config\s+(?:--\w+\s+)*core\.hooksPath)/i.test(s))
    return deny('This bypasses the repository hooks. Fix what the hook reports; if the hook itself is wrong, say so and let the project owner change it.');

  // Only command-line overrides: a flag, an env assignment, or "config set". Writing the setting into its config file is fine.
  if (/(?:^|\s)--(?:min(?:imum)?-release-age|exclude-newer|uploaded-prior-to)\b|(?:^|\s)--ignore-scripts[= ]false\b|\b(?:npm_config_min_release_age|UV_EXCLUDE_NEWER|PIP_UPLOADED_PRIOR_TO)=|\bconfig\s+set\s+(?:min-release-age|ignore-scripts|minimumReleaseAge|npmMinimalAgeGate)\b/i.test(s))
    return deny('This overrides the dependency cooldown or install-script policy from the command line. Record a justified, expiring exception in gdk.json (dependencies.exceptions) instead.');

  if (/^git\s+push\b.*\s(?:-f|--force(?:-with-lease)?)\b/i.test(s) || /^git\s+(?:reset\s+--hard|clean\s+-[a-z]*f[a-z]*)\b/i.test(s))
    return ask('This rewrites or discards work and is hard to undo. Confirm with the project owner.');

  for (const [re, eco] of DEP_RULES) {
    const m = re.exec(s);
    if (!m) continue;
    const pkgs = packageArgs(m[1]);
    if (pkgs.length === 0) return allow; // plain install from the lockfile
    const how = eco ? `gdk deps assess ${pkgs[0]}${eco === 'pypi' ? ' --ecosystem pypi' : ''}` : 'review the package source, age and maintainers';
    return ask(`Adds or changes a dependency (${pkgs.join(', ')}). New code needs a reason and an age check first: ${how}`);
  }

  const rx = REMOTE_EXEC.exec(s);
  if (rx) {
    const bin = rx[1].replace(/@[^/]*$/, '');
    const local = root && fs.existsSync(path.join(root, 'node_modules', '.bin', bin));
    if (!local) return ask(`Downloads and runs "${rx[1]}" without installing it, outside the lockfile. Prefer a pinned dev dependency, or assess it first: gdk deps assess ${bin}`);
  }
  return allow;
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/** Evaluate a shell command line. The strictest verdict across its segments wins. */
export function evaluateCommand(command, root = null) {
  // Split on separators but keep quoted strings intact enough for our purposes.
  const segs = String(command).split(/\s*(?:&&|\|\||;|\||\n)\s*/);
  let worst = allow;
  for (let i = 0; i < segs.length; i++) {
    const v = evaluateSegment(segs[i], segs[i + 1], root);
    if (RANK[v.decision] > RANK[worst.decision]) worst = v;
  }
  return worst;
}

function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${esc}$`);
}

/** Evaluate a file access by an agent tool. `write` is true for edits. */
export function evaluatePath(file, { root, protectedGlobs = [], write = true } = {}) {
  const rel = root ? path.relative(root, path.resolve(root, file)).split(path.sep).join('/') : file.split(path.sep).join('/');
  if (isSecretFile(rel)) return deny('This is a credentials file. Its values must not enter the transcript or be edited by an agent. Work from .env.example and ask the project owner to set real values.');
  if (write && protectedGlobs.some((g) => globToRegExp(g).test(rel)))
    return ask(`"${rel}" is a protected path (gdk.json "protected"): it controls the project's own rules or pipeline. Changing it needs the project owner's explicit approval.`);
  return allow;
}

function projectConfig(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'gdk.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** Agent pre-tool hook. Understands the common {tool_name, tool_input} JSON shape. */
export function evaluateToolCall(input, root) {
  const tool = String(input.tool_name ?? input.tool ?? '');
  const args = input.tool_input ?? input.input ?? {};
  if (typeof args.command === 'string') return evaluateCommand(args.command, root);
  const file = args.file_path ?? args.path ?? args.notebook_path;
  if (typeof file === 'string') {
    const write = !/^(?:read|view|open|cat)/i.test(tool);
    return evaluatePath(file, { root, protectedGlobs: projectConfig(root).protected ?? [], write });
  }
  return allow;
}

function stagedScan(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const problems = [];
  for (const f of run(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean)) {
    if (isSecretFile(f)) problems.push(`${f}: credentials file staged for commit`);
  }
  let file = '';
  let n = 0;
  for (const line of run(['diff', '--cached', '--unified=0', '--no-color', '--diff-filter=ACMR']).split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('@@')) n = Number(/\+(\d+)/.exec(line)?.[1] ?? 1) - 1;
    else if (line.startsWith('+')) {
      n++;
      for (const hit of scanText(line.slice(1))) problems.push(`${file}:${n}: looks like a ${hit.kind}`);
    }
  }
  return problems;
}

function main(argv) {
  const [mode, ...rest] = argv;
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (mode === 'command') {
    const v = evaluateCommand(rest.join(' '), root);
    if (v.reason) console.error(`gdk guard: ${v.decision}: ${v.reason}`);
    process.exit(v.decision === 'deny' ? 2 : v.decision === 'ask' ? 3 : 0);
  }
  if (mode === 'staged') {
    const problems = stagedScan(root);
    if (problems.length) {
      console.error(`gdk guard: commit blocked - possible secrets:\n  ${problems.join('\n  ')}\nRemove the value and rotate it if it was real. For an intentional fixture, add "${ALLOW_MARKER}" on the same line.`);
      process.exit(1);
    }
    process.exit(0);
  }
  if (mode === 'hook') {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const v = evaluateToolCall(input, input.cwd || root);
    if (v.decision !== 'allow')
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: v.decision, permissionDecisionReason: `gdk guard: ${v.reason}` } }));
    process.exit(0);
  }
  console.error('usage: guard.mjs hook | command "<cmd>" | staged');
  process.exit(64);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    // Fail open: a broken guard must not stop work. CI remains the authority.
    console.error(`gdk guard: internal error, allowing (${e.message})`);
    process.exit(0);
  }
}
