#!/bin/sh
# Compiles kernel.c into ../globe-kernel.js and region-kernel.c into ../region-kernel.js.
# Needs clang and wasm-ld (LLVM 14 or newer). Not needed to play.
set -e
cd "$(dirname "$0")"
build() {
  out=$(mktemp)
  clang --target=wasm32 -O3 -msimd128 -ffp-contract=off -nostdlib -fno-builtin -Wl,--no-entry,--import-memory,--strip-all,-z,stack-size=8192 -o "$out" "$1.c"
  { printf '/* Generated from tools/%s.c by tools/build-kernel.sh. */\n(typeof self !== "undefined" ? self : globalThis).%s = "' "$1" "$3"; base64 < "$out" | tr -d '\n'; printf '";\n'; } > "../$2.js"
  rm "$out"
  ls -l "../$2.js"
}
build kernel globe-kernel GLOBE_KERNEL
build region-kernel region-kernel REGION_KERNEL
