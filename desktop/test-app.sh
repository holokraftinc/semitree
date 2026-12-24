#!/usr/bin/env bash
# Runs the self-test build twice (a first launch and a restart) against a fresh data folder, then checks what it left on disk.
# Usage: desktop/test-app.sh <program> <folder for reports>. On Linux, run it under xvfb-run and dbus-run-session.
set -euo pipefail
app=$1
out=$(mkdir -p "$2" && cd "$2" && pwd)
export HOME="$out/home"
rm -rf "$HOME" "$out"/report-*.json
mkdir -p "$HOME" "$out/folder/tb" && rm -f "$out"/folder/*.v
unset XDG_DATA_HOME XDG_CONFIG_HOME XDG_CACHE_HOME
printf 'module blinky(input clk, output reg led);\r\n  always @(posedge clk) led <= ~led;\r\nendmodule\r\n' > "$out/folder/blinky.v"
printf 'module blinky_tb; reg clk = 0; wire led; blinky dut(clk, led); initial #10 $finish; endmodule\n' > "$out/folder/tb/blinky_tb.v"
printf '\xff\xfe' > "$out/folder/notes.txt"
export SEMITREE_SELF_TEST_FOLDER="$out/folder"
export SEMITREE_SELF_TEST_SCRIPT="$(cd "$(dirname "$0")" && pwd)/self-test/driver.js"
failed=0
for phase in first second; do
  SEMITREE_SELF_TEST=$phase SEMITREE_SELF_TEST_REPORT="$out/report-$phase.json" "$app" > "$out/app-$phase.log" 2>&1 && code=0 || code=$?
  node -e '
    const [file, code, phase] = process.argv.slice(1);
    let r;
    try { r = JSON.parse(require("fs").readFileSync(file, "utf8")); } catch { console.log(`  ✗ ${phase}: no report (exit code ${code})`); process.exit(1); }
    for (const s of r.results) console.log(`  ${s.ok ? "✓" : "✗"} ${s.name}${s.note ? ` (${s.note})` : ""}`);
    for (const e of r.errors) console.log(`  ✗ page error: ${e}`);
    console.log(`${r.passed}/${r.total} on the ${phase} launch, exit code ${code}`);
    process.exit(r.passed === r.total && !r.errors.length && code === "0" ? 0 : 1);
  ' "$out/report-$phase.json" "$code" "$phase" || failed=1
done
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; failed=1; fi; }
check "saving wrote to the opened folder" 'grep -q "written in place" "$out/folder/blinky.v"'
check "its Windows line endings were kept" 'grep -q $'"'"'\r'"'"' "$out/folder/blinky.v"'
check "a file it can't hold was left alone" '[ "$(wc -c < "$out/folder/notes.txt")" -eq 2 ]'
check "nothing else was left in the folder" '[ -z "$(find "$out/folder" -name "*.tmp")" ]'
exit $failed
