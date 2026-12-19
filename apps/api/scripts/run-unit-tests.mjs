// Cross-platform unit test runner: `npm run test:unit` must not rely on the shell expanding
// `tests/unit/*.test.ts` (cmd.exe on Windows does not expand globs, and Node 20 does not either).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const unitDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tests/unit');
const files = readdirSync(unitDir).filter((name) => name.endsWith('.test.ts')).sort().map((name) => path.join(unitDir, name));
if (files.length === 0) {
  console.error(`No unit tests found in ${unitDir}`);
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
