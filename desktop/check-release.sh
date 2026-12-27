#!/usr/bin/env bash
# Installs a disk image as a person does and checks what was installed: its signature, what Apple's tools say about it, its contents,
# that no secret is in it, and that the installed copy works (check-app.sh). Usage: desktop/check-release.sh <the .dmg> <folder for results>
# It replaces the app in /Applications, so it only runs where that is meant: on GitHub's Macs, or with REPLACE_INSTALLED=yes.
set -uo pipefail
dmg=$1; mkdir -p "$2"; out=$(cd "$2" && pwd); here=$(cd "$(dirname "$0")" && pwd)
app="/Applications/Semitree Chip Lab.app"
if [ -e "$app" ] && [ "${REPLACE_INSTALLED:-}" != yes ]; then echo "$app is there already. Set REPLACE_INSTALLED=yes to replace it."; exit 1; fi
facts="${dmg%.dmg}.json"
fact() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))[process.argv[2]]" "$facts" "$1"; }
failed=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; failed=1; fi; }
check "the disk image is whole" 'hdiutil verify -quiet "$dmg"'
mount=$(hdiutil attach -readonly -nobrowse "$dmg" | grep -o '/Volumes/.*' | head -1)
ls -la "$mount"
check "it has the app, a way to Applications and a Read Me" '[ -d "$mount/Semitree Chip Lab.app" ] && [ "$(readlink "$mount/Applications")" = /Applications ] && grep -q "macOS 14" "$mount/Read Me.txt"'
open "$mount"; sleep 4; screencapture -x "$out/disk-image.png"
osascript -e 'tell application "Finder" to close every window' > /dev/null 2>&1
rm -rf "$app"; ditto "$mount/Semitree Chip Lab.app" "$app"
hdiutil detach -quiet "$mount" || hdiutil detach -force "$mount"

plist() { /usr/libexec/PlistBuddy -c "Print $1" "$app/Contents/Info.plist"; }
check "version $(fact version), build $(fact build), for macOS $(fact minimumSystem) or later" '[ "$(plist CFBundleShortVersionString)" = "$(fact version)" ] && [ "$(plist CFBundleVersion)" = "$(fact build)" ] && [ "$(plist LSMinimumSystemVersion)" = "$(fact minimumSystem)" ]'
codesign -dvvv --entitlements - "$app" > "$out/codesign.txt" 2>&1; cat "$out/codesign.txt"
check "the hardened runtime is on" 'grep -q "flags=.*runtime" "$out/codesign.txt"'
check "it has no exception to it, and no entitlement at all" '! grep -q "com.apple.security" "$out/codesign.txt"'
check "its version of macOS is what its program was built for" 'vtool -show-build "$app/Contents/MacOS/semitree-chip-lab" | grep -q "minos 14.0"'
spctl --assess --type execute --verbose=4 "$app" > "$out/gatekeeper.txt" 2>&1; echo "  Gatekeeper: $(tr '\n' ' ' < "$out/gatekeeper.txt")"
if [ "$(fact notarized)" = true ]; then
  check "signed with a Developer ID, with a secure timestamp" 'grep -q "Authority=Developer ID Application" "$out/codesign.txt" && grep -q "^Timestamp=" "$out/codesign.txt"'
  check "Gatekeeper takes the app" 'grep -q "source=Notarized Developer ID" "$out/gatekeeper.txt"'
  check "Gatekeeper takes the disk image" 'spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"'
  check "both have Apple's ticket with them, for a Mac that is offline" 'xcrun stapler validate "$app" && xcrun stapler validate "$dmg"'
else
  check "it is named a test build, on the test channel" '[[ "$dmg" == *UNSIGNED-TEST* ]] && [ "$(fact channel)" = test ]'
  check "Gatekeeper refuses it, as it must with an app nobody signed" 'grep -q "rejected" "$out/gatekeeper.txt"'
fi
node "$here/check-secrets.mjs" "$app" || failed=1
"$here/check-app.sh" "$app" "$out" || failed=1
exit $failed
