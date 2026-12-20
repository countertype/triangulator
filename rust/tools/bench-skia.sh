#!/bin/sh
# CPU triangulation only, using the pinned Skia release for Apple Silicon
# From rust/: sh tools/bench-skia.sh [odd number of measured passes]
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)-$(uname -m)" != Darwin-arm64 ]; then
    echo "This prebuilt Skia library requires macOS on arm64" >&2
    exit 1
fi

dir="$PWD/target/skia"
out="${CARGO_TARGET_DIR:-target}/skia"
mkdir -p "$dir" "$out"
if [ ! -f "$dir/lib.zip" ]; then
    curl -fLsS https://github.com/aseprite/skia/releases/download/m124-08a5439a6b/Skia-macOS-Release-arm64.zip -o "$dir/lib.zip.tmp"
    mv "$dir/lib.zip.tmp" "$dir/lib.zip"
fi
if [ "$(openssl dgst -sha256 "$dir/lib.zip" | awk '{print $NF}')" != 22663000967fc2c3f1a78190082228474955de02ffd13a352b39a48b204dac9a ]; then
    echo "Unexpected Skia archive checksum in $dir/lib.zip" >&2
    exit 1
fi
unzip -oq "$dir/lib.zip" -d "$dir/sdk"
if [ ! -f "$dir/tiles.bin" ] || [ ! -f "$dir/cases.bin" ]; then
    node ../fixtures/export-cases.mjs 30000 --f32
fi

rustc --edition=2021 -O -Ccodegen-units=1 --crate-name triangulator --crate-type rlib \
    src/lib.rs -o "$out/libtriangulator.rlib"
"${CXX:-c++}" -std=c++17 -O3 -DNDEBUG -DSK_GANESH -I "$dir/sdk" \
    -c tools/skia/skia.cpp -o "$out/skia.o"
rustc --edition=2021 -O -Ccodegen-units=1 -Clto tools/skia/bench.rs \
    --extern triangulator="$out/libtriangulator.rlib" -Clink-arg="$out/skia.o" \
    -Lnative="$dir/sdk/out/Release-arm64" -lstatic=skia -lc++ \
    -lframework=CoreFoundation -lframework=CoreGraphics -lframework=CoreText \
    -lframework=Foundation -lframework=ImageIO -o "$out/bench"

"$out/bench" "${1:-15}"
