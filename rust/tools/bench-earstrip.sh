#!/bin/sh
# Time earstrip (C++, https://github.com/GLMap/earstrip) on tiles.bin and then run the lean benchmark, which
# shows its times next to the others. earstrip's header is fetched into target/, not kept in this repository
#
#     tools/bench-earstrip.sh [runs]
set -e
cd "$(dirname "$0")/.."
runs=${1:-25}
mkdir -p target/earstrip
[ -f target/earstrip/earstrip.hpp ] || curl -sSfL -o target/earstrip/earstrip.hpp https://raw.githubusercontent.com/GLMap/earstrip/main/include/earstrip.hpp
${CXX:-c++} -std=c++17 -O3 -DNDEBUG -I target/earstrip -o target/earstrip/bench tools/earstrip-bench.cpp
[ -f tiles.bin ] || node ../fixtures/export-cases.mjs
target/earstrip/bench tiles.bin "$runs" target/earstrip/times.tsv
cargo run --release --quiet --example bench_lean "$runs"
