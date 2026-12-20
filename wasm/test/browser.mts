import {createTriangulator} from 'triangulator-wasm/loader';

const response = await fetch('/triangulator.wasm');
const module = await WebAssembly.compileStreaming(response);
const run = createTriangulator(module);
run([0, 0, 1, 0, 0, 1]);
