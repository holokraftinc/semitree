#!/usr/bin/env bash
# Chip Lab Phase 8: offline layout pictures for the starter templates.
#
# For each template that has a config in scripts/layouts/configs/<id>.json, this
#   1. selects the template's RTL (content/chip-lab/templates/<id>/design.v),
#   2. runs the full LibreLane "Classic" flow with the Sky130 PDK (synthesis, floorplan, placement, clock tree,
#      routing, GDS, DRC and LVS),
#   3. draws the layout pictures from the final GDS (scripts/layouts/render_layout.py) and copies the run's own
#      KLayout render,
#   4. writes public/chip-lab/layouts/<id>.svg and <id>-detail.png, content/chip-lab/templates/<id>/layout.json
#      and public/chip-lab/layouts/manifest.json (tool versions, PDK version, configs, checksums),
#   5. refuses to publish a picture whose run had DRC or LVS errors.
#
# It runs OFFLINE, by a person, when a template changes. The site never runs LibreLane, and never for a student's
# design. See scripts/layouts/README.md.
#
# Usage:
#   scripts/layouts/generate-layouts.sh              # every template with a config
#   scripts/layouts/generate-layouts.sh and-gate     # just these
#
# Environment:
#   LAYOUT_MODE       docker (default): runs everything inside ghcr.io/librelane/librelane:$LIBRELANE_VERSION.
#                     native: uses `librelane`, the EDA tools and a Python with KLayout's `pya` from your PATH
#                     (for example inside LibreLane's Nix shell).
#   LIBRELANE_VERSION 3.0.17 (the version these pictures were made with).
#   PDK_ROOT          where the Sky130 PDK lives or will be downloaded by ciel (default: ~/.ciel).
#   WORK_DIR          run directories (default: .layout-work, git-ignored). Large; safe to delete afterwards.
#   PYTHON            native mode: Python with `pya` (default: python3).
#   LIBRELANE_ARGS    extra arguments for librelane (native mode, e.g. --manual-pdk).
#   RENDER_ONLY=1     skip the flow and redraw the pictures from the runs already in WORK_DIR (after changing
#                     render_layout.py). The runs must be from the current design.v files.
set -euo pipefail

LIBRELANE_VERSION="${LIBRELANE_VERSION:-3.0.17}"
# Sky130 open_pdks commit pinned by LibreLane 3.0.17 (librelane/pdk_hashes.yaml).
SKY130_VERSION="${SKY130_VERSION:-8afc8346a57fe1ab7934ba5a6056ea8b43078e71}"
LAYOUT_MODE="${LAYOUT_MODE:-docker}"
PDK_ROOT="${PDK_ROOT:-$HOME/.ciel}"
PYTHON="${PYTHON:-python3}"
IMAGE="ghcr.io/librelane/librelane:${LIBRELANE_VERSION}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK_DIR="$(mkdir -p "${WORK_DIR:-$ROOT/.layout-work}" && cd "${WORK_DIR:-$ROOT/.layout-work}" && pwd)"
CONFIGS="$ROOT/scripts/layouts/configs"
CONTENT="$ROOT/content/chip-lab/templates"
OUT="$ROOT/public/chip-lab/layouts"
mkdir -p "$OUT" "$PDK_ROOT"

FLOW_LABEL="LibreLane ${LIBRELANE_VERSION} (Classic flow)"
PDK_LABEL="SkyWater Sky130 PDK, open_pdks ${SKY130_VERSION:0:7}, sky130_fd_sc_hd"

# Runs a command with the LibreLane tools available, in the run directory ($1).
in_flow_env() {
  local dir="$1"; shift
  if [[ "$LAYOUT_MODE" == docker ]]; then
    docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp \
      -v "$ROOT:$ROOT" -v "$WORK_DIR:$WORK_DIR" -v "$PDK_ROOT:$PDK_ROOT" -e PDK_ROOT="$PDK_ROOT" \
      -w "$dir" "$IMAGE" "$@"
  else
    (cd "$dir" && "$@")
  fi
}

if [[ "$LAYOUT_MODE" == docker ]]; then
  command -v docker >/dev/null || { echo "Docker is not installed. Install it, or use LAYOUT_MODE=native inside LibreLane's Nix shell." >&2; exit 1; }
  docker pull "$IMAGE"
fi

ids=("$@")
if [[ ${#ids[@]} -eq 0 ]]; then
  for c in "$CONFIGS"/*.json; do ids+=("$(basename "$c" .json)"); done
fi

for id in "${ids[@]}"; do
  cfg="$CONFIGS/$id.json"
  src="$CONTENT/$id/design.v"
  [[ -f "$cfg" && -f "$src" ]] || { echo "Skipping $id: needs $cfg and $src" >&2; continue; }
  top="$("$ROOT/scripts/layouts/json-get.sh" "$cfg" DESIGN_NAME)"
  clock="$("$ROOT/scripts/layouts/json-get.sh" "$cfg" CLOCK_PORT)"
  period="$("$ROOT/scripts/layouts/json-get.sh" "$cfg" CLOCK_PERIOD)"
  run="$WORK_DIR/$id"
  echo "=== $id ($top)"
  if [[ "${RENDER_ONLY:-}" == 1 ]]; then
    cmp -s "$src" "$run/design.v" || { echo "$id: the run in $run is not of the current design.v; run without RENDER_ONLY." >&2; exit 1; }
  else
  rm -rf "$run" && mkdir -p "$run"
  cp "$src" "$run/design.v"
  cp "$cfg" "$run/config.json"

  # 2. The physical-design flow. --run-tag keeps the path predictable.
  if [[ "$LAYOUT_MODE" == docker ]]; then
    in_flow_env "$run" librelane --pdk-root "$PDK_ROOT" --run-tag layout config.json > "$run/flow.log" 2>&1 || { tail -40 "$run/flow.log"; echo "LibreLane failed for $id (log: $run/flow.log)" >&2; exit 1; }
  else
    # shellcheck disable=SC2086
    in_flow_env "$run" librelane --pdk-root "$PDK_ROOT" ${LIBRELANE_ARGS:-} --run-tag layout config.json > "$run/flow.log" 2>&1 || { tail -40 "$run/flow.log"; echo "LibreLane failed for $id (log: $run/flow.log)" >&2; exit 1; }
  fi
  fi

  # 3 + 4. Pictures and numbers.
  clock_args=()
  [[ -n "$clock" && "$clock" != "null" ]] && clock_args=(--clock-period "$period")
  py="$PYTHON"; [[ "$LAYOUT_MODE" == docker ]] && py=python3
  in_flow_env "$run" "$py" "$ROOT/scripts/layouts/render_layout.py" --run "$run/runs/layout" --id "$id" --top "$top" \
    --out "$OUT" --json "$CONTENT/$id/layout.json" --flow "$FLOW_LABEL" --pdk "$PDK_LABEL" "${clock_args[@]}"

  # 5. Never publish a picture of a layout that failed its checks.
  drc="$("$ROOT/scripts/layouts/json-get.sh" "$CONTENT/$id/layout.json" drcErrors)"
  lvs="$("$ROOT/scripts/layouts/json-get.sh" "$CONTENT/$id/layout.json" lvsErrors)"
  if [[ "$drc" != 0 || "$lvs" != 0 ]]; then
    rm -f "$OUT/$id.svg" "$OUT/$id-detail.png" "$CONTENT/$id/layout.json"
    echo "$id: DRC errors $drc, LVS errors $lvs. Pictures not published; fix the config and run again." >&2
    exit 1
  fi
done

# Tool versions, as the flow environment reports them.
versions="$WORK_DIR/versions.txt"
{
  echo "librelane: $(in_flow_env "$WORK_DIR" librelane --version 2>/dev/null | head -1)"
  echo "openroad: $(in_flow_env "$WORK_DIR" openroad -version 2>/dev/null | head -1)"
  echo "yosys: $(in_flow_env "$WORK_DIR" yosys -V 2>/dev/null | head -1)"
  echo "magic: $(in_flow_env "$WORK_DIR" magic --version 2>/dev/null | head -1)"
  echo "klayout: $(in_flow_env "$WORK_DIR" klayout -v 2>/dev/null | head -1)"
  echo "netgen: $(in_flow_env "$WORK_DIR" sh -c 'echo quit | netgen -batch 2>&1 | grep -i "netgen.*[0-9]" | head -1' 2>/dev/null)"
  echo "pdk: sky130A open_pdks $SKY130_VERSION"
  echo "mode: $LAYOUT_MODE"
} > "$versions"
cat "$versions"

node "$ROOT/scripts/layouts/write-manifest.mjs" "$versions"
node "$ROOT/scripts/chip-lab/build-templates.mjs"
echo "Done. Review the pictures in public/chip-lab/layouts/ before committing."
