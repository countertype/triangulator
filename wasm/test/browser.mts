import {createTriangulator} from 'triangulator-wasm/loader';

for (const binary of ['/triangulator.wasm', '/triangulator-cdt.wasm']) {
    const module = await WebAssembly.compileStreaming(fetch(binary));
    const run = createTriangulator(module);
    run([0, 0, 1, 0, 0, 1]);
}
