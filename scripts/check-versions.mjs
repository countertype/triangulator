// Check the selected versions against the public registries before the first upload.
// A partial release needs explicit recovery, never a blind retry.
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const stable = /^\d+\.\d+\.\d+$/;

async function check(url, name, version, versionsOf) {
    if (!stable.test(version)) throw Error(`Expected a stable version for ${name}`);
    const response = await fetch(url, {
        headers: {'User-Agent': 'triangulator-release (https://github.com/countertype/triangulator)'},
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw Error(`${url} returned ${response.status}`);
    const versions = versionsOf(await response.json()).filter(v => stable.test(v));
    const latest = versions.sort((a, b) => a.localeCompare(b, 'en', {numeric: true})).at(-1);
    if (!latest || version.localeCompare(latest, 'en', {numeric: true}) <= 0) {
        throw Error(`${name} ${version} must be newer than ${latest ?? 'an unknown registry version'}`);
    }
    console.log(`${name} ${latest} → ${version}`);
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--js-ts')) throw Error('Expected --js-ts or no arguments');
const jsTsOnly = args.length === 1;
const lock = JSON.parse(read('package-lock.json'));
for (const dir of jsTsOnly ? ['js', 'ts'] : ['js', 'ts', 'wasm']) {
    const {name, version} = JSON.parse(read(dir + '/package.json'));
    if (version !== lock.packages[dir].version) throw Error(`Stale lockfile for ${name}`);
    await check('https://registry.npmjs.org/' + name, 'npm/' + name, version, data => Object.keys(data.versions));
}

if (!jsTsOnly) {
    const version = read('rust/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1];
    await check('https://crates.io/api/v1/crates/triangulator', 'crates.io/triangulator', version,
        data => data.versions.map(v => v.num));
}
