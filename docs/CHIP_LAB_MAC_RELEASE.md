# Releasing Chip Lab for Mac

How an installer is made, signed, checked, published, and taken back. Nothing here publishes by itself: every release waits for Ankur's
approval. State of the first version: [CHIP_LAB_MAC_V1_REPORT.md](CHIP_LAB_MAC_V1_REPORT.md).

1. [What only Ankur can set up](#1-what-only-ankur-can-set-up)
2. [Versions and channels](#2-versions-and-channels)
3. [Making a release](#3-making-a-release)
4. [What is signed, and how it is checked](#4-what-is-signed-and-how-it-is-checked)
5. [Updates](#5-updates)
6. [Going back to an earlier version](#6-going-back-to-an-earlier-version)
7. [If a key is lost or stolen](#7-if-a-key-is-lost-or-stolen)

## 1. What only Ankur can set up

Until this is done, only test builds can be made. They are named `UNSIGNED-TEST`, macOS refuses to open them after a download, and they
must not be given to testers.

### Apple

1. **Join the Apple Developer Program**: <https://developer.apple.com/programs/enroll/>. Apple charges a yearly fee and may take some days
   to confirm who you are. The name you enroll under (yours, or a company's) is what macOS shows people.
2. **Make a certificate request** on your Mac: open Keychain Access, menu Keychain Access ▸ Certificate Assistant ▸ Request a Certificate From
   a Certificate Authority…, enter your email, choose *Saved to disk*.
3. **Make the certificate**: <https://developer.apple.com/account/resources/certificates/add>, choose **Developer ID Application** (only the
   account holder can), then *G2 Sub-CA*, and upload the request. Download the `.cer` file and double-click it.
4. **Export it with its key**: Keychain Access ▸ My Certificates, right-click *Developer ID Application: …*, Export, format `.p12`, with a
   long password. Keep this file and its password in your password manager.
5. **Make a key for notarization**: <https://appstoreconnect.apple.com/access/integrations/api>, Team Keys, **+**, name *Chip Lab
   notarization*, access *Developer*. Download the `.p8` file (possible only once) and note the Key ID and the Issuer ID.

### The updater's key

Installed apps take only updates signed with this key. Install Node from <https://nodejs.org>, then in Terminal:

```sh
npx --yes @tauri-apps/cli signer generate -w ~/semitree-chip-lab-updater.key
```

Give it a long password. It writes two files: `semitree-chip-lab-updater.key` is secret, `semitree-chip-lab-updater.key.pub` is public. Put
the secret one and its password in your password manager **and** on a second medium. Without it, no installed app can ever be updated again
except by hand. Then delete it from your home folder.

### GitHub

In the repository: Settings ▸ Environments ▸ New environment, name it exactly `mac-release`, tick *Required reviewers* and add yourself.
Under *Deployment branches*, allow only `main`. In that environment add:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `APPLE_CERTIFICATE_P12` | what `base64 -i certificate.p12 \| pbcopy` puts on the clipboard |
| Secret | `APPLE_CERTIFICATE_PASSWORD` | the password of the `.p12` |
| Secret | `APPLE_API_KEY_P8` | the text of the `.p8` file, with its first and last line |
| Secret | `APPLE_API_KEY_ID` | the Key ID |
| Secret | `APPLE_API_KEY_ISSUER` | the Issuer ID |
| Secret | `SEMITREE_UPDATER_PRIVATE_KEY` | the text of `semitree-chip-lab-updater.key` |
| Secret | `SEMITREE_UPDATER_PRIVATE_KEY_PASSWORD` | its password |
| Variable | `SEMITREE_UPDATER_PUBKEY` | the text of `semitree-chip-lab-updater.key.pub` |

Never send one of the secrets in a chat, an issue or a commit. The repository is public.

### Supabase

Two things from earlier phases are still needed before anybody signs in from the app: the redirect address
([CHIP_LAB_MAC_ACCOUNTS.md](CHIP_LAB_MAC_ACCOUNTS.md#1-one-redirect-address-in-supabase-needed-for-google)) and the sync migration
([CHIP_LAB_SYNC.md](CHIP_LAB_SYNC.md), section 9).

## 2. Versions and channels

- **Version**: [semantic](https://semver.org), in `desktop/src-tauri/tauri.conf.json` and `Cargo.toml`, both the same (a test compares them).
  `1.0.0-beta.1`, `1.0.0-beta.2`, … then `1.0.0`.
- **Build number**: the number of the GitHub run. It grows with every build and is what macOS knows as `CFBundleVersion`.
- **Channel**: built into the app. Settings shows all three.

| Channel | For | Signed and notarized | Updates itself |
| --- | --- | --- | --- |
| `test` | The people who make Chip Lab | No. The file name says so | No |
| `beta` | Invited testers | Yes, or it isn't built | From the beta list |
| `stable` | Everyone | Yes, or it isn't built | From the stable list |

`desktop/release.mjs` refuses to make a beta or stable build when a key is missing, and refuses a `-beta` version on the stable channel. An app
stays on its channel. Going from beta to stable is installing the stable disk image once.

**Version 1 starts as a controlled beta.** The repository is public, so a file attached to a GitHub release can be downloaded by anyone who
finds it. For a beta that must stay private, send the disk image to the testers yourself; the app's updates then need the packages to be at an
address the app can reach without a password.

## 3. Making a release

1. Change the version in both files, and write the notes for people (what is new, what is known not to work) in `release-notes.md`.
2. Merge that to `main` with all checks green.
3. Actions ▸ **Mac release** ▸ Run workflow, channel `beta` or `stable`. Approve the run. About an hour later it has, for each kind of Mac, the
   disk image, the package for updates with its signature, a JSON file with sizes, checksums and what was signed, and Apple's notarization logs.
   The run has also installed the disk image and checked it. **If it is red, nothing is released.**
4. Download the artifacts. Install from the disk image on a real Mac and go through the short list in
   [CHIP_LAB_MAC_BETA.md](CHIP_LAB_MAC_BETA.md#before-each-version-goes-out).
5. **Ankur approves the release.**
6. GitHub ▸ Releases ▸ new release, tag `chip-lab-mac-v<version>`, *pre-release* for a beta. Attach both `.dmg` and both `.app.tar.gz` files.
7. Write the list that installed apps ask for:

   ```sh
   node desktop/release-list.mjs https://github.com/holokraftinc/semitree/releases/download/chip-lab-mac-v<version> release-notes.md \
     Semitree-Chip-Lab-<version>-apple-silicon.json Semitree-Chip-Lab-<version>-intel.json
   mkdir -p public/downloads/chip-lab-mac/beta && mv latest.json public/downloads/chip-lab-mac/beta/
   ```

8. Open a pull request with that one file. **Merging it is the release**: the website publishes the list, and apps find it within a day. For the
   first release, the same pull request sets `NEXT_PUBLIC_CHIP_LAB_MAC: beta` in `deploy.yml`, which turns on the page
   <https://semitree.in/chip-lab/mac/> with the installers and system requirements.

On your own Mac, `npm ci && npm run desktop:web && node desktop/release.mjs` makes a test installer in `desktop/release/`.

## 4. What is signed, and how it is checked

The app is **one program**. There is no sidecar, library, helper or framework in it: the compiler, simulator and synthesis are WebAssembly
files that macOS's own WebKit runs in its own sandboxed processes. `check-app.sh` fails if another Mach-O file appears.

| | |
| --- | --- |
| Certificate | Developer ID Application |
| Hardened runtime | On, **with no exception and no entitlement**. WebKit's processes have Apple's own right to compile WebAssembly; the app needs none |
| Time | Apple's secure timestamp |
| Notarized | The app, and then the disk image. Both get Apple's ticket, so they open on a Mac without internet |
| Checked after | On both kinds of Mac, from the copy in Applications: `codesign --verify --deep --strict`, `spctl --assess`, `stapler validate`, then the app is started and used |

The test builds are signed for nobody ("ad hoc"), with the same hardened runtime, so what it forbids is found before the certificate exists.

If Apple refuses the notarization, the run stops and `…-notarization-….json` says why for each file.

## 5. Updates

The app asks `https://semitree.in/downloads/chip-lab-mac/<channel>/latest.json`, 20 seconds after it starts and then once a day, or when
told to. It sends nothing about the person, the Mac or the projects. An answer of 404 means that there is no release yet.

| Rule | How |
| --- | --- |
| Only our updates | Each package is signed with the updater's key. The app has the public half and checks before anything is unpacked |
| No old release under a new number | The version is part of what is signed. A list that says otherwise is refused |
| Never by surprise | Downloading and installing are two buttons. Installing is refused while a compile, simulation or synthesis runs |
| Nothing is lost | Every window keeps its text first, the records are copied, and only then is the app replaced. Projects and changes waiting to sync are outside the app |
| Broken downloads | Thrown away whole. One that brings nothing for a minute has failed |
| Interrupted installation | The next start says that this is still the old version. If macOS was stopped in the moment the app was being swapped, install from the disk image |
| By hand | Always possible: the disk image over the old app |

It can't update itself while it runs from the disk image or from the Downloads folder's quarantine; it says to move it to Applications.

## 6. Going back to an earlier version

**One person**: quit the app, drag the older version from its disk image to Applications, choose Replace. Projects stay. If the newer version
had changed the layout of the records, the older one says so at the start and offers the copy that was made just before the update. The newer
records are set aside in `newer-<date>`, not deleted. Source files are used as they are now; versions, runs and sync choices made after the
update are only in what was set aside. A project made after the update is found by its files.

**Everybody**:

1. Stop it spreading: put the previous `latest.json` back (revert the pull request of step 8). Apps that haven't updated yet won't.
2. Apps that have updated don't go back by themselves, because an app that takes an older version could be tricked into one with a known hole.
   Release the previous code under a **higher** number, for example `1.0.2` with the contents of `1.0.0`.
3. Keep every released disk image on its GitHub release. Never replace a file under the same name.

## 7. If a key is lost or stolen

| | Lost | Stolen |
| --- | --- | --- |
| Apple certificate | Make another; old versions go on working | Revoke it at Apple. Ask Apple's support first: revoking can stop installed versions from opening |
| Notarization key | Make another | Revoke it in App Store Connect |
| Updater's private key | Installed apps can't be updated. Make a new pair, release by hand, and tell people | The thief still needs control of semitree.in or its repository. Make a new pair, release a version with the new public key signed with the **old** key, then use the new one |

[INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) has the rest.
