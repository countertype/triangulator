// node docs/scripts/figures.mjs [--check]
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import triangulate from '../../js/src/index.js';
import cdt from '../../js/src/cdt.js';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const labels = JSON.parse(read('labels.json'));
const glyph = read('e.svg').match(/<path d="([^"]+)"/)[1];
const ink = '#18213c', blue = '#294bd6', red = '#d64019', paper = '#faf9f5', pale = '#eaeefb';
const shades = ['#b5c6ff','#d2ddff','#94adff','#c1cfff','#dce4ff','#a6baff'];
const width = 720, mid = width / 2;
const svg = [], figures = new Map();
const n = x => +x.toFixed(2);
const xy = ([x, y]) => `${n(x)} ${n(y)}`;
const place = (points, x, y, scale) => points.map(([u,v]) => [x + u*scale, y + v*scale]);
const square = (a, b) => [[a,a], [b,a], [b,b], [a,b]];

function draw(name, h, title, desc, render, w = width) {
    svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title desc">`,
        `<title id="title">${title}</title>`, `<desc id="desc">${desc}</desc>`,
        `<rect width="${w}" height="${h}" fill="${paper}"/>`, '<g stroke-linejoin="round" stroke-linecap="round">');
    render();
    svg.push('</g>', '</svg>', '');
    figures.set(name, svg.join('\n'));
    svg.length = 0;
}

function path(points, stroke = ink, weight = 2.6, fill = 'none', close = false) {
    const d = 'M' + points.map(xy).join('L') + (close ? 'Z' : '');
    svg.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${weight}" stroke-linejoin="round" stroke-linecap="round"/>`);
}

function polygon(points, fill, stroke, weight) {
    path(points, stroke, weight, fill, true);
}

function dot([x,y], r = 4, fill = ink, stroke = 'none', weight = 0) {
    svg.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${weight}"/>`);
}

function markers(points, r) {
    for (const p of points) dot(p, r);
}

// Centered Leman 72pt Regular outlines in 1000 units per em.
function label(x, y, text, size = 26, fill = ink) {
    const scale = size / 1000;
    svg.push(`<g fill="${fill}" aria-label="${text}" transform="translate(${xy([x, y + size*.354])}) scale(${scale} -${scale})">`);
    for (const [dx, dy, d] of labels[text]) svg.push(`<path transform="translate(${dx} ${dy})" d="${d}"/>`);
    svg.push('</g>');
}

function number(points, offsets) {
    offsets.forEach((offset, i) => {
        if (offset) label(points[i][0] + offset[0], points[i][1] + offset[1], i, 25);
    });
}

function arrow(x, y) {
    svg.push(`<path d="M${x-12.25} ${y}h24.5m-7.5-7.5 7.5 7.5-7.5 7.5" fill="none" stroke="${ink}" stroke-width="2.2"/>`);
}

function direction(a, b, size = 8, fraction = .52, color = ink) {
    const dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx, dy);
    const x = a[0]+dx*fraction, y = a[1]+dy*fraction, u = size*dx/length, v = size*dy/length;
    polygon([[x+u,y+v], [x-u-v*.72,y-v+u*.72], [x-u+v*.72,y-v-u*.72]], color, color, .5);
}

function mesh(points, holes = [], rule = 'nonzero', run = triangulate) {
    const result = run(points.flat(), holes, 2, rule);
    if (!result) throw Error('Illustration input failed triangulation');
    const {vertices, triangles} = result;
    const pairs = [], faces = [];
    for (let i = 0; i < vertices.length; i += 2) pairs.push([vertices[i], vertices[i+1]]);
    for (let i = 0; i < triangles.length; i += 3) faces.push(triangles.slice(i, i+3));
    return {points: pairs, faces};
}

function fillMesh(p, faces, weight = 2) {
    faces.forEach((face, i) => polygon(face.map(j => p[j]), shades[i % shades.length], blue, weight));
}

// Preserve each anchor and distribute the intermediate samples by arc length.
function sample(a, b, c, d) {
    function at(t) {
        const u = 1 - t;
        return a.map((x, i) => u**3*x + 3*u*u*t*b[i] + 3*u*t*t*c[i] + t**3*d[i]);
    }
    const segments = 2048, spacing = 26, lengths = [0];
    let prev = a;
    for (let i = 1; i <= segments; i++) {
        const p = at(i / segments);
        lengths.push(lengths[i-1] + Math.hypot(p[0]-prev[0], p[1]-prev[1]));
        prev = p;
    }
    const steps = Math.ceil(lengths.at(-1) / spacing);
    for (let i = 1, j = 1; i < steps; i++) {
        const target = lengths.at(-1) * i / steps;
        while (lengths[j] < target) j++;
        const fraction = (target - lengths[j-1]) / (lengths[j] - lengths[j-1]);
        letter.push(at((j - 1 + fraction) / segments));
    }
}

const anchors = [], handles = [], letter = [];
const incoming = new Map(), outgoing = new Map();
// Only the commands in e.svg. A smooth cubic reflects the previous control.
let control;
for (const segment of glyph.slice(0, -1).match(/[A-Za-z][^A-Za-z]*/g)) {
    const op = segment[0], args = segment.match(/-?\d+/g).map(Number);
    const a = anchors.at(-1) ?? [0, 0];
    const relative = (x, y) => [a[0] + x, a[1] + y];
    const end = relative(op === 'v' ? 0 : args.at(-2), args.at(-1));
    if (op === 'c' || op === 's') {
        const b = op === 'c' ? relative(args[0], args[1]) : a.map((v, i) => 2*v - control[i]);
        control = relative(args.at(-4), args.at(-3));
        outgoing.set(a, b);
        incoming.set(end, control);
        handles.push([a, b], [end, control]);
        sample(a, b, control, end);
    } else if (!['M','v','l'].includes(op)) throw Error('Unsupported glyph command: ' + op);
    anchors.push(end);
    letter.push(end);
}
letter.push(anchors[0]);

const rules = ['nonzero', 'evenodd'];
const letters = rules.map(rule => mesh(letter, [], rule));

function letterMesh({points, faces}, x, y, scale, hero = false) {
    const p = place(points, x, y, scale);
    const counts = new Map();
    const stride = points.length;
    faces.forEach((face, i) => {
        polygon(face.map(j => p[j]), shades[i % (hero ? shades.length : 4)], 'none', 0);
        for (let j = 0; j < 3; j++) {
            const a = face[j], b = face[(j+1)%3];
            const edge = Math.min(a,b)*stride + Math.max(a,b);
            counts.set(edge, (counts.get(edge) ?? 0) + 1);
        }
    });
    // A boundary edge occurs once. Interior edges have two incident triangles.
    const edges = [...counts.keys()].sort((a,b) => a-b);
    const lines = list => list.map(e => `M${xy(p[Math.floor(e/stride)])}L${xy(p[e%stride])}`).join('');
    const inside = lines(hero ? edges.filter(e => counts.get(e) === 2) : edges);
    const boundary = lines(edges.filter(e => counts.get(e) === 1));
    const cap = hero ? ' stroke-linecap="round"' : '';
    svg.push(`<path d="${inside}" stroke="${blue}"${cap} stroke-width="${hero ? 1.35 : 1.05}" fill="none"/>`,
        `<path d="${boundary}" stroke="${ink}" stroke-linecap="round" stroke-width="${hero ? 2.2 : 1.7}" fill="none"/>`);
}

// At a straight segment the neighboring anchor supplies the tangent.
function smooth(i) {
    const a = anchors[i], [x,y] = a;
    const [px,py] = incoming.get(a) ?? anchors.at(i-1);
    const [qx,qy] = outgoing.get(a) ?? anchors[(i+1) % anchors.length];
    const ux = x-px, uy = y-py, vx = qx-x, vy = qy-y;
    return ux*vy === uy*vx && ux*vx + uy*vy > 0;
}

function hero() {
    const left = 69, top = 34, pitch = 353, scale = .42;
    const transform = i => `translate(${left+i*pitch} ${top}) scale(${scale})`;
    svg.push(`<path transform="${transform(0)}" d="${glyph}" fill="${pale}" stroke="${ink}" stroke-width="5"/>`,
        `<g transform="${transform(0)}">`);
    const lines = handles.map(([a,b]) => `M${xy(a)}L${xy(b)}`).join('');
    svg.push(`<path d="${lines}" fill="none" stroke="#6b83d6" stroke-width="3.2"/>`,
        `<g fill="${ink}" stroke="${paper}" stroke-width="2.5">`);
    for (const [i, [x,y]] of anchors.entries()) {
        svg.push(smooth(i)
            ? `<circle cx="${x}" cy="${y}" r="10"/>`
            : `<rect x="${x-10}" y="${y-10}" width="20" height="20"/>`);
    }
    svg.push('</g>', `<g fill="#6784df" stroke="${paper}" stroke-width="2.5">`);
    for (const [[u,v],[x,y]] of handles) {
        const size = Math.hypot(u-x, v-y) < 10 ? 'r="5" stroke-width="1.8"' : 'r="7.5"';
        svg.push(`<circle cx="${x}" cy="${y}" ${size}/>`);
    }
    svg.push('</g>', '</g>');
    arrow(mid, 149);
    letterMesh(letters[0], left + pitch, top, scale, true);
    arrow(mid + pitch, 149);
    svg.push(`<path transform="${transform(2)}" d="${glyph}" fill="#000"/>`);
}

function winding() {
    const scale = .357, top = 26, pitch = width / 3;
    for (const [i, title] of ['Outline', 'Nonzero', 'Even-odd'].entries()) {
        const x = 23 + i*pitch;
        function outline(fill, rule, stroke = 'none', weight = 0) {
            svg.push(`<path transform="translate(${x} ${top}) scale(${scale})" d="${glyph}" fill="${fill}" fill-rule="${rule}" stroke="${stroke}" stroke-width="${weight}"/>`);
        }
        if (!i) {
            outline('#ff8355', 'nonzero');
            outline('#e3eaff', 'evenodd', ink, 4);
            // Trace the two overlaps at the crossbar of the e.
            const [start, bottom, tip] = anchors;
            const [lower, upper, , join, end] = anchors.slice(-5);
            const at = points => place(points, x, top, scale);
            for (const segment of [[start,bottom], [lower,upper], [join,end],
                [end,[join[0],start[1]]], [[upper[0],start[1]],start]]) path(at(segment), red, 2.2);
            for (const segment of [[bottom,tip], [end,start]]) direction(...at(segment), 6.8);
        } else {
            outline('#c6d4ff', rules[i-1]);
            letterMesh(letters[i-1], x, top, scale);
        }
        label(x+97, 248, title, 28);
    }
}

function bowTie() {
    const {points, faces} = mesh([[0,0], [4,4], [0,4], [4,0]]);
    const y = 139;
    for (const [i,x] of [94,445].entries()) {
        const p = place(points, x, 48, 45.5);
        if (i === 0) {
            polygon(p.slice(0,4));
            for (let k = 0; k < 4; k++) direction(p[k], p[(k+1)%4], 8, k%2 ? .5 : .28);
        } else {
            fillMesh(p, faces);
            for (const [a,b] of [[0,1],[2,3],[0,3],[2,1]]) path([p[a],p[b]]);
            dot(p[4], 8, red, paper, 2);
            label(p[4][0]+26, y, 4, 28, red);
        }
        markers(p.slice(0,4), 4.8);
        number(p, [[-20,-7],[20,7],[-20,7],[20,-7]]);
    }
    arrow(mid, y);
}

function squares(nested) {
    const rings = nested ? [square(0,10),square(2,8),square(4,6)] : [square(0,4),square(2,6)];
    const [left,top,pitch,side,baseline] = nested ? [28,30,240,184,245] : [45,32,238,153,223];
    const input = rings.flat(), scale = side / Math.max(...input.flat());
    for (const [i,title] of ['Contours','Nonzero','Even-odd'].entries()) {
        const x = left + i*pitch;
        const {points, faces} = mesh(input, rings.slice(1).map((_,j) => 4*(j+1)), rules[i-1]);
        const p = place(points, x, top, scale);
        if (!i) {
            for (let j = 0; j < input.length; j += 4) {
                polygon(p.slice(j,j+4));
                if (nested) for (const k of [j,j+2]) direction(p[k], p[k+1], 7.2);
            }
            if (!nested) for (const j of [0,3,5,6]) direction(p[j], p[j%4 === 3 ? j-3 : j+1], 9);
        } else {
            fillMesh(p, faces, nested ? 1.75 : 2);
            if (nested) {
                for (const ring of rings.slice(0, i === 1 ? 1 : rings.length)) {
                    const q = place(ring, x, top, scale);
                    polygon(q);
                    markers(q, 3.4);
                }
            } else {
                // The two L shapes share the crossings. In the union the inner corners vanish.
                const [a,b,c,d,e,f,g,h] = p;
                const [upper, lower] = p.slice(input.length).sort((a,b) => a[1]-b[1]);
                if (i === 1) {
                    polygon([a,b,upper,f,g,h,lower,d]);
                    markers([a,b,d,f,g,h], 3.8);
                } else {
                    polygon([a,b,upper,e,lower,d]);
                    polygon([upper,f,g,h,lower,c]);
                    markers(p.slice(0,input.length), 3.8);
                }
                for (const pt of [upper,lower]) dot(pt, 5, red, paper, 1.4);
            }
        }
        label(x + side/2, baseline, title, 28);
    }
}

function hole() {
    const outer = square(0,10), inner = square(2,8).map(([x,y]) => [y,x]);
    const {points,faces} = mesh([...outer,...inner],[outer.length]);
    for (const [i,x] of [87,437].entries()) {
        const p = place(points, x, 44, 19.5);
        if (i) fillMesh(p, faces);
        for (const ring of [p.slice(0,4),p.slice(4)]) {
            polygon(ring);
            if (!i) ring.forEach((a,j) => direction(a, ring[(j+1)%4]));
        }
        if (!i) {
            number(p, [[-19,-6],[19,-6],[19,6],[-19,6],null,[18,-18],[-18,-18],[-18,18]]);
            label(p[4][0]+18, p[4][1]+18, 4, 26, red);
        }
        markers(p);
        dot(p[4], 6, red, paper, 1.4);
    }
    arrow(mid, 143);
}

const notch = mesh([[0,0],[6,0],[6,5],[4,5],[4,2],[2,2],[2,5],[0,5]]);
const [right,bottom] = notch.points[2], [far,depth] = notch.points[4], [near] = notch.points[5];
const spans = row => row <= depth ? [[0,right]] : [[0,near],[far,right]];

function scanline() {
    const top = 53, unit = 38;
    for (const [x,row] of [[70,depth-1],[423,depth+1]]) {
        const p = place(notch.points, x, top, unit);
        const horizontal = (a,b,j) => place([[a,j],[b,j]], x, top, unit);
        polygon(p,pale);
        for (let i = 1; i < right; i++) {
            const end = i >= near && i <= far ? depth : bottom;
            path(place([[i,0],[i,end]], x, top, unit), '#d0daf3', 1);
        }
        for (let j = 1; j < bottom; j++) {
            for (const [a,b] of spans(j)) path(horizontal(a,b,j), '#d0daf3', 1);
        }
        polygon(p);
        markers(p);
        number(p, [[-16,-15],[16,-15],[16,16],[0,20],[12,19],[-12,19],[0,20],[-16,16]]);
        const y = top + row*unit;
        for (let dx = -36; dx <= right*unit+36; dx += 12) path([[x+dx,y],[x+dx+5,y]], red, 1.6);
        for (const [a,b] of spans(row)) {
            const ends = horizontal(a,b,row);
            path(ends, red, 5);
            for (const pt of ends) dot(pt, 5.8, red, paper, 1.5);
        }
    }
    arrow(mid, top + unit*bottom/2 + 1);
}

function steps() {
    const {points,faces} = notch;
    const order = [...points.keys()].sort((a,b) => points[a][1]-points[b][1] || points[a][0]-points[b][0]);
    const columns = 3, pitch = 238, scale = 28.5;
    faces.forEach((face, k) => {
        const next = order[k+2], col = k % columns;
        if (!face.includes(next)) throw Error('Update the notch walkthrough for the new triangle order');
        const x = 36 + pitch*col, y = 30 + 201*Math.floor(k/columns);
        const p = place(points,x,y,scale);
        polygon(p, '#ffffff', '#adb5ce', 2);
        fillMesh(p, faces.slice(0,k), 1.8);
        polygon(face.map(i => p[i]), '#ffac83', red, 2.2);
        p.forEach((pt,i) => {
            if (i !== next) dot(pt, 3.1, order.indexOf(i) < k+2 ? ink : '#adb5ce');
        });
        dot(p[next], 15, red, paper, 1.5);
        label(...p[next], next, 22, '#ffffff');
        if (col < columns-1) {
            const cx = x + Math.round((right*scale+pitch)/2), cy = y + Math.round(bottom*scale/2);
            path([[cx-10.5,cy],[cx+10.5,cy]], ink, 2.2);
            path([[cx+.5,cy-9],[cx+10.5,cy],[cx+.5,cy+9]], ink, 2.2);
        }
    });
}

function fans() {
    const one = [[0,0],[6,0],[6,5],[3,2],[0,5]];
    const two = [[0,0],[3,1],[6,0],[7,3],[6,6],[3,5],[0,6],[-1,3]];
    for (const [input,x,y,scale] of [[one,56,42,38],[two,451,44,31.5]]) {
        const p = place(input, x, y, scale);
        const {faces} = mesh(input);
        fillMesh(p, faces);
        polygon(p);
        markers(p);
        // Each fan begins its triangles with the hinge.
        const hinges = new Set(faces.map(face => face[0]));
        if (hinges.size === 2) {
            const left = new Set(faces.filter(f => f[0] === faces[0][0]).flat());
            const right = new Set(faces.filter(f => f[0] !== faces[0][0]).flat());
            path([...left].filter(i => right.has(i)).sort().map(i => p[i]), ink, 3.4);
        }
        for (const i of hinges) dot(p[i], 7, red, paper, 1.7);
    }
}

function diagonal() {
    const quad = [[0,0],[6,0],[4,4],[0,1]];
    const scale = 39, y = 121;
    for (const [run,x] of [[triangulate,59],[cdt,429]]) {
        const p = place(quad,x,y,scale);
        const {faces} = mesh(quad, [], 'nonzero', run);
        if (run === triangulate) {
            // The first edge is horizontal, so its perpendicular bisector is vertical.
            const [[ax,ay],[bx],[cx,cy]] = p, u = (bx-ax)/2;
            const v = ((cx-ax)*(cx-bx) + (cy-ay)**2) / (2*(cy-ay));
            dot([ax+u,ay+v], n(Math.hypot(u,v)), '#e5ebff', blue, 1.8);
        }
        fillMesh(p, faces);
        polygon(p);
        path(faces[0].filter(i => faces[1].includes(i)).map(i => p[i]), red, 3.6);
        markers(p);
        number(p, [[-18,-10],[19,-9],[13,17],[-21,7]]);
        if (run === triangulate) dot(p[3], 4.8, red, paper, '1.0');
    }
    arrow(mid,166);
}

function corner() {
    const turns = [[[54,133],[151,53],[303,172]], [[54,47],[151,142],[303,172]]];
    for (const [i,points] of turns.entries()) {
        const [a,b,v] = place(points,i*mid,0,1);
        if (!i) {
            polygon([a,b,v], shades[1], 'none', 0);
            path([a,v], blue, 4);
        }
        path([a,b,v], ink, 3);
        markers([a,b], 5);
        dot(v, 7, red, paper, 1.5);
        label(a[0]-18, a[1], 'a', 30);
        label(b[0], b[1]+(i ? 26 : -26), 'b', 28);
        label(v[0]+18, v[1]+6, 'v', 30, red);
    }
}

function turns() {
    const radius = 102;
    for (const [step,x] of [[1,181],[2,539]]) {
        const p = Array.from({length: 5}, (_, i) => {
            const angle = i*2*Math.PI/5 - Math.PI/2;
            return [x+radius*Math.cos(angle), 134+radius*Math.sin(angle)];
        });
        for (const rising of [false,true]) {
            const color = rising ? red : ink;
            for (let i = 0; i < p.length; i++) {
                const a = p[i*step % p.length], b = p[(i+1)*step % p.length];
                if ((n(a[1]) > n(b[1])) !== rising) continue;
                if (rising) path([a,b], paper, 8);
                path([a,b], color, rising ? 3.5 : 2.5);
                direction(a, b, 8, step === 1 ? .5 : .22, color);
            }
        }
        markers(p,5);
    }
}

draw('bow-tie', 278, 'A crossing becomes a vertex',
    'The contour visits 0, 1, 2, 3. The two output triangles share a new vertex, 4, at (2, 2).', bowTie);
draw('corner', 228, 'Cut or keep the corner',
    'The new point v extends the right end of the chain. At left, cutting off b leaves the diagonal a to v. At right the chain bends inward and keeps b.', corner);
draw('fans', 274, 'One fan and two fans',
    'At left all triangles meet at the inward corner. At right a diagonal splits the polygon into two fans, each with its own center.', fans);
draw('flip', 340, 'Flipping a diagonal',
    'Vertex 3 falls inside the circle through 0, 1 and 2. The Delaunay triangulation replaces diagonal 0–2 with 1–3.', diagonal);
draw('hole', 285, 'A square with a hole',
    'The outline begins at 0 and the oppositely wound hole begins at 4. Eight triangles surround the hole.', hole);
draw('letter-e', 298, 'Triangulating a lowercase e',
    'The outline of a lowercase e, its default nonzero triangulation and the solid black letter. Squares mark corners, dark circles mark smooth joins and smaller blue circles mark off-curve points.', hero, 1073);
draw('nested', 278, 'An island inside a hole',
    'Three clockwise squares. Nonzero fills the whole square. Even-odd leaves the middle band empty and fills the island in the center.', () => squares(true));
draw('overlap', 264, 'Overlapping squares',
    'Both outlines run clockwise. Nonzero fills the overlap once. Even-odd leaves the overlap empty.', () => squares(false));
draw('scanline', 307, 'One interval becomes two',
    'At y = 1 the scanline spans the whole width. At y = 3 the notch splits it into two pieces. Numbers label input vertices.', scanline);
draw('six-triangles', 414, 'Six steps through the notch',
    'Read left to right across each row. Orange marks the new triangle and its numbered vertex. Blue triangles were cut on earlier steps.', steps);
draw('turns', 248, 'One rising run or two',
    'Following the outline of the pentagon gives one run of rising edges. Visiting every second corner produces two separate runs in the star.', turns);
draw('winding', 282, 'One outline, two triangulations',
    'The crossbar of this e overlaps the bowl. Nonzero triangles span the overlap. Even-odd leaves a slit on the left and a triangular gap on the right.', winding);

const check = process.argv.includes('--check');
const output = new URL('../figures/', import.meta.url);
if (!check) mkdirSync(output, {recursive: true});
for (const [name, content] of figures) {
    const file = new URL(name + '.svg', output);
    if (!check) writeFileSync(file, content);
    else if (!existsSync(file) || readFileSync(file, 'utf8') !== content) {
        console.error('Outdated figure:', name);
        process.exitCode = 1;
    }
}
if (!process.exitCode) console.log(figures.size, check ? 'figures verified' : 'figures written');
