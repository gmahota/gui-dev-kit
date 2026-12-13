// Computes the files a project should have, from its manifest alone. Pure: no writes.
import fs from 'node:fs';
import path from 'node:path';
import { COMMAND_SLOTS, cooldownDays, detectNodePackageManager } from './manifest.mjs';
import { requiredDocs } from './policy.mjs';
import { KIT_ROOT, KIT_VERSION, atLeast, exists, fill } from './util.mjs';

export const KIT_REPO = 'gmahota/gui-dev-kit';
const tpl = (rel) => fs.readFileSync(path.join(KIT_ROOT, 'kit', rel), 'utf8');

// Pinned by commit; the tag is a comment for humans and update bots. Verified with `git ls-remote`.
export const ACTIONS = {
  checkout: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  setupNode: 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
  setupPython: 'actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0',
  setupUv: 'astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951 # v10.4.2',
  dependencyReview: 'actions/dependency-review-action@bbc44d14a204704ccc493733616cd1e93a0321ec # v5.0.1',
  gitleaks: 'gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e # v3.0.0',
  osvScanner: 'google/osv-scanner-action/osv-scanner-action@32d3cd482bdadfb38b186c0ad1b031902d55d932 # v2.7.1',
  zizmor: 'zizmorcore/zizmor-action@1b4550e929643b8b26a62303c6bd64814271a4f1 # v0.9.2',
  sbom: 'anchore/sbom-action@dfcb83b97731532d72be422cbc51ee64adb6fd56 # v0.24.4',
};

const HEADER = '# Managed by gui-dev-kit: generated from gdk.json. Edit gdk.json and run "gdk sync"; do not edit by hand.';
const kitRef = (m) => m.kit.ref || `v${m.kit.version}`;
const gdk = 'node .gdk-kit/bin/gdk.mjs';

const METHOD = {
  experimental: '- Keep it light: no task file is required at this level. Write down anything worth keeping with `gdk new learning`.',
  mvp: '- Non-trivial work starts from a task with acceptance criteria (`gdk new task "<title>"`). Plan before editing. A choice that is costly to reverse becomes an ADR (`gdk new adr`).',
  production:
    '- Features start from a spec (`gdk new spec` / `gdk new prd`), broken into tasks with acceptance criteria (`gdk new task`). Plan before editing. A choice that is costly to reverse becomes an ADR (`gdk new adr`).\n- A task is done only when every criterion is checked with evidence and a different reviewer is recorded in it.',
};

export function agentsBlock(m) {
  const declared = COMMAND_SLOTS.filter((s) => typeof m.commands?.[s] === 'string');
  const commands = declared.length ? `- \`gdk verify\` runs, in order: ${declared.map((s) => `${s} (\`${m.commands[s]}\`)`).join(', ')}.` : '- No quality commands are declared yet in `gdk.json`; add them as soon as the project has code to check.';
  return fill(tpl('templates/agents-block.md'), {
    kitVersion: KIT_VERSION,
    name: m.project.name,
    type: m.project.type,
    level: m.project.level,
    constitutionUrl: `https://github.com/${KIT_REPO}/blob/${kitRef(m)}/docs/constitution.md`,
    commands,
    cooldown: cooldownDays(m),
    protected: (m.protected ?? []).map((p) => `\`${p}\``).join(', ') || '(none declared)',
    method: METHOD[atLeast(m.project.level, 'production') ? 'production' : m.project.level],
  }).trim();
}

function setupSteps(root, m) {
  const steps = [`      - uses: ${ACTIONS.setupNode}\n        with:\n          ${exists(root, '.nvmrc') ? 'node-version-file: .nvmrc' : 'node-version: 24'}`];
  if (m.ecosystems.includes('python')) {
    steps.push(
      exists(root, 'uv.lock') || !exists(root, 'requirements.txt')
        ? `      - uses: ${ACTIONS.setupUv}`
        : `      - uses: ${ACTIONS.setupPython}\n        with:\n          python-version: '3.x'`,
    );
  }
  return steps.join('\n');
}

const kitCheckout = (m) => `      - name: Fetch gui-dev-kit at the pinned version
        uses: ${ACTIONS.checkout}
        with:
          repository: ${KIT_REPO}
          ref: ${kitRef(m)}
          path: .gdk-kit
          persist-credentials: false`;

export function ciWorkflow(root, m) {
  const audit = atLeast(m.project.level, 'mvp')
    ? `
      - name: New dependency versions respect the cooldown
        if: github.event_name == 'pull_request'
        env:
          BASE_REF: \${{ github.base_ref }}
        run: ${gdk} deps audit --since "origin/$BASE_REF"`
    : '';
  return `${HEADER}
name: ci

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

concurrency:
  group: ci-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          fetch-depth: 0
          persist-credentials: false
${kitCheckout(m)}
${setupSteps(root, m)}
      - name: Project rules (${m.project.level})
        run: ${gdk} check${audit}
      - name: Quality commands
        run: ${gdk} verify --install
`;
}

export function securityWorkflow(root, m) {
  const prod = atLeast(m.project.level, 'production');
  const jobs = [
    `  secrets:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: ${ACTIONS.gitleaks}
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GITLEAKS_ENABLE_COMMENTS: 'false'
          GITLEAKS_ENABLE_UPLOAD_ARTIFACT: 'false'`,
    `  vulnerabilities:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          persist-credentials: false
      - uses: ${ACTIONS.osvScanner}
        with:
          scan-args: |-
            --recursive
            ./`,
  ];
  if (m.ci?.dependencyReview !== false)
    jobs.push(`  dependency-review:
    # Needs a public repository, or GitHub code security on a private one. Otherwise set "ci": {"dependencyReview": false} in gdk.json.
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          persist-credentials: false
      - uses: ${ACTIONS.dependencyReview}
        with:
          fail-on-severity: ${prod ? 'moderate' : 'high'}`);
  if (prod)
    jobs.push(
      `  workflows:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          persist-credentials: false
      - uses: ${ACTIONS.zizmor}
        with:
          advanced-security: false`,
      `  sbom:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          persist-credentials: false
      - uses: ${ACTIONS.sbom}
        with:
          format: cyclonedx-json
          output-file: sbom.cdx.json
          artifact-name: sbom.cdx.json
          upload-release-assets: false`,
    );
  return `${HEADER}
name: security

on:
  push:
    branches: [main]
  pull_request:
  schedule:
    - cron: '17 5 * * 1'

permissions:
  contents: read

jobs:
${jobs.join('\n\n')}
`;
}

const DEPENDABOT_ECOSYSTEM = { node: 'npm', python: 'pip', go: 'gomod', rust: 'cargo' };

export function dependabot(root, m) {
  const days = cooldownDays(m);
  const entry = (eco) => `  - package-ecosystem: ${eco}
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: ${days}
    groups:
      minor-and-patch:
        update-types: [minor, patch]`;
  const ecos = ['github-actions', ...m.ecosystems.map((e) => (e === 'python' && exists(root, 'uv.lock') ? 'uv' : DEPENDABOT_ECOSYSTEM[e])).filter(Boolean)];
  return `# Version updates wait out the cooldown; security updates are not delayed.\nversion: 2\nupdates:\n${ecos.map(entry).join('\n')}\n`;
}

const GITIGNORE = `# Secrets: never commit real values. Commit .env.example with names only.
.env
.env.*
!.env.example
*.pem
*.key

# Kit checkout used by CI
.gdk-kit/
`;

const CLAUDE_SETTINGS = `${JSON.stringify(
  {
    permissions: { deny: ['Read(./.env)', 'Read(./.env.*)'] },
    hooks: {
      PreToolUse: [{ matcher: 'Bash|Read|Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.gdk/guard.mjs" hook', timeout: 10 }] }],
    },
  },
  null,
  2,
)}\n`;

const PRE_COMMIT = `#!/bin/sh
# Managed by gui-dev-kit. Enabled with: git config core.hooksPath .gdk/hooks
exec node .gdk/guard.mjs staged
`;

/** Every file the kit wants in this project: [{path, mode, content, seed?}] */
export function desiredFiles(root, m) {
  const level = m.project.level;
  const has = (mod) => m.modules.includes(mod);
  const vars = { name: m.project.name };
  const out = [
    { path: '.gdk/guard.mjs', mode: 'managed', content: tpl('runtime/guard.mjs') },
    { path: '.gdk/hooks/pre-commit', mode: 'managed', content: PRE_COMMIT },
    { path: '.gitattributes', mode: 'seeded', content: '* text=auto eol=lf\n' },
    { path: '.gitignore', mode: 'seeded', content: GITIGNORE },
  ];

  if (has('agents')) {
    out.push(
      { path: 'AGENTS.md', mode: 'block', content: agentsBlock(m), seed: `# ${m.project.name}\n\n<!-- Project-specific notes for contributors and agents go here: what the project is, how it is laid out, conventions that are not obvious from the code. Keep it short. -->\n\n` },
      { path: 'CLAUDE.md', mode: 'managed', content: '@AGENTS.md\n' },
      { path: '.claude/settings.json', mode: 'seeded', content: CLAUDE_SETTINGS },
    );
  }

  if (has('governance')) {
    if (atLeast(level, 'mvp')) out.push({ path: 'docs/registers/debt.md', mode: 'seeded', content: tpl('templates/docs/debt.md') });
    for (const doc of requiredDocs(level)) out.push({ path: doc, mode: 'seeded', content: fill(tpl(`templates/docs/${path.basename(doc)}`), vars) });
  }

  if (has('supply-chain') && m.ecosystems.includes('node') && detectNodePackageManager(root) === 'npm') {
    const days = cooldownDays(m);
    out.push({ path: '.npmrc', mode: 'seeded', content: `# Refuse releases younger than ${days} days (npm 11.10+). Exceptions: gdk.json dependencies.exceptions.\nmin-release-age=${days}\n# Dependency install scripts do not run. Rebuild the ones you trust: npm rebuild <pkg>\nignore-scripts=true\n` });
  }

  if (has('ci-github')) {
    out.push({ path: '.github/workflows/ci.yml', mode: 'managed', content: ciWorkflow(root, m) }, { path: '.github/dependabot.yml', mode: 'seeded', content: dependabot(root, m) });
    if (atLeast(level, 'mvp')) out.push({ path: '.github/workflows/security.yml', mode: 'managed', content: securityWorkflow(root, m) });
  }
  return out;
}
