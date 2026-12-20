// Both packages use the same Node adapter. Its relative import selects the local implementation
import {copyFileSync} from 'node:fs';
for (const file of ['batch.js', 'batch-worker.js', 'batch.d.ts']) {
    copyFileSync(new URL('../../js/src/' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
}
