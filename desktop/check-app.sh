#!/usr/bin/env bash
# Checks the finished .app on a Mac: its signature and identity, that it starts, shows a window, has its menus, opens the
# folder dialog, and quits when asked. Usage: desktop/check-app.sh <Semitree Chip Lab.app> <folder for screenshots>
set -uo pipefail
# Full paths: `open -a` takes any other for an app's name.
app=$(cd "$1" && pwd) || exit 1
mkdir -p "$2"
out=$(cd "$2" && pwd)
failed=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; failed=1; fi; }
plist() { /usr/libexec/PlistBuddy -c "Print $1" "$app/Contents/Info.plist"; }
check "signature is intact" 'codesign --verify --deep --strict "$app"'
check "identity is in.semitree.chiplab" '[ "$(plist CFBundleIdentifier)" = in.semitree.chiplab ]'
check "no self-test code is in it" '! grep -aqE "SEMITREE_(SELF_)?TEST_" "$app/Contents/MacOS/semitree-chip-lab"'
program="$app/Contents/MacOS/semitree-chip-lab"
check "it is for this Mac's processor and no other ($(lipo -archs "$program"))" '[ "$(lipo -archs "$program")" = "$(uname -m)" ]'
others=$(find "$app" -type f ! -path "$program" -exec file {} + | grep Mach-O)
check "there is no other program or library in it" '[ -z "$others" ]'
needs=$(otool -L "$program" | tail -n +2 | awk '{print $1}' | grep -v -e '^/System/Library/' -e '^/usr/lib/')
check "it needs only what is part of macOS${needs:+, but also $needs}" '[ -z "$needs" ]'
echo "  version $(plist CFBundleShortVersionString), $(du -sh "$app" | cut -f1)"

open -n "$app"
sleep 8
pid=$(pgrep -x semitree-chip-lab)
check "it starts" '[ -n "$pid" ]'
screencapture -x "$out/window.png"
# System Events needs a permission that GitHub's Macs give and a person's Mac asks for.
events() { osascript -e "tell application \"System Events\" to tell process \"semitree-chip-lab\" to $1" 2>&1; }
menus=$(events 'get name of menu bar items of menu bar 1')
echo "  menus: $menus"
check "the menu bar has its menus" '( for m in File Edit View Go Run Window Help; do [[ "$menus" == *"$m"* ]] || exit 1; done )'
events 'click menu item "Open Folder in Place…" of menu "File" of menu bar 1' > /dev/null
sleep 3
sheets=$(events 'get (count of windows) + (count of sheets of window 1)')
screencapture -x "$out/open-folder.png"
check "Open Folder shows the Mac's own dialog ($sheets)" '[ "$sheets" -ge 2 ] 2>/dev/null'
events 'key code 53' > /dev/null
sleep 1
check "Finder offers it for folders, sources and ZIPs" '( all=$(plutil -convert json -o - "$app/Contents/Info.plist"); for t in public.folder public.zip-archive \"sv\"; do [[ "$all" == *"$t"* ]] || exit 1; done )'
# As "Open With" in Finder does.
mkdir -p "$out/finder/chip" && printf 'module from_finder; endmodule\n' > "$out/finder/from_finder.v" && cp "$out/finder/from_finder.v" "$out/finder/chip/"
open -a "$app" "$out/finder/from_finder.v"
sleep 6
title=$(events 'get name of window 1')
check "a source file opened from Finder is a project ($title)" '[[ "$title" == *from_finder* ]]'
check "it takes a folder too" 'open -a "$app" "$out/finder/chip"'
sleep 4
screencapture -x "$out/finder-folder.png"
check "one app took both" '[ "$(pgrep -x semitree-chip-lab | wc -l)" -eq 1 ]'
events 'click menu item "Quit Semitree Chip Lab" of menu "Semitree Chip Lab" of menu bar 1' > /dev/null
for _ in $(seq 15); do pgrep -x semitree-chip-lab > /dev/null || break; sleep 1; done
check "Quit ends it" '! pgrep -x semitree-chip-lab > /dev/null'
exit $failed
