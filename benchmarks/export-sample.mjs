// Use the same polygons and ordering in the native and V8 comparisons
import {mkdirSync, writeFileSync} from 'node:fs';
import {readTilesFixture} from '../fixtures/index.mjs';
import {groupTiles, sample} from './sample.mjs';

const tiles = readTilesFixture();
const ids = new Map(tiles.map((tile, i) => [tile, i]));
const groups = Object.values(groupTiles(tiles)).map(group => sample(group).map(d => ids.get(d)));
const dir = new URL('../rust/target/', import.meta.url);
mkdirSync(dir, {recursive:true});
writeFileSync(new URL('sample.txt', dir), groups.map(g => g.join(' ')).join('\n') + '\n');
