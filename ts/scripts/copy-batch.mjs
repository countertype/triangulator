// The worker adapter is shared JavaScript, so tsc has no implementation
// from which to emit its declaration. Both packages use the same one
import {copyFileSync} from 'node:fs';

const typesOnly = process.argv.includes('--types-only');
const out = new URL(typesOnly ? '../../js/dist/types/' : '../dist/', import.meta.url);
copyFileSync(new URL('../src/batch.d.ts', import.meta.url), new URL('batch.d.ts', out));

if (!typesOnly) {
    // Relative imports in the adapter select the compiled TypeScript implementation
    for (const file of ['batch.js', 'batch-worker.js']) {
        copyFileSync(new URL('../../js/src/' + file, import.meta.url), new URL(file, out));
    }
}
