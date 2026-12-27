# Semitree Chip Lab for macOS

The website's Chip Lab as a Mac app. How it is put together: [docs/CHIP_LAB_MAC_APP.md](../docs/CHIP_LAB_MAC_APP.md). Projects, folders and Git: [docs/CHIP_LAB_MAC_PROJECTS.md](../docs/CHIP_LAB_MAC_PROJECTS.md). Sync, conflicts and storage: [docs/CHIP_LAB_MAC_SYNC.md](../docs/CHIP_LAB_MAC_SYNC.md). Installers, signing, updates: [docs/CHIP_LAB_MAC_RELEASE.md](../docs/CHIP_LAB_MAC_RELEASE.md). What version 1 can do: [docs/CHIP_LAB_MAC_V1_REPORT.md](../docs/CHIP_LAB_MAC_V1_REPORT.md). For users: [docs/mac/USER_GUIDE.md](../docs/mac/USER_GUIDE.md).

## Build it on a Mac

You need, once:

1. Apple's Command Line Tools: `xcode-select --install`
2. Node 22 or later: <https://nodejs.org>
3. Rust: <https://rustup.rs>

Then, in the repository's folder:

```sh
npm ci
npm run desktop:web      # the pages and engines, into desktop/dist (about a minute)
npm run desktop:build    # the app (10 to 20 minutes the first time, then about 1)
open "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab.app"
```

`npm run desktop:dev` builds the pages and starts a debug build with the web inspector. After a change to the pages, run it again.

The app is ad-hoc signed: it runs on the Mac that built it. A copy downloaded from GitHub is blocked by
macOS, as it should be with an app nobody signed. Installers for other people are signed and notarized: docs/CHIP_LAB_MAC_RELEASE.md.

For sign-in, set `SEMITREE_SUPABASE_URL` and `SEMITREE_SUPABASE_ANON_KEY` before `desktop:build`; see
[docs/CHIP_LAB_MAC_ACCOUNTS.md](../docs/CHIP_LAB_MAC_ACCOUNTS.md), which also has the one setting Google sign-in needs in Supabase.

## Test it

```sh
(cd desktop/src-tauri && cargo test)     # projects, versions, files and limits
node desktop/test-accounts.mjs           # the same, sign-in, and Git with a server (needs git and PostgreSQL: brew install postgresql@17)
npm run desktop:build:self-test          # a separate app that drives itself
desktop/test-app.sh "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results
node desktop/test-engines.mjs "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results/engines
node desktop/test-projects.mjs "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results/projects
node desktop/test-accounts.mjs --app "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results/accounts
node desktop/test-release.mjs "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results/release   # updates, crashes, a full disk, damaged records
node desktop/test-bench.mjs "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab Self Test.app/Contents/MacOS/semitree-chip-lab" results/bench       # how long things take on this Mac
desktop/check-app.sh "desktop/src-tauri/target/release/bundle/macos/Semitree Chip Lab.app" results
node desktop/release.mjs && desktop/check-release.sh desktop/release/*.dmg results                      # an installer; installs it in /Applications
```

One at a time: on Linux the app takes the newest WebKit process for its engine's.

With `--browser` instead of `--app`, `test-accounts.mjs` drives the app together with the website in a real browser (`npm run build:accounts-e2e` first).

`.github/workflows/mac-app.yml` does all but that on an Apple Silicon and an Intel Mac for every pull request that touches Chip Lab, with
the internet blocked while the app is driven, and keeps the app and pictures of it for two weeks.

On Linux the same self-test runs with `libwebkit2gtk-4.1-dev`: build with `npx tauri build --no-bundle --features self-test --config
src-tauri/tauri.self-test.conf.json` in `desktop/`, then run `test-app.sh` under `xvfb-run -a dbus-run-session`.
