# Sign-in in the Mac app

The Mac app (docs/CHIP_LAB_MAC_APP.md) signs in to the website's accounts: the same Supabase project, the same user, the same Row Level
Security. There is no second account system, and no server or secret of the app's own.

## What you have to set up

### 1. One redirect address in Supabase (needed for Google)

Supabase dashboard, Authentication, URL Configuration, Redirect URLs, Add URL:

```
http://127.0.0.1:*/callback/*
```

This is the only change to production. It adds an address; nothing that works today depends on it, and removing it undoes it. The first
`*` is the port, which is different for each sign-in; the second is a one-time value. In Supabase's rules a `*` never matches `.` or `/`,
so the entry covers this Mac's own loopback address and nothing else.

Without it, Google sign-in from the app ends on semitree.in in the browser, and the app says after five minutes that the browser didn't
come back (or press Cancel).

### 2. The public address and key, when the app is built

`SEMITREE_SUPABASE_URL` and `SEMITREE_SUPABASE_ANON_KEY` are read when the app is compiled. They have the same values as the website's
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, which every visitor's browser already gets. GitHub's builds take them from
the secrets that the website's deployment uses. For a build on your own Mac:

```sh
export SEMITREE_SUPABASE_URL=https://<project-ref>.supabase.co
export SEMITREE_SUPABASE_ANON_KEY=<anon or publishable key>
npm run desktop:build
```

A build without them works, without sign-in. A service-role or secret key is recognized and refused: that build has no sign-in.

### Nothing to change

| | |
| --- | --- |
| Google Cloud | The website's client and its redirect address (`https://<ref>.supabase.co/auth/v1/callback`) are used as they are. The app never sees the client secret. |
| Email codes | The *Magic Link* template must show `{{ .Token }}`, as it already must for the website's Chip Lab. |
| Database | No migration. |
| URL scheme | None is registered. The app doesn't use one (see below). |
| Entitlements | None. The app isn't sandboxed, and its own Keychain items need no entitlement. |
| Keychain access groups | None. Nothing is shared with other apps. |

## Google

1. The app makes a PKCE verifier, which stays in its memory, and opens a listener on `127.0.0.1` at a free port, for one unguessable path.
2. The person's own browser opens Supabase's sign-in page with the challenge and that address. The app's window never shows Google.
3. Supabase returns a one-time code to the address. The app checks the path and the Host header, answers with a small page that takes the
   code out of the address bar, and closes the listener. It also closes on Cancel, on a refusal, and after five minutes.
4. The app exchanges the code and the verifier for a session. A code seen by anyone else is useless without the verifier.

Why a loopback address and not a `semitree://` scheme: any app can register the same scheme and receive the answer, and it would need the
app to be installed and registered with macOS first. The loopback way is the one RFC 8252 describes for desktop apps.

## Email code

The same request as the website's, and the code is typed in the app. Differences:

- An address without an account isn't made into one by itself. The app says that there is none and offers **Create an account**.
- The link in the same email belongs to the website and doesn't sign in the app.
- The app sends at most one code a minute and five an hour to an address, and allows five tries per code. Supabase's own limits still
  apply; the app's are only there to say so earlier.
- Supabase gives a wrong code and an old one the same answer, so the message names both.

## The session

Tokens exist only on the app's native side (`desktop/src-tauri/src/account`). Pages learn the name, address and state, never a token, and
their content policy lets them reach no server.

| Kept | Where |
| --- | --- |
| Refresh token | The login Keychain: service `in.semitree.chiplab.session`, one item, for the account in use. Not synced to iCloud. |
| Access token | Memory only |
| Which accounts have projects here | `app.sqlite3` in the app's folder (Phase 2 kept it in `accounts.json`, which is moved over), readable only by the macOS user: this Mac's profile id, the Supabase user id, address, name, role, the times below, and an installation id. It proves nothing by itself, and the installation id is sent nowhere. |

A new refresh token is written to the Keychain before it is used. If the Keychain refuses, the session lasts until the app quits, and
Settings says so. While the app is ad-hoc signed, macOS sees each new version as a different app and may ask once whether it may use the
item; a Developer ID signature ends that.

### States

| State | When | Local projects | Account |
| --- | --- | --- | --- |
| Not signed in | Never signed in on this Mac | Those made without an account | No |
| Signed in | Supabase confirmed the session (at the start, every 5 minutes, and when it is renewed) | The account's | Yes |
| Offline | Supabase can't be reached | The account's | When it is back; tried every 15 seconds |
| Connect to confirm | Not confirmed for 30 days, or the Keychain can't be read | The account's | After Check now or signing in |
| Session ended | Supabase says that the session is over | The account's | After signing in |
| Signed out | The person signed out | Those made without an account | No |

The first sign-in needs the internet. After it, opening, editing, saving, compiling and simulating projects on this Mac never wait for the
session, in any state. **A session that ends doesn't lock the projects on this Mac**; signing out closes them.

There is no cloud operation to queue yet, because this version doesn't synchronize. Every save raises the project's revision, which is what
a later synchronization compares.

## Accounts apart

- Each account has a folder of its own, `accounts/<profile id>/`, with its own database, files and web storage (drafts, tabs,
  preferences). Projects made without an account stay where Phase 1 put them.
- One account is signed in at a time. Opening another one's projects needs that account's own sign-in; there is no list to pick from.
- When the account changes, every window saves and closes, and a new one opens. A late request from an old window is refused.
- Projects are never merged. Those made without an account move into the open account only when the person presses the button in Settings.
- Signing out ends this session at Supabase (not the website's) and keeps the projects. Without a connection it is ended on this Mac, and
  the app says that the server couldn't be told.
- Deleting an account's projects from this Mac needs its address typed. Folders opened from elsewhere are never deleted.

This separates accounts inside the app. The files are ordinary files: someone who can use the same macOS login can read them in Finder.
FileVault and separate macOS users protect against that.

## What the account is used for

The app asks as the signed-in person, and the database decides: no user id is ever sent from a page. It reads the profile, makes the Chip
Lab profile as the website does on a first visit, and lists the account's projects (Projects, In your Semitree account), which open on the
website.

## Tests

```sh
node desktop/test-accounts.mjs                                   # the native side
node desktop/test-accounts.mjs --app <self-test app> <folder>    # the real app, two accounts, then a launch offline
```

Both run against a throwaway PostgreSQL with the real migrations and Row Level Security. Google and email are stand-ins.

| Case | Checked by |
| --- | --- |
| New and existing account through Google; existing account through an email code: one user | native, app |
| Wrong code, old code, too many tries, a second code at once | native, app |
| Restored after a restart, renewed, ended elsewhere | native, app |
| Sign out, switching, two accounts apart, deletion | native, app |
| Start and work offline, reconnect by itself | app (the connection is really closed) |
| Another person's project asked for; a false token | native |
| No token or code in any file or log the app wrote | app |
| The callback answers only its own address, once | native |
| The live project answers over HTTPS with the build's public key (a read of its public settings) | native, on GitHub's Macs only |

Not covered by any test: Google's real pages, a real email, and the redirect address above. They need a person, once.
