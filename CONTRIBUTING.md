# Building and testing

Run commands from the repository root. Use Node.js 22.12 or newer for the npm workspaces and stable Rust for native and WebAssembly builds

## JavaScript and TypeScript

```sh
npm ci
npm run build
npm test
```

JavaScript runs directly from `js/src/index.js`. The build writes TypeScript declarations and compiles `ts/src/` to `ts/dist/` with source maps. Tests compare JS and TS meshes under both fill rules on the [shared fixtures](fixtures/README.md)

Edit the exact crossing scheduler in `ts/src/precise.ts`. Run `npm run build -w js` to regenerate `js/src/precise.js` and the [standalone modules](standalone/README.md). The build uses Rolldown for minification. Commit generated files with the source changes

To test one package, run `npm test -w js` or `npm test -w ts`. The JS tests check standalone files byte for byte

## Rust

```sh
cargo test --manifest-path rust/Cargo.toml
```

The crate tests need no Node setup. Run `npm run test:rust` to export the fixtures and run the additional area and simplicity checks. To run the two checks individually from `rust/`, use a debug build so bounds checks stay enabled

```sh
node ../fixtures/export-cases.mjs
cargo run --example check        # areas with and without CDT under both rules
cargo run --example check_ring   # simplicity and area on two million rings
```

## WebAssembly

Edit the Rust sources or `wasm/index.js`, then run the following after `npm ci`

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
npm run test:wasm
```

The build writes separate standard and CDT modules and binaries to `wasm/dist/` and refreshes both WASM modules in `standalone/`. Rust toolchains can produce different binaries, so the tests compare meshes. They also install the packed module in a temporary project to check imports and declarations

Run `npm run test:all` for all four implementations. See [benchmarks](benchmarks/README.md#command-line) for timing commands

## Illustrations

```sh
node docs/scripts/figures.mjs          # regenerate the SVGs in docs/figures
node docs/scripts/figures.mjs --check  # verify without writing
```

The [script](docs/scripts/figures.mjs) calls the JS implementation directly. It reads the [letter outline](docs/scripts/e.svg) and [outlined Leman labels](docs/scripts/labels.json). Only Node is required

## Packaging

```sh
npm pack -w js
npm pack -w ts
npm pack -w wasm
cargo package --manifest-path rust/Cargo.toml
```

The root is private. Each command builds one distribution without publishing it. See the [release checklist](RELEASING.md) for version checks and publishing commands
