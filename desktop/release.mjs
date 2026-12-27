/**
 * Makes an installer on a Mac: builds the app for this Mac's processor, signs it, has Apple check it, and puts it into a
 * disk image, with the package that installed apps update themselves with. Publishes nothing.
 *
 *   npm ci && npm run desktop:web && node desktop/release.mjs [<folder>]          docs/CHIP_LAB_MAC_RELEASE.md
 *
 * Without the settings below it makes a TEST build: signed for no one, named so, on the channel "test", never updating itself.
 *
 *   SEMITREE_CHANNEL                        beta or stable. Needs all of the next ones
 *   SEMITREE_BUILD                          a whole number that grows with every build
 *   APPLE_SIGNING_IDENTITY                  "Developer ID Application: … (TEAMID)", in a keychain that can be read
 *   APPLE_API_KEY_PATH, _ID, _ISSUER        an App Store Connect key, for notarization
 *   SEMITREE_UPDATER_PUBKEY                 the updater's public key
 *   TAURI_SIGNING_PRIVATE_KEY, _PASSWORD    its private key. Never in the repository
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const NAME = "Semitree Chip Lab";
const env = process.env;
const given = (name) => env[name]?.trim() || null;
const stop = (why) => {
  console.error(`release: ${why}`);
  process.exit(1);
};
if (process.platform !== "darwin") stop("installers for macOS can only be made on a Mac");
const run = (program, args, options = {}) => execFileSync(program, args, { stdio: "inherit", ...options });
const read = (program, args) => execFileSync(program, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const version = JSON.parse(readFileSync(join(here, "src-tauri/tauri.conf.json"), "utf8")).version;
const channel = given("SEMITREE_CHANNEL") ?? "test";
const build = given("SEMITREE_BUILD") ?? "0";
const identity = given("APPLE_SIGNING_IDENTITY");
const notary = ["APPLE_API_KEY_PATH", "APPLE_API_KEY_ID", "APPLE_API_KEY_ISSUER"].map(given);
const updates = ["SEMITREE_UPDATER_PUBKEY", "TAURI_SIGNING_PRIVATE_KEY"].map(given);
if (!["test", "beta", "stable"].includes(channel)) stop(`there is no channel "${channel}"`);
if (!/^\d+$/.test(build)) stop("SEMITREE_BUILD must be a whole number");
if (channel !== "test") {
  // What people get is whole or isn't made at all.
  if (!identity?.startsWith("Developer ID Application:")) stop(`the ${channel} channel needs APPLE_SIGNING_IDENTITY, a Developer ID Application certificate`);
  if (notary.includes(null)) stop(`the ${channel} channel needs APPLE_API_KEY_PATH, APPLE_API_KEY_ID and APPLE_API_KEY_ISSUER for notarization`);
  if (updates.includes(null)) stop(`the ${channel} channel needs SEMITREE_UPDATER_PUBKEY and TAURI_SIGNING_PRIVATE_KEY for signed updates`);
  if (channel === "stable" && version.includes("-")) stop(`${version} is a version for testing, and the channel is stable`);
  if (channel === "beta" && !version.includes("-beta.")) stop(`the beta channel needs a version such as ${version.split("-")[0]}-beta.1`);
}
const chip = process.arch === "arm64" ? "apple-silicon" : "intel";
const target = process.arch === "arm64" ? "darwin-aarch64" : "darwin-x86_64";
const file = `Semitree-Chip-Lab-${version}-${chip}${channel === "test" ? "-UNSIGNED-TEST" : ""}`;
const out = resolve(process.argv[2] ?? join(here, "release"));
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "chip-lab-release-"));

// ------------------------------------------------------------------------------------------------------- the app
if (!existsSync(join(here, "dist/index.html"))) stop("build the pages first: npm run desktop:web");
const config = JSON.stringify({ bundle: { macOS: { bundleVersion: build, signingIdentity: "-" } } });
// The secrets go to the programs that need them, one by one, and not to the build.
const { TAURI_SIGNING_PRIVATE_KEY: _key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: _password, APPLE_SIGNING_IDENTITY: _identity, ...plain } = env;
run(process.execPath, [join(here, "../node_modules/@tauri-apps/cli/tauri.js"), "build", "--bundles", "app", "--config", config], { cwd: here, env: { ...plain, SEMITREE_CHANNEL: channel, SEMITREE_BUILD: build } });
const app = join(work, `${NAME}.app`);
run("ditto", [join(here, `src-tauri/target/release/bundle/macos/${NAME}.app`), app]);
run("xattr", ["-cr", app]);

/** The hardened runtime without a single exception: the app needs none, because WebKit runs the engines in Apple's own processes. */
const sign = (path, runtime) => run("codesign", ["--force", "--sign", identity ?? "-", ...(runtime ? ["--options", "runtime"] : []), ...(identity ? ["--timestamp"] : []), path]);
sign(app, true);
run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);

/** Apple's check. It takes a ZIP or a disk image, and its answer is kept beside the installer. */
function notarize(path, name) {
  const [key, id, issuer] = notary;
  const who = ["--key", key, "--key-id", id, "--issuer", issuer];
  const answer = JSON.parse(read("xcrun", ["notarytool", "submit", path, ...who, "--wait", "--timeout", "45m", "--output-format", "json"]));
  writeFileSync(join(out, `${file}-notarization-${name}.json`), read("xcrun", ["notarytool", "log", answer.id, ...who]));
  if (answer.status !== "Accepted") stop(`Apple's answer for the ${name} is "${answer.status}". Why: ${file}-notarization-${name}.json`);
}
const notarized = !!identity && !notary.includes(null);
if (notarized) {
  const zip = join(work, "app.zip");
  run("ditto", ["-c", "-k", "--keepParent", app, zip]);
  notarize(zip, "app");
  run("xcrun", ["stapler", "staple", app]);
}

// -------------------------------------------------------------------------------------------------- the disk image
const READ_ME = `Semitree Chip Lab ${version} for ${chip === "intel" ? "Macs with an Intel processor" : "Macs with Apple silicon (M1 or later)"}
${
  channel === "test"
    ? `
THIS IS A TEST BUILD. It isn't signed with an Apple Developer ID and Apple hasn't checked it, so macOS refuses to open it
after a download. It is for the people who make Chip Lab. If somebody else sent it to you, ask them for a signed version.
`
    : ""
}
YOU NEED
  macOS 14 (Sonoma) or later, 8 GB of memory, and 1 GB of free space.
  Nothing else: no Xcode, no Homebrew, no compiler, no account.

TO INSTALL
  1. Drag Semitree Chip Lab onto the Applications folder in this window.
  2. Eject this disk image.
  3. Open Semitree Chip Lab from Applications.

TO UPDATE BY HAND
  The same, and choose Replace. Your projects aren't in the app, so they stay.

TO REMOVE IT
  Drag Semitree Chip Lab from Applications to the Trash.
  Your projects stay in ~/Library/Application Support/in.semitree.chiplab. Delete that folder too only if you want to
  delete every project in it, including work that was never synced.

HELP
  In the app: Help, Chip Lab Help. It works offline.
`;
const volume = channel === "test" ? `${NAME} TEST` : NAME;
const stage = join(work, "stage");
mkdirSync(join(stage, ".background"), { recursive: true });
run("ditto", [app, join(stage, `${NAME}.app`)]);
symlinkSync("/Applications", join(stage, "Applications"));
writeFileSync(join(stage, "Read Me.txt"), READ_ME);
cpSync(join(here, "dmg/background.png"), join(stage, ".background/background.png"));
const draft = join(work, "draft.dmg");
const mount = `/Volumes/${volume}`;
if (existsSync(mount)) stop(`${mount} is in use. Eject it first`);
run("hdiutil", ["create", "-quiet", "-volname", volume, "-srcfolder", stage, "-fs", "HFS+", "-format", "UDRW", draft]);
const device = read("hdiutil", ["attach", "-readwrite", "-noverify", "-noautoopen", draft]).match(/\/dev\/disk\d+/)[0];
let layout = "done";
try {
  // Finder keeps the places of the icons in the image. An image without them installs just as well.
  run("osascript", ["-e", `
    with timeout of 60 seconds
      tell application "Finder" to tell disk "${volume}"
        open
        set w to container window
        set current view of w to icon view
        set toolbar visible of w to false
        set statusbar visible of w to false
        set bounds of w to {200, 120, 860, 568}
        set o to icon view options of w
        set arrangement of o to not arranged
        set icon size of o to 112
        set text size of o to 13
        set background picture of o to file ".background:background.png"
        set position of item "${NAME}.app" of w to {165, 190}
        set position of item "Applications" of w to {495, 190}
        set position of item "Read Me.txt" of w to {330, 340}
        update without registering applications
        delay 2
        close
      end tell
    end timeout`], { timeout: 90_000 });
} catch (e) {
  layout = `not done (${e.message.split("\n")[0]})`;
  console.warn(`release: the window of the disk image has its usual look: ${layout}`);
}
run("sync", []);
for (let tries = 1; ; tries++) {
  try {
    run("hdiutil", ["detach", "-quiet", device]);
    break;
  } catch (e) {
    if (tries === 10) throw e;
    run("sleep", ["2"]);
  }
}
const dmg = join(out, `${file}.dmg`);
rmSync(dmg, { force: true });
run("hdiutil", ["convert", "-quiet", draft, "-format", "UDZO", "-imagekey", "zlib-level=9", "-o", dmg]);
run("hdiutil", ["verify", "-quiet", dmg]);
if (identity) sign(dmg, false);
if (notarized) {
  notarize(dmg, "disk-image");
  run("xcrun", ["stapler", "staple", dmg]);
}

// ------------------------------------------------------------------------------------------ the package for updates
const describe = (path) => ({ file: path.slice(out.length + 1), bytes: statSync(path).size, sha256: createHash("sha256").update(readFileSync(path)).digest("hex") });
const result = { version, build, channel, chip, target, minimumSystem: "14.0", signed: identity ? "Developer ID" : "ad hoc, for testing", notarized, layout, madeOn: `macOS ${read("sw_vers", ["-productVersion"]).trim()}`, installer: describe(dmg), update: null };
if (!updates.includes(null)) {
  const pack = join(out, `${file}.app.tar.gz`);
  run("tar", ["--no-mac-metadata", "-czf", pack, "-C", work, `${NAME}.app`]);
  // Bound to the version, so that an old package can't be handed out as a newer one.
  execFileSync(process.execPath, [join(here, "../node_modules/@tauri-apps/cli/tauri.js"), "signer", "sign", "--app-version", version, pack], { stdio: ["ignore", "ignore", "inherit"], env: { ...plain, TAURI_SIGNING_PRIVATE_KEY: updates[1], TAURI_SIGNING_PRIVATE_KEY_PASSWORD: env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" } });
  result.update = { ...describe(pack), signature: readFileSync(`${pack}.sig`, "utf8") };
}
writeFileSync(join(out, `${file}.json`), `${JSON.stringify(result, null, 2)}\n`);
rmSync(work, { recursive: true, force: true });
console.log(`\n${dmg}\n  ${(result.installer.bytes / 1e6).toFixed(1)} MB, SHA-256 ${result.installer.sha256}\n  signed: ${result.signed}; notarized by Apple: ${notarized ? "yes" : "NO"}; updates: ${result.update ? "signed" : "none"}`);
if (!notarized) console.log("  This is a TEST build. Don't give it to people outside the team.");
