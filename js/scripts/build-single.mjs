// Build self-contained ES modules from the same sources as the JS package
import fs from 'node:fs';

const here = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, here), 'utf8').replaceAll('\r\n', '\n').trimEnd();
const {version} = JSON.parse(read('package.json'));
const license = read('LICENSE');

// Each sweep keeps its own scratch space. The short introductions replace
// the longer notes in the sources, which cover some of the same ground
const fan = section('fan', 'fan', [], `A single contour can admit a fan, or two fans separated by a diagonal.
Equal turn signs alone would also admit a star. Checking the order of
the rays from each fan center rules out triangles that fold back`);

const fixed = section('planar-fixed', 'fixed', ['SIZE', 'fixedOrder'], `The planar sweep visits vertices in (y, x) order. Each filled interval
on the scanline has a chain of unfinished edges above it. A new vertex
can cut several triangles from one end of the chain. Collinear vertices
stay on the chain so neighboring triangles share complete edges

For small inputs each chain fits in a fixed row of byte-sized indices.
If several vertices coincide, the next sweep takes their sorted order
and handles all edges at each point together`);

const planar = section('planar', 'planar', ['planarOrder', 'prepareOrder'], `The general planar sweep links the nodes of each chain. A split duplicates only
the pivot, so repeated splits around holes leave long chains in place.
A nearby edge in each vertical strip gives the search a starting point`);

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
    // The planar section supplies both imports inside the standalone module
    const source = implementation(read('src/' + file + '.js').replace(/^import (?:planar|\{prepareOrder\}) from '\.\/planar\.js';\n/m, ''));
    const local = /^export default function (\w+)/m.exec(source)[1];
    const body = source.replace(/^export default function/m, 'function').replace(/^export (const|function) /gm, '$1 ');
    if (/^(import|export)\b/m.test(body)) throw Error('Unexpected module syntax in ' + file);
    const returned = [local === name ? name : `${name}: ${local}`, ...others].join(', ');
    return `${comments(introduction)}
const {${[name, ...others].join(', ')}} = (() => {
${body.replace(/^(?=.)/gm, '    ')}

    return {${returned}};
})();`;
}

function build(file, entry, name, title, sections, note) {
    const source = read('src/' + entry + '.js').replace(/^import .*\n/gm, '');
    const declaration = source.indexOf('export function ' + name + '(');
    const start = source.lastIndexOf('/**', declaration);
    const end = 'export default ' + name + ';';
    const stop = source.indexOf(end);
    if (start < 0 || declaration < start || stop < declaration) throw Error('Missing public entry point in ' + entry);
    const helpers = implementation(source.slice(0, start)).replace(/^export function adaptive/m, 'function adaptive');
    const output = [
        `// triangulator ${version} · ${title}
// https://github.com/countertype/triangulator
// Generated from js/src by js/scripts/build-single.mjs
//
//     import ${name} from './${file}';
//     const mesh = ${name}([0, 0, 4, 4, 0, 4, 4, 0]);
//
// The two diagonals meet at (2, 2). Both triangles refer to vertex 4
// in mesh.vertices, just beyond the four input vertices`,
        ...sections,
        comments(note) + '\n' + helpers,
        source.slice(start, stop + end.length),
        '/*!\n' + license + '\n*/\n'
    ].join('\n\n');
    for (const dir of process.argv.includes('--update') ? ['dist/', '../single/'] : ['dist/']) {
        fs.mkdirSync(new URL(dir, here), {recursive: true});
        fs.writeFileSync(new URL(dir + file, here), output);
    }
    console.log(`${file}: ${output.split('\n').length - 1} lines, ${Buffer.byteLength(output)} bytes`);
}

build('triangulator.js', 'index', 'triangulate', 'Polygon triangulation', [fan, fixed, planar, crossing],
    'The total vertex count determines which planar sweep to try');

build('triangulator-cdt.js', 'cdt', 'cdt', 'Constrained Delaunay triangulation', [fixed, planar, crossing],
    `The edges bounding the fill are fixed. Each interior edge links two
triangles. Flipping their diagonal changes the opposite vertices of
only the four surrounding edges, so only those need another check.
Near a tie the in-circle test can fall back to exact arithmetic`);
