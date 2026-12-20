// A file:// document can have an opaque origin. Build a self-contained page
// with no worker URLs, module imports or fetches, even for the tile fixture
import {readFileSync, writeFileSync} from 'node:fs';
import {Script} from 'node:vm';
import '../../js/scripts/build-single.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');

// Keep each library's private scratch buffers scoped to its own module.
// All imports here are provided explicitly by the preceding sections
function section(file, bindings) {
    const source = read(file)
        .replace(/^import .* from .*;$/gm, '')
        .replace(/^export default triangulate;$/gm, '')
        .replace(/^export (?:default )?function /gm, 'function ');
    if (/^(?:import|export)\b/m.test(source)) throw Error('Unhandled module syntax in ' + file);
    return `const {${bindings}} = (() => {\n${source}\nreturn {${bindings}};\n})();`;
}

const code = [
    section('../../fixtures/earcut/earcut.js', 'earcut, flatten'),
    section('../../js/single/triangulator.js', 'triangulate'),
    section('../../fixtures/earcut/tiles-decode.js', 'decodeTilesFixture'),
    section('../../fixtures/areas.mjs', 'trianglesArea, filledArea'),
    section('../sample.mjs', 'groupTiles, polygonArea, sample'),
    section('./runner.mjs', 'createRunner')
].join('\n');
if (/<\/script/i.test(code)) throw Error('Unexpected script end tag in source');

const tiles = readFileSync(new URL('../../fixtures/earcut/tiles-fixture.bin', import.meta.url)).toString('base64');
const licenses = ['../../LICENSE', '../../fixtures/earcut/LICENSE'].map(read);
const template = read('./index.html');
const html = template.replace('<!-- licenses -->', () => '<!--\n' + licenses.join('\n') + '-->')
    .replace('<!-- fixture -->', () => '<script id="tiles" type="text/plain">' + tiles + '</script>')
    .replace(/^const createClient = .*;$/m, () => `${code}
const createClient = () => localRunner(() => {
    const raw = atob($('tiles').textContent);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return createRunner(bytes);
});`);

if (/new Worker\(|\bfetch\(|^import\s/m.test(html) || !html.includes('id="tiles"')) {
    throw Error('Offline page still depends on an external resource');
}
// Parse only. Packaging never starts the benchmark
new Script(html.split('<script type="module">')[1].split('</script>')[0]);
writeFileSync(new URL('../earcut-vs-triangulator.html', import.meta.url), html);
console.log('Open benchmarks/earcut-vs-triangulator.html in your browser.');
