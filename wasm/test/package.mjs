// Exercise the packed artifact in a separate project with no workspace links
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'triangulator-wasm-'));
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
function npm(cwd, ...args) {
    const bin = process.env.npm_execpath;
    return execFileSync(bin ? process.execPath : 'npm', [
        ...(bin ? [bin] : []), ...args, '--offline', '--ignore-scripts', '--workspaces=false'
    ], {cwd, encoding: 'utf8'});
}

try {
    // The test script already built both profiles. Package exactly the files just tested
    const [pkg] = JSON.parse(npm(root, 'pack', '--json', '--pack-destination', dir));
    assert.equal(pkg.name, 'triangulator-wasm');
    assert.deepEqual(pkg.files.map(f => f.path).sort(), [
        'LICENSE', 'README.md', 'dist/triangulator.compact.js', 'dist/triangulator.compact.wasm',
        'dist/triangulator.js', 'dist/triangulator.wasm', 'embedded.d.ts', 'index.d.ts', 'index.js', 'package.json'
    ]);
    writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
    npm(dir, 'install', '--no-audit', '--no-fund', '--no-save', join(dir, pkg.filename));
    for (const file of ['consumer.mjs', 'types.mts', 'browser.mts']) {
        copyFileSync(new URL(file, import.meta.url), join(dir, file));
    }
    const run = args => execFileSync(process.execPath, args, {cwd: dir, stdio: 'inherit'});
    run(['consumer.mjs']);
    const flags = [tsc, '--strict', '--noEmit', '--target', 'ES2022'];
    run([...flags, '--module', 'NodeNext', '--lib', 'ES2022', 'types.mts']);
    run([...flags, '--module', 'ESNext', '--moduleResolution', 'bundler', '--lib', 'ES2022,DOM', 'types.mts', 'browser.mts']);
    console.log(pkg.filename, pkg.size, 'bytes, runtime and declarations verified');
} finally {
    rmSync(dir, {recursive: true, force: true});
}
