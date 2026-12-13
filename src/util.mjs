// Shared helpers. Node built-ins only: the kit must not have a supply chain of its own.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KIT_VERSION = JSON.parse(fs.readFileSync(path.join(KIT_ROOT, 'package.json'), 'utf8')).version;

export const LEVELS = ['experimental', 'mvp', 'production', 'critical'];
export const atLeast = (level, min) => LEVELS.indexOf(level) >= LEVELS.indexOf(min);

export const norm = (s) => s.replace(/\r\n/g, '\n');
export const sha = (s) => createHash('sha256').update(norm(s)).digest('hex');
export const today = () => new Date().toISOString().slice(0, 10);

export function read(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
}

export function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, norm(content));
}

export const exists = (root, rel) => fs.existsSync(path.join(root, rel));

export function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

const SKIP_DIRS = new Set(['.git', '.gdk-kit', 'node_modules', '.venv', 'venv', 'dist', 'build', 'target', '.next', '__pycache__']);

function walk(root, dir, out) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, rel, out);
    } else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/** Files that belong to the project: tracked plus untracked-but-not-ignored. Falls back to a walk outside git. */
export function listFiles(root) {
  // Only trust git when `root` is itself the repository root; otherwise a parent repo would answer.
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top && path.resolve(top.trim()) === path.resolve(root)) {
    const out = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    if (out !== null) return out.split('\0').filter((f) => f && !f.startsWith('.gdk-kit/') && fs.existsSync(path.join(root, f)));
  }
  return walk(root, '', []);
}

/** Tracked files only (null when not a git repository root). */
export function trackedFiles(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top || path.resolve(top.trim()) !== path.resolve(root)) return null;
  const out = git(root, ['ls-files', '-z']);
  return out === null ? null : out.split('\0').filter(Boolean);
}

/** Minimal glob: `**` any depth, `*` within a segment. Enough for path policies. */
export function globToRegExp(glob) {
  const esc = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/?/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${esc}$`);
}

export const matchesAny = (file, globs) => globs.some((g) => globToRegExp(g).test(file));

/** Front matter: flat `key: value` pairs between `---` lines. Deliberately not a YAML parser. */
export function parseFrontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(norm(text));
  if (!m) return { data: {}, body: norm(text) };
  const data = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return { data, body: norm(text).slice(m[0].length) };
}

export const slugify = (s) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (all, k) => (k in vars ? String(vars[k]) : all));
}

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\u001b[${code}m${s}\u001b[0m` : s);
export const color = { red: paint(31), green: paint(32), yellow: paint(33), dim: paint(2), bold: paint(1) };
