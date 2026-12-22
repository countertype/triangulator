# Releasing triangulator

Use the repository root. The npm workspaces and the Rust crate have independent versions. The private root and the Rust crate under `wasm/` are build infrastructure.

## Prepare a release

1. Update the affected package versions in `js/package.json`, `ts/package.json`, `wasm/package.json` and `rust/Cargo.toml`. Refresh the workspace entries in `package-lock.json` and write the release notes in [CHANGELOG.md](CHANGELOG.md).
2. Install Node 22.12 or newer and stable Rust. Run `rustup target add wasm32-unknown-unknown`, `npm ci`, `npm run build` and `npm run build:wasm`. Review changes to `js/src/precise.js` and the generated modules in `standalone/` with their sources.
3. Run `npm run test:all` and the [sweep benchmarks](benchmarks/README.md#sweep-order). Commit the generated files with the release and merge the reviewed branch.

## Publish JavaScript and TypeScript only

Use a clean checkout of the merged commit with npm authentication and any required second factor. The scoped check verifies both versions, runs the web tests and previews both packages. It leaves the Rust and WASM versions alone.

```sh
git switch main &&
git pull --ff-only origin main &&
npm ci &&
npm run release:check:js-ts &&
npm publish -w js --access public &&
npm publish -w ts --access public
```

If one upload succeeds and another fails, follow the recovery instructions below.

## Publish all four packages

Use a clean checkout of the merged commit. Confirm that npm and Cargo are authenticated for the public registries. Have your npm second factor available.

```sh
git switch main &&
git pull --ff-only origin main &&
npm ci &&
npm run release:check &&
cargo publish --manifest-path rust/Cargo.toml &&
npm publish -w js --access public &&
npm publish -w ts --access public &&
npm publish -w wasm --access public
```

The check reads npm and crates.io version lists, runs all suites, previews the npm archives and runs Cargo's publish dry run. It does not upload a package. The publish commands stop at the first error. Each npm package builds its distributable files during packing.

If an upload fails, check the registry before retrying. A published version may already be visible even if the command timed out. From the same commit, run only the remaining publish commands. The version check intentionally rejects previously published versions.

```sh
npm view triangulator version &&
npm view triangulator-ts version &&
npm view triangulator-wasm version &&
cargo search triangulator --limit 1
```
