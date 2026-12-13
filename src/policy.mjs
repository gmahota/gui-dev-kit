// What each maturity level demands. Data, not prose: `gdk policy` prints it, the docs embed that
// output, and a self-test fails if the two drift apart.
import { LEVELS } from './util.mjs';

/** Quality command slots required at each level (cumulative across levels). */
export const BASE_COMMANDS = {
  experimental: [],
  mvp: ['lint', 'test'],
  production: ['typecheck', 'build'],
  critical: ['integration'],
};

/** Extra slots by project type, on top of the base (also cumulative). */
export const TYPE_COMMANDS = {
  web: { production: ['e2e'], critical: ['a11y'] },
  saas: { production: ['e2e', 'integration'], critical: ['a11y'] },
  api: { production: ['integration'], critical: ['contract'] },
  agent: { mvp: ['evals'] },
  mobile: { production: ['e2e'] },
  library: { mvp: ['build'] },
  cli: { production: ['integration'] },
  automation: {},
};

/** Documents that must exist, and be filled in, from a given level. */
export const REQUIRED_DOCS = {
  production: ['docs/engineering/observability.md', 'docs/registers/risks.md'],
  critical: ['docs/engineering/threat-model.md', 'docs/engineering/runbook.md'],
};

export function requiredCommands(type, level) {
  const out = new Set();
  for (const l of LEVELS.slice(0, LEVELS.indexOf(level) + 1)) {
    for (const s of BASE_COMMANDS[l] ?? []) out.add(s);
    for (const s of TYPE_COMMANDS[type]?.[l] ?? []) out.add(s);
  }
  return [...out];
}

export function requiredDocs(level) {
  return LEVELS.slice(0, LEVELS.indexOf(level) + 1).flatMap((l) => REQUIRED_DOCS[l] ?? []);
}

/** Severity of a check at a level: 'error' | 'warn' | 'off'. */
export function severity(check, level) {
  const i = LEVELS.indexOf(level);
  if (check.error && i >= LEVELS.indexOf(check.error)) return 'error';
  if (check.warn && i >= LEVELS.indexOf(check.warn)) return 'warn';
  return 'off';
}

export function policyMarkdown(checks) {
  const cell = (c, l) => ({ error: 'required', warn: 'advised', off: '-' })[severity(c, l)];
  const rows = checks.map((c) => `| \`${c.id}\` | ${c.title} | ${LEVELS.map((l) => cell(c, l)).join(' | ')} |`);
  const cmd = Object.keys(TYPE_COMMANDS).map((t) => `| ${t} | ${LEVELS.map((l) => requiredCommands(t, l).join(', ') || '-').join(' | ')} |`);
  return [
    `| Check | What it verifies | ${LEVELS.join(' | ')} |`,
    `|---|---|${LEVELS.map(() => '---').join('|')}|`,
    ...rows,
    '',
    `| Project type | ${LEVELS.map((l) => `commands at ${l}`).join(' | ')} |`,
    `|---|${LEVELS.map(() => '---').join('|')}|`,
    ...cmd,
  ].join('\n');
}
