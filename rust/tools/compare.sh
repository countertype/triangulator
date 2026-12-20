#!/bin/sh
# Compare two source trees without linking either one's dev dependencies
# Usage: sh rust/tools/compare.sh path/to/previous/src/lib.rs
set -eu
case "${1:?pass the previous src/lib.rs}" in
    /*) previous=$1 ;;
    *) previous=$PWD/$1 ;;
esac
cd "$(dirname "$0")/.."
out=${CARGO_TARGET_DIR:-target}/compare
mkdir -p "$out"
rustc --edition=2021 -O -Ccodegen-units=1 --crate-name previous --crate-type rlib "$previous" -o "$out/libprevious.rlib"
rustc --edition=2021 -O -Ccodegen-units=1 --crate-name current --crate-type rlib src/lib.rs -o "$out/libcurrent.rlib"
rustc --edition=2021 -O -Ccodegen-units=1 -Clto tools/compare.rs \
    --extern previous="$out/libprevious.rlib" --extern current="$out/libcurrent.rlib" -o "$out/compare"
"$out/compare"
