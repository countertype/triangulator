// Build self-contained ES modules from the same sources as the JS package
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {build as bundle} from 'rolldown';
import ts from 'typescript';

const here = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, here), 'utf8').replaceAll('\r\n', '\n').trimEnd();
const {version} = JSON.parse(read('package.json'));
const copyright = read('LICENSE').match(/^Copyright .+$/m)[0];

// Author the exact scheduler once. Keep a checked-in ES module so that
// direct imports and the packaged library have no compiler dependency.
const printer = ts.createPrinter({preserveSourceNewlines: true});
let generated;
ts.transpileModule(read('../ts/src/precise.ts'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext},
    transformers: {after: [() => file => {
        generated = '// Generated from ts/src/precise.ts by js/scripts/build-single.mjs\n' + printer.printFile(file);
        return file;
    }]}
});
if (process.argv.includes('--update')) {
    fs.writeFileSync(new URL('src/precise.js', here), generated);
} else if (read('src/precise.js') !== generated.trimEnd()) {
    throw Error('Run npm run build -w js to refresh src/precise.js');
}

// Each sweep keeps its own scratch space. The short introductions replace
// the longer notes in the sources, which cover some of the same ground
const fan = section('fan', 'fan', [], `A single contour can admit a fan, or two fans separated by a diagonal.
With strict turns of one sign, one run of rising edges establishes
convexity. A fan from an inward corner must span less than one turn`);

const planar = section('planar', 'planar', ['planarOrder', 'outputBuffer'], `The planar sweep visits vertices in (y, x) order. Each filled interval
on the scanline has a chain of unfinished edges above it. A new vertex
can cut several triangles from one end of the chain. Collinear vertices
stay on the chain so neighboring triangles share complete edges

Small inputs pack coordinate offsets or a height prefix with the vertex
index. Original coordinates resolve ties. Shared points and
large inputs use linked chains so splitting a region moves only its pivot`);

const precise = section('precise', 'precise', [], 'Exact event ordering for ambiguous crossings');

const crossing = section('crossing', 'crossing', [], `When two edges become neighbors, the sweep checks for a crossing.
The next event is the earliest queued crossing or input vertex.
Edges meeting at one point share a vertex. A change in fill across
an edge makes it part of the boundary

An intersection can round slightly off its line. Each edge piece keeps
the original endpoints for later orientation tests`);

// Keep inline notes beside the data they describe. Only the public entry
// points need API documentation in a standalone file
function implementation(source) {
    return source
        .replace(/^[ \t]*\/\/.*\n/gm, '')
        .replace(/^[ \t]*\/\*\*[^\n]*?\*\/[ \t]*\n/gm, '')
        .replace(/^[ \t]*\/\*\*\n(?:[ \t]*\*.*\n)*?[ \t]*\*\/\n/gm, '')
        .replace(/\/\*\* @type .*?\*\/ /g, '')
        .replace(/\n{3,}/g, '\n\n').trim();
}

function comments(text) {
    return text.split('\n').map(line => line ? '// ' + line : '//').join('\n');
}

function section(file, name, others, introduction) {
    // The crossing sweep borrows the order prepared by the planar section
    let source = implementation(read('src/' + file + '.js')
        .replace(/^import precise, \{queue\} from '\.\/precise\.js';\n/m, '')
        .replace(/^import \{prepareOrder, outputBuffer\} from '\.\/planar\.js';\n/m, ''));
    // Both standalone entry points run planar first. Direct crossing
    // tests in the packages also support preparing an order from scratch.
    if (file === 'planar') {
        const direct = /\nexport function prepareOrder\([^)]*\) \{\n(?:    .*\n)*\}$/;
        if (!direct.test(source)) throw Error('Unexpected direct crossing helper');
        source = source.replace(direct, '').trimEnd().replace(/, orderSmall}/g, '}');
    }
    if (file === 'crossing') {
        source = source.replace('order = prepareOrder(data, dim, n);\n    if (!order) return null;', 'return null;')
            .replace(/^export const why = \{.*\};\n/m, '')
            .replace(/^ +why\.reason = '';( why\.leftover = why\.widened = 0;)?\n/gm, '')
            .replace(/\{\s+why\.(?:reason = '[^']*'|widened\+\+|leftover\+\+);\s+return (false|null);\s+\}/g, 'return $1;')
            .replace(/\n{3,}/g, '\n\n');
        if (/\b(?:why|prepareOrder)\b/.test(source)) throw Error('Unrecognized internal crossing hook');
    }
    const local = /^export default function (\w+)/m.exec(source)[1];
    const body = source.replace(/^export default function/m, 'function').replace(/^export (const|function) /gm, '$1 ');
    if (/^(import|export)\b/m.test(body)) throw Error('Unexpected module syntax in ' + file);
    if (file === 'fan' || file === 'precise') return comments(introduction) + '\n' + body;
    const returned = [local === name ? name : `${name}: ${local}`, ...others].join(', ');
    return `${comments(introduction)}
const {${[name, ...others].join(', ')}} = (() => {
${body.replace(/^(?=.)/gm, '    ')}

    return {${returned}};
})();`;
}

async function build(file, entry, name, title, sections, note = '') {
    const source = read('src/' + entry + '.js').replace(/^import .*\n/gm, '');
    const declaration = source.indexOf('export function ' + name + '(');
    const start = source.lastIndexOf('/**', declaration);
    const end = 'export default ' + name + ';';
    const stop = source.indexOf(end);
    if (start < 0 || declaration < start || stop < declaration) throw Error('Missing public entry point in ' + entry);
    const helpers = implementation(source.slice(0, start));
    const example = entry === 'indices'
        ? `const indices = ${name}([0, 0, 4, 0, 4, 4, 0, 4]);`
        : `const mesh = ${name}([0, 0, 4, 4, 0, 4, 4, 0]);
//
// The two diagonals meet at (2, 2). Both triangles refer to vertex 4
// in mesh.vertices, just beyond the four input vertices`;
    const output = [
        `// triangulator ${version} | ${title}
// https://github.com/countertype/triangulator
// Generated from js/src by js/scripts/build-single.mjs
// MIT license (see LICENSE). ${copyright}
//
//     import ${name} from './${file}';
//     ${example}`,
        ...sections,
        ...(helpers ? [comments(note) + '\n' + helpers] : []),
        source.slice(start, stop + end.length)
    ].join('\n\n') + '\n';
    write(file, output);

    // Minify each standalone module separately so neither needs a shared chunk.
    const {output: [chunk]} = await bundle({
        input: fileURLToPath(new URL('dist/' + file, here)),
        platform: 'neutral',
        write: false,
        output: {
            format: 'esm',
            minify: true,
            banner: `/*! triangulator ${version} | MIT license (see LICENSE). ${copyright} */`
        }
    });
    write(file.replace(/\.js$/, '.min.js'), chunk.code);
}

function write(file, output) {
    for (const dir of process.argv.includes('--update') ? ['dist/', '../standalone/'] : ['dist/']) {
        fs.mkdirSync(new URL(dir, here), {recursive: true});
        fs.writeFileSync(new URL(dir + file, here), output);
    }
    console.log(`${file}: ${Buffer.byteLength(output)} bytes, ${gzipSync(output).length} gzipped`);
}

// Only the CDT bundle supplies adjacency. Remove its hooks from the
// ordinary sweep, including the per-corner check in the cutting loop.
function withoutAdjacency(source) {
    const plain = source
        .replace(/^ *(?:let links = null|links = adjacency|const diagonal = links \? links\.split\(\) : -1);\n/gm, '')
        .replace(/^ *if \(links\) (?:incoming = )?links\.[^;]+;\n/gm, '')
        .replaceAll('links ? v0 : ', '')
        .replaceAll(' && !adjacency', '')
        .replace(/, (?:adjacency(?: = null)?|incoming|diagonal)(?=[,)])/g, '');
    if (/\b(?:adjacency|links|diagonal|incoming)\b/.test(plain)) throw Error('Unrecognized planar adjacency hook');
    return plain;
}

const plain = withoutAdjacency(planar);
await build('triangulator.js', 'index', 'triangulate', 'Polygon triangulation', [fan, plain, precise, crossing]);
await build('triangulator-indices.js', 'indices', 'triangulateIndices', 'Index-only triangulation', [fan, plain]);

await build('triangulator-cdt.js', 'cdt', 'cdt', 'Constrained Delaunay triangulation', [planar, precise, crossing],
    `The edges bounding the fill are fixed. Each interior edge links two
triangles. Flipping their diagonal changes the opposite vertices of
only the four surrounding edges, so only those need another check.
Near a tie the in-circle test can fall back to exact arithmetic`);
