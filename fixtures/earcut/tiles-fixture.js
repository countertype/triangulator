import {readFileSync} from 'fs';
import {decodeTilesFixture} from './tiles-decode.js';

// Reads tiles-fixture.bin and decodes it into polygons ready for earcut, each
// {vertices, holes, dimensions, z}; see tiles-decode.js for the format.
export function readTilesFixture() {
    return decodeTilesFixture(readFileSync(new URL('./tiles-fixture.bin', import.meta.url)));
}
