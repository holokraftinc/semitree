#!/usr/bin/env bash
# Reproducible build of the Icarus Verilog WebAssembly compiler used by the
# Chip Lab: ivlpp (preprocessor), ivl (compiler) and vvp (the simulator,
# with its system.vpi / v2005_math.vpi / v2009.vpi modules linked in).
#
# Source: Icarus Verilog (GPL-2.0-or-later) with the WebAssembly port by
# AlexMercer12138, pinned below and built unmodified. The only difference from
# that port's own release build is one make variable: it targets Node only, so
# we pass ENVIRONMENT=web,worker,node so the modules also load in a browser
# Web Worker.
#
# Needs: git, docker. Output: public/chip-lab/iverilog/<VERSION>/
# Run from the repo root:  bash scripts/chip-lab/iverilog-wasm/build.sh
set -euo pipefail

REPO_URL=https://github.com/AlexMercer12138/iverilog
REVISION=5b75ec9c4d4dfa9ad38017ec5f1a6643ff91ae9a
EMSDK_IMAGE=emscripten/emsdk:6.0.6@sha256:be96eff5810e42c632f3f8b795388a6b596e4fb21ec28b9e1fb1bc49bb3b1eef
TOOLCHAIN_IMAGE=semitree-iverilog-emsdk:6.0.6
VERSION=s20260301-wasm1
# At the next rebuild add -sSTACK_SIZE=8MB here and remove src/features/chip-lab/compiler/wasm-stack.ts.
WASM_FLAGS="-O3 -sENVIRONMENT=web,worker,node -sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2147483648 -sEXPORTED_RUNTIME_METHODS=[\"callMain\",\"FS\"]"

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
WORK=${IVL_WASM_WORKDIR:-$ROOT/.cache/iverilog-wasm}
OUT=$ROOT/public/chip-lab/iverilog/$VERSION

mkdir -p "$WORK"
[[ -d "$WORK/src/.git" ]] || git clone --quiet "$REPO_URL" "$WORK/src"
git -C "$WORK/src" fetch --quiet origin
git -C "$WORK/src" checkout --quiet --force --detach "$REVISION"
git -C "$WORK/src" clean -qfdx

docker build --quiet --build-arg EMSDK_IMAGE="$EMSDK_IMAGE" -t "$TOOLCHAIN_IMAGE" -f "$WORK/src/wasm/Dockerfile" "$WORK/src/wasm" >/dev/null

docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e EM_CACHE=/src/build/emscripten-cache -e IVL_WASM_GIT_COMMIT="$REVISION" \
  -e WASM_FLAGS="$WASM_FLAGS" \
  -v "$WORK/src:/src" -w /src "$TOOLCHAIN_IMAGE" bash -euo pipefail -c '
    autoconf --force
    mkdir -p build/wasm-release && cd build/wasm-release
    STRIP=emstrip emconfigure ../../configure --enable-wasm \
      --host=wasm32-unknown-emscripten --build="$(sh ../../config.guess)"
    IVL_WASM_VERSION_OUTPUT="$PWD/version_tag.h" IVL_WASM_SOURCE_OUTPUT=/tmp/SOURCE.md \
      bash ../../wasm/generate-source.sh
    emmake make -j"$(nproc)" wasm-runtime WASM_FLAGS="$WASM_FLAGS"
  '

B=$WORK/src/build/wasm-release
rm -rf "$OUT" && mkdir -p "$OUT"
install -m 0644 "$B/ivlpp/ivlpp.mjs" "$B/ivlpp/ivlpp.wasm" "$B/ivl.mjs" "$B/ivl.wasm" "$B/vvp/vvp.mjs" "$B/vvp/vvp.wasm" "$OUT/"
install -m 0644 "$WORK/src/COPYING" "$OUT/COPYING.txt"
# Complete corresponding source (GPL-2.0 section 3), served next to the
# binaries. The regression suite (ivtest) is not used by the build.
git -C "$WORK/src" archive --format=tar.gz --prefix="iverilog-$VERSION/" \
  -o "$OUT/iverilog-$VERSION-source.tar.gz" "$REVISION" -- . ':!ivtest'
install -m 0644 "$HERE/build.sh" "$OUT/build.sh.txt"
cat > "$OUT/SOURCE.txt" <<TXT
Icarus Verilog (snapshot $VERSION), compiled to WebAssembly for the Semitree Chip Lab.

Licence: GNU General Public License, version 2 or (at your option) any later
version. See COPYING.txt. No warranty.

Complete corresponding source: iverilog-$VERSION-source.tar.gz in this folder
(the tree below without its test suite; it includes the wasm/ build files).
  Upstream:          https://github.com/steveicarus/iverilog
  WebAssembly port:  $REPO_URL
  Revision:          $REVISION (built unmodified)
  Toolchain:         $EMSDK_IMAGE
  Extra make flag:   WASM_FLAGS=$WASM_FLAGS
Build script: build.sh.txt in this folder.
TXT
(cd "$OUT" && sha256sum *.wasm *.mjs *.tar.gz > SHA256SUMS.txt)
ls -la "$OUT"
