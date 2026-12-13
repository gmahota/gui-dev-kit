// Syntax-checks every module. The kit has no dependencies, so it has no linter either;
// correctness is carried by the test suite.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const files = ['bin', 'src', 'kit/runtime', 'scripts', 'test'].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`));
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
console.log(`syntax ok: ${files.length} files`);
