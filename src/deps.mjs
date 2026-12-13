// Online dependency assessment. Kept apart from `gdk check` so that check stays offline and
// deterministic. The package manager's own cooldown setting is the real control; this is the
// independent verification of it, and the place where a human or agent looks before adding code.
import { cooldownDays } from './manifest.mjs';
import { git, read, today } from './util.mjs';

const UA = 'gui-dev-kit (dependency age check)';
const DAY = 86400000;

async function getJson(url, fetcher) {
  const res = await fetcher(url, { headers: { 'user-agent': UA, accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const ageDays = (iso, now) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);

/** Facts about one package version from its registry. `version` may be null (latest). */
export async function fetchFacts(ecosystem, name, version, { fetcher = fetch, now = Date.now() } = {}) {
  if (ecosystem === 'npm') {
    const doc = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2F')}`, fetcher);
    if (!doc) return { found: false, name, version };
    const v = version ?? doc['dist-tags']?.latest;
    const meta = doc.versions?.[v];
    if (!meta) return { found: false, name, version: v };
    let downloads = null;
    try {
      downloads = (await getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`, fetcher))?.downloads ?? null;
    } catch {
      /* popularity is a hint only */
    }
    const s = meta.scripts ?? {};
    return {
      found: true,
      name,
      version: v,
      versionAge: ageDays(doc.time?.[v], now),
      packageAge: ageDays(doc.time?.created, now),
      installScripts: Boolean(meta.hasInstallScript || s.preinstall || s.install || s.postinstall),
      deprecated: Boolean(meta.deprecated),
      provenance: Boolean(meta.dist?.attestations),
      weeklyDownloads: downloads,
    };
  }
  if (ecosystem === 'pypi') {
    const doc = await getJson(`https://pypi.org/pypi/${name}/json`, fetcher);
    if (!doc) return { found: false, name, version };
    const v = version ?? doc.info?.version;
    const files = doc.releases?.[v];
    if (!files?.length) return { found: false, name, version: v };
    const times = (list) => list.map((x) => x.upload_time_iso_8601).filter(Boolean).sort();
    const first = times(Object.values(doc.releases).flat())[0];
    return {
      found: true,
      name,
      version: v,
      versionAge: ageDays(times(files)[0], now),
      packageAge: ageDays(first, now),
      installScripts: files.every((x) => x.packagetype === 'sdist'), // sdist-only means arbitrary build code at install
      deprecated: files.every((x) => x.yanked),
      provenance: null,
      weeklyDownloads: null,
    };
  }
  throw new Error(`unsupported ecosystem "${ecosystem}" (supported: npm, pypi)`);
}

export const activeException = (manifest, name, version) => (manifest.dependencies?.exceptions ?? []).find((e) => e.name === name && e.version === version && e.expires >= today());

/** Turns facts into a verdict. Only the cooldown blocks; everything else is a signal for a human. */
export function judge(facts, manifest) {
  const min = cooldownDays(manifest);
  const signals = [];
  if (!facts.found) return { verdict: 'block', signals: [`${facts.name}${facts.version ? `@${facts.version}` : ''} does not exist on the registry - check the spelling; a misspelt name is how typosquatting works`] };
  let verdict = 'ok';
  if (facts.versionAge === null) {
    verdict = 'block';
    signals.push('the registry gives no publish date for this version, so its age cannot be verified');
  } else if (facts.versionAge < min) {
    const ex = activeException(manifest, facts.name, facts.version);
    if (ex) signals.push(`released ${facts.versionAge} day(s) ago, inside the ${min}-day cooldown - allowed by exception until ${ex.expires}: ${ex.reason}`);
    else {
      verdict = 'block';
      signals.push(`released ${facts.versionAge} day(s) ago; the cooldown is ${min} days. Use an older version, wait, or - for a security fix - record an expiring entry in gdk.json dependencies.exceptions`);
    }
  }
  const warn = (msg) => {
    signals.push(msg);
    if (verdict === 'ok') verdict = 'review';
  };
  if (facts.packageAge !== null && facts.packageAge < 90) warn(`the package itself is only ${facts.packageAge} day(s) old - confirm it is the one you mean and who publishes it`);
  if (facts.weeklyDownloads !== null && facts.weeklyDownloads < 1000) warn(`low adoption (${facts.weeklyDownloads} downloads last week) - compare the name against the well-known package you may have intended`);
  if (facts.installScripts) warn('runs code at install time (install script or source-only build) - read it before allowing it to run');
  if (facts.deprecated) warn('this version is deprecated or yanked by its publisher');
  return { verdict, signals };
}

/** name@version pairs from the lockfiles we can read. */
export function lockedPackages(lockName, text) {
  const out = new Map();
  const add = (eco, name, version) => name && version && out.set(`${eco}:${name}@${version}`, { ecosystem: eco, name, version });
  if (!text) return out;
  if (lockName === 'package-lock.json') {
    let lock = {};
    try {
      lock = JSON.parse(text);
    } catch {
      return out;
    }
    for (const [p, info] of Object.entries(lock.packages ?? {})) {
      const i = p.lastIndexOf('node_modules/');
      if (i === -1 || info.link || !info.version || /^(?:git|file:)/.test(info.resolved ?? '')) continue;
      add('npm', info.name ?? p.slice(i + 13), info.version);
    }
  } else if (lockName === 'pnpm-lock.yaml') {
    for (const m of text.matchAll(/^ {2}'?\/?((?:@[^/\s']+\/)?[^@\s'/]+)@(\d[^:'\s(]*)'?:/gm)) add('npm', m[1], m[2]);
  } else if (lockName === 'yarn.lock') {
    for (const m of text.matchAll(/^"?((?:@[^/\s"]+\/)?[^@\s"]+)@[^\n]*:\n\s+version:?\s+"?([^"\s]+)"?/gm)) add('npm', m[1], m[2]);
  } else if (lockName === 'uv.lock' || lockName === 'poetry.lock') {
    for (const m of text.matchAll(/\[\[package\]\]\s*\nname\s*=\s*"([^"]+)"\s*\nversion\s*=\s*"([^"]+)"(?:\s*\nsource\s*=\s*\{([^}]*)\})?/g)) {
      if (!/\b(?:editable|virtual|path|directory)\b/.test(m[3] ?? '')) add('pypi', m[1], m[2]);
    }
  } else if (/requirements.*\.txt$/.test(lockName)) {
    for (const m of text.matchAll(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*==\s*([^\s;#\\]+)/gm)) add('pypi', m[1], m[2]);
  }
  return out;
}

export const AUDITABLE = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'uv.lock', 'poetry.lock', 'requirements.txt'];

/** Versions present now that were not present at `since` (or all of them when since is null). */
export function changedPackages(root, since) {
  const out = new Map();
  for (const lock of AUDITABLE) {
    const now = lockedPackages(lock, read(root, lock));
    if (!now.size) continue;
    const before = since ? lockedPackages(lock, git(root, ['show', `${since}:${lock}`])) : new Map();
    for (const [k, v] of now) if (!before.has(k)) out.set(k, v);
  }
  return [...out.values()];
}

/** Audits packages with bounded concurrency. Returns [{pkg, verdict, signals}] for blocked ones plus errors. */
export async function audit(packages, manifest, { fetcher = fetch, now = Date.now(), concurrency = 8 } = {}) {
  const blocked = [];
  const errors = [];
  const queue = [...packages];
  const min = cooldownDays(manifest);
  async function worker() {
    for (let pkg = queue.shift(); pkg; pkg = queue.shift()) {
      try {
        const facts = await fetchFacts(pkg.ecosystem, pkg.name, pkg.version, { fetcher, now });
        // In a lockfile audit only age blocks: the other signals belong to the moment of choosing a dependency.
        if (!facts.found) errors.push(`${pkg.name}@${pkg.version}: not found on the public ${pkg.ecosystem} registry (private package? add its host to dependencies.registries and waive, or check for dependency confusion)`);
        else if (facts.versionAge !== null && facts.versionAge < min && !activeException(manifest, pkg.name, pkg.version)) blocked.push({ pkg, age: facts.versionAge });
      } catch (e) {
        errors.push(`${pkg.name}@${pkg.version}: ${e.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { blocked, errors };
}
