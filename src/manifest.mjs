// gdk.json: the single place a project states what it is. Everything else is derived from it.
import { LEVELS, read, exists } from './util.mjs';

export const MANIFEST = 'gdk.json';
export const TYPES = ['web', 'saas', 'api', 'agent', 'mobile', 'library', 'cli', 'automation'];
export const ECOSYSTEMS = ['node', 'python', 'go', 'rust', 'other'];
export const MODULES = ['agents', 'governance', 'supply-chain', 'ci-github'];
// Canonical order in which quality commands run.
export const COMMAND_SLOTS = ['format', 'lint', 'typecheck', 'test', 'integration', 'e2e', 'contract', 'evals', 'a11y', 'build'];

export const DEFAULT_PROTECTED = ['gdk.json', '.gdk/**', '.github/**', 'AGENTS.md'];

export function defaultManifest({ name, type, level, ecosystems, modules, kitVersion, kitRef }) {
  return {
    kit: { version: kitVersion, ref: kitRef },
    project: { name, type, level },
    ecosystems,
    modules,
    commands: {},
    dependencies: { cooldownDays: 7, registries: [], exceptions: [] },
    protected: DEFAULT_PROTECTED,
    waivers: [],
  };
}

export function detectEcosystems(root) {
  const found = [];
  if (exists(root, 'package.json')) found.push('node');
  if (exists(root, 'pyproject.toml') || exists(root, 'requirements.txt')) found.push('python');
  if (exists(root, 'go.mod')) found.push('go');
  if (exists(root, 'Cargo.toml')) found.push('rust');
  return found;
}

export function detectNodePackageManager(root) {
  if (exists(root, 'pnpm-lock.yaml') || exists(root, 'pnpm-workspace.yaml')) return 'pnpm';
  if (exists(root, 'yarn.lock')) return 'yarn';
  if (exists(root, 'bun.lock') || exists(root, 'bun.lockb')) return 'bun';
  return 'npm';
}

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Returns a list of human-readable problems; empty means valid. */
export function validateManifest(m) {
  const errs = [];
  const need = (cond, msg) => cond || errs.push(msg);
  if (!m || typeof m !== 'object') return ['manifest is not a JSON object'];
  need(m.kit && typeof m.kit.version === 'string', 'kit.version is required');
  need(m.project && typeof m.project.name === 'string' && m.project.name, 'project.name is required');
  need(m.project && TYPES.includes(m.project.type), `project.type must be one of: ${TYPES.join(', ')}`);
  need(m.project && LEVELS.includes(m.project.level), `project.level must be one of: ${LEVELS.join(', ')}`);
  need(Array.isArray(m.ecosystems) && m.ecosystems.every((e) => ECOSYSTEMS.includes(e)), `ecosystems must be a list drawn from: ${ECOSYSTEMS.join(', ')}`);
  need(Array.isArray(m.modules) && m.modules.every((e) => MODULES.includes(e)), `modules must be a list drawn from: ${MODULES.join(', ')}`);
  for (const [slot, cmd] of Object.entries(m.commands ?? {})) {
    need(slot === 'install' || COMMAND_SLOTS.includes(slot), `commands.${slot} is not a known slot (install, ${COMMAND_SLOTS.join(', ')})`);
    const ok = (typeof cmd === 'string' && cmd.trim()) || (cmd && typeof cmd === 'object' && typeof cmd.na === 'string' && cmd.na.trim().length >= 10);
    need(ok, `commands.${slot} must be a command string, or {"na": "<why it does not apply, 10+ chars>"}`);
  }
  const d = m.dependencies ?? {};
  need(d.cooldownDays === undefined || (Number.isInteger(d.cooldownDays) && d.cooldownDays >= 0), 'dependencies.cooldownDays must be a non-negative integer');
  for (const [i, e] of (d.exceptions ?? []).entries()) {
    need(e && e.name && e.version && e.reason && isDate(e.expires), `dependencies.exceptions[${i}] needs name, version, reason and expires (YYYY-MM-DD)`);
  }
  for (const [i, w] of (m.waivers ?? []).entries()) {
    need(w && typeof w.check === 'string' && typeof w.reason === 'string' && w.reason.trim().length >= 10 && isDate(w.expires), `waivers[${i}] needs check, reason (10+ chars) and expires (YYYY-MM-DD)`);
  }
  need(m.delivery?.maxAttempts === undefined || (Number.isInteger(m.delivery.maxAttempts) && m.delivery.maxAttempts >= 1), 'delivery.maxAttempts must be a positive integer');
  need(m.protected === undefined || (Array.isArray(m.protected) && m.protected.every((p) => typeof p === 'string')), 'protected must be a list of glob strings');
  return errs;
}

export function loadManifest(root) {
  const text = read(root, MANIFEST);
  if (text === null) return { manifest: null, errors: [`${MANIFEST} not found - run "gdk init" first`] };
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (e) {
    return { manifest: null, errors: [`${MANIFEST} is not valid JSON: ${e.message}`] };
  }
  return { manifest, errors: validateManifest(manifest) };
}

export const cooldownDays = (m) => m.dependencies?.cooldownDays ?? 7;
