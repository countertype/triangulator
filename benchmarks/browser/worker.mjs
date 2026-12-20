import {createRunner} from './runner.mjs';

const response = await fetch(new URL('../../fixtures/earcut/tiles-fixture.bin', import.meta.url));
if (!response.ok) throw Error('Could not load the tile fixture');
const runner = createRunner(new Uint8Array(await response.arrayBuffer()));
self.onmessage = ({data}) => {
    for (const message of runner.steps(data)) postMessage(message);
};
postMessage({type: 'ready', counts: runner.counts});
