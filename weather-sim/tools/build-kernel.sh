#!/bin/sh
# Compiles tools/kernel.c into ../globe-kernel.js. Needs clang and wasm-ld (LLVM 14 or newer). Not needed to play.
set -e
cd "$(dirname "$0")"
out=$(mktemp)
clang --target=wasm32 -O3 -msimd128 -ffp-contract=off -nostdlib -fno-builtin -Wl,--no-entry,--import-memory,--strip-all,-z,stack-size=8192 -o "$out" kernel.c
{ printf '/* Generated from tools/kernel.c by tools/build-kernel.sh. */\n(typeof self !== "undefined" ? self : globalThis).GLOBE_KERNEL = "'; base64 < "$out" | tr -d '\n'; printf '";\n'; } > ../globe-kernel.js
rm "$out"
ls -l ../globe-kernel.js
