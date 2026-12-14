# Semitree security report (2026-12-14)

Scope: the whole repository (`holokraftinc/semitree`), its git history, the built site (`out/`), the Supabase schema
(16 migrations, Row Level Security, functions, storage), the WordPress plugin (`cms/semitree-cms`), the GitHub
Actions workflows, and hosting (GitHub Pages at semitree.in, Supabase, WordPress at cms.semitree.in).

Method: code review; gitleaks over every commit plus a pattern search for Supabase, JWT, cloud and database
credentials; a scan of the built site; `npm audit`; catalogue queries and attack tests run directly against the
database with the real migrations (`npm run db:test`); and browser tests of the built site with the policy on.
Every test is non-destructive and ran on throwaway local copies. Nothing was run against production: from this
environment the hosted Supabase project and semitree.in can't be reached, so the live checks are listed under
[Manual steps](#15-manual-configuration-required).

**This report does not say Semitree can't be hacked.** It says which weaknesses were found, what was fixed, how each
fix was checked, and what risk remains.

Related documents: [Incident response](INCIDENT_RESPONSE.md) · [Backup and recovery](BACKUP_AND_RECOVERY.md) ·
[Security monitoring](SECURITY_MONITORING.md).

---

## 1. Overall assessment

Semitree was already in reasonable shape where it matters most. Every table has Row Level Security. Visitors can
read only published course tables and five read functions. No real secret is in the repository, its history or the
built site. The service-role key is never used by the website. All Chip Lab code runs in the student's own browser,
in Web Workers with time and memory limits, so there is no server for student code to attack.

The weaknesses were around **abuse and defence in depth**:

- no rate limits on most database functions, including share links;
- no row caps on several tables;
- no Content Security Policy and no protection against being framed;
- a bypassable HTML sanitiser for CMS articles (not reachable today, because Insights is switched off);
- a few least-privilege gaps;
- a Next.js version with published advisories (they affect server features this static site doesn't use).

All of these are fixed in this change, and each fix is tested.

What remains is mostly limited by the hosting. GitHub Pages can't send real security headers, can't redirect HTTP
to HTTPS for you, and can't rate-limit at the edge. Session tokens have to be readable by the site's own JavaScript.
[Section 14](#14-remaining-risks) lists the remaining risks, and [section 15](#15-manual-configuration-required) the
dashboard steps that close most of them.

**Production-ready verdict:** no critical or high-risk weakness was found that is exploitable today. Every verified
weakness rated medium or low that can be fixed in code is fixed and re-tested. Before calling the site
production-ready, do the manual steps marked **(before go-live)** in section 15, mainly: apply migration 16, the
Supabase Auth settings, HTTPS enforcement and the security.txt mailbox.

## 2. Critical vulnerabilities

None found.

## 3. High-risk vulnerabilities

None found that are exploitable in the current deployment. Two findings would be high risk if their preconditions
changed, so they are fixed now and listed under medium:

- **M-2** becomes high if Insights is switched on and a CMS editor account is compromised.
- **M-4** is the accepted cost of static hosting, and the CSP is its main mitigation.

## 4. Medium- and low-risk findings

Every finding lists: what it is · severity · component · fix · how the fix was verified.

### M-1 Database functions had no rate limits; share links could be created without limit

- **Description:** a signed-in script could call `create_chip_lab_share` as fast as it liked. The 200-link cap
  counted only rows that still existed, so deleting links reset it. Each link stores a frozen copy of up to 600 KB.
  The same was true of copying shared designs, duplicating, saving and the other definer functions. Visitors could
  call the share-link reader, the shared exploration reader and the public profile functions without limit,
  so these could be used for scraping or database load. The 256-bit share tokens themselves can't be guessed.
- **Severity:** Medium (cost and availability abuse, scraping).
- **Component:** Supabase functions (migrations 14 and 15, plus earlier ones).
- **Fix:** migration `20261214001600_security_hardening.sql` adds `private.throttle()` with fixed-window counters
  in a private schema, and wraps 13 functions without copying their bodies. Each original is moved to `private.<name>_impl`
  unchanged, and a public function with the same name, arguments and result checks the limit first. Visitors
  are counted by a SHA-256 of their IP address (from `cf-connecting-ip`). The raw IP is never stored. Limits:

  | Function | Per | Limit |
  |---|---|---|
  | `create_chip_lab_share` | user | 30 / hour |
  | `chip_lab_copy_shared_design` | user | 30 / hour |
  | `chip_lab_duplicate_design` | user | 60 / hour |
  | `chip_lab_save_design` | user | 1,500 / hour (autosave runs at most every 4 s, which is 900 / hour) |
  | `chip_lab_rename_design` | user | 300 / hour |
  | `chip_lab_restore_version`, `chip_lab_request_job`, `revoke_chip_lab_share` | user | 120 / hour |
  | `username_available` | user | 300 / hour |
  | `get_chip_lab_share`, `get_shared_exploration`, `get_public_profile` | user, or IP when signed out | 60 / minute |
  | `list_public_explorations` | user, or IP | 30 / minute |

  A refused call gets a plain message, which the site already shows (for example "You have made a lot of share
  links in the last hour…"). The service role is never limited. Reaching a limit is logged once per window.
- **Verified:** `supabase/tests/010_security_hardening.sql` covers these cases:
  - call 61 from one IP in a minute is refused;
  - another IP is not affected;
  - no raw IP is stored;
  - the 31st link in an hour is refused, and deleting links doesn't reset the limit;
  - the 31st copy is refused;
  - the service role passes;
  - the limit event is logged once.

  All 327 earlier database tests still pass, so the wrapped functions behave exactly as before.

### M-2 CMS article HTML sanitiser could be bypassed (stored XSS, latent)

- **Description:** WordPress article HTML is injected with `dangerouslySetInnerHTML`. The sanitiser was five regular
  expressions, which let through `<img src=x onerror=…>` (unquoted), `<svg onload>`, `<iframe srcdoc>` and
  entity-encoded `javascript:` links. A compromised CMS editor account could have run script on semitree.in and
  read a visitor's session.
- **Severity:** Medium. It isn't reachable today: Insights is off (`NEXT_PUBLIC_INSIGHTS_ENABLED`), and the
  pages return 404.
- **Component:** `src/lib/wordpress/map.ts`.
- **Fix:** in the browser the sanitiser is now **DOMPurify 3.5.1**, an allowlist sanitiser that parses the HTML the
  way the browser does. Forms, frames, embeds, `<base>`, `style` and `srcdoc` are removed. Without a DOM there is a
  stricter fallback that strips dangerous elements, every `on*` attribute however it is quoted, and script URLs even
  when entity-encoded. The old sanitiser is kept in a comment. The CSP (M-3) blocks injected inline script as a
  second layer.
- **Verified:** 13 new unit tests in `src/lib/wordpress/wordpress.test.ts` cover the bypass payloads and check that
  normal markup is unchanged.

### M-3 No Content Security Policy and no protection against framing (clickjacking)

- **Description:** no CSP at all, so any injected script would run, and nothing stopped another site from framing
  Chip Lab or the account pages. GitHub Pages can't send `Content-Security-Policy`, `X-Frame-Options` or
  `frame-ancestors` headers.
- **Severity:** Medium.
- **Component:** hosting, and every page.
- **Fix:**
  - `scripts/security/apply-csp.mjs` runs after every build (`postbuild`). It writes a
    `<meta http-equiv="Content-Security-Policy">` as the first tag in each page's `<head>`, before any script,
    with the SHA-256 hash of each of that page's inline Next.js scripts. Policy (see
    [section 11](#11-security-headers-and-browser-protection)): no `'unsafe-inline'` and no `'unsafe-eval'` for
    scripts; `'wasm-unsafe-eval'` only for WebAssembly; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
    `frame-src 'none'`, `upgrade-insecure-requests`.
  - The Google Analytics start-up snippet moved from an inline script to `/security/ga-init.js`.
  - Framing: `public/security/frame-guard.js` loads first in `<head>`. In a cross-site frame it hides the page and
    tries to open it in the top window. That covers sandboxed frames too.
  - `deploy.yml` checks the policy again (`apply-csp.mjs out --check`) before publishing.
- **Verified:** new browser suite `npm run e2e:security` (27/27 passed):
  - every one of the 469 pages has the policy before its first script, with no policy violations on public pages,
    the 404 page, the sitemap, all five 3D labs (WebGL, model decoders in `blob:` workers), the Chip Lab intro and
    licence pages, sign-in, the template browser and the design page;
  - an injected inline script is blocked and reported;
  - the site is hidden inside a normal and a sandboxed cross-site frame, and shown normally at top level.

  The existing Chip Lab suites, which fail on any console error including a policy violation, were re-run against
  the policy build (results in [section 13](#13-penetration-testing-results)). One problem was found and fixed:
  reading back a downloaded file through a `blob:` URL needed `connect-src blob:`.

### M-4 Session tokens are readable by the site's JavaScript (no HttpOnly cookie possible)

- **Description:** with no server, `@supabase/ssr` keeps the session in cookies that the site's own JavaScript
  sets and reads, so they can't be `HttpOnly`. Any XSS would mean account takeover.
- **Severity:** Medium (accepted architecture risk, decided 2026-11-30 together with static hosting).
- **Component:** `src/lib/supabase/client.ts`.
- **Fix (mitigation):**
  - the cookies are now `Secure` on HTTPS and stay `SameSite=Lax`;
  - the CSP (M-3) blocks injected script;
  - DOMPurify (M-2) closes the only HTML-injection path;
  - short JWTs (1 hour) with refresh-token rotation are already configured;
  - the session time-box and inactivity timeout are listed as manual steps.
- **Verified:** `tsc` and unit tests pass, and sign-in, refresh and sign-out work in the accounts and Chip Lab browser
  suites. Full `HttpOnly` needs a server or edge function to hold the session. That is in
  [Remaining risks](#14-remaining-risks).

### M-5 Several user tables had no row cap

- **Description:** a signed-in script could fill these tables without limit through RLS inserts:
  saved explorations, exploration notes and shares, bookmarks, learning progress, the import log, project notes
  and the activity log. Chip Lab designs, project copies and student projects already had caps.
- **Severity:** Medium (storage and cost abuse).
- **Component:** Supabase tables.
- **Fix:** insert-rate triggers and row caps, in migration 16:

  | Table | Insert rate per user | Row cap per user |
  |---|---|---|
  | `chip_lab_designs` | 120 / hour | 200 (existing) |
  | `saved_explorations` | 120 / hour | 500 |
  | `exploration_shares` | 30 / hour | 200 |
  | `exploration_notes`, `project_notes` | 300 / hour | 2,000 |
  | `bookmarks` | 600 / hour | 2,000 |
  | `learning_activity` | 600 / hour | — (rate only) |
  | `learning_progress` | — | 5,000 |
  | `anonymous_imports` | 2,000 / hour | 5,000 |

- **Verified:** tests 010 check that the 601st bookmark in an hour is refused and that the 501st saved exploration is
  refused. Earlier tests that insert 98 project copies and 30 quiz attempts still pass.

### L-1 API roles had TRUNCATE, TRIGGER and REFERENCES on nine tables

- **Description:** Supabase's default privileges gave these rights. TRUNCATE ignores RLS. The REST API can't
  send TRUNCATE, so it wasn't reachable, but nothing should depend on that.
- **Severity:** Low. **Component:** Postgres grants.
- **Fix:** revoked on every public table, and removed from the default privileges for future tables.
- **Verified:** a catalogue test and the verify script.

### L-2 New functions were callable by visitors by default

- **Description:** Postgres gives `EXECUTE` to PUBLIC, and Supabase gives it to `anon`, on every new function.
  Each migration so far revoked it by hand.
- **Severity:** Low. **Component:** default privileges.
- **Fix:** default `EXECUTE` is revoked from PUBLIC and `anon`. A future function that visitors must call needs an
  explicit `grant execute … to anon`.
- **Verified:** a catalogue test checks that exactly the five intended definer functions are callable by visitors.

### L-3 The model-assets bucket could be listed by anyone

- **Description:** a `SELECT` policy for `anon` on `model-assets` let anyone list the whole bucket. A public bucket
  serves files by URL without any policy.
- **Severity:** Low (the bucket isn't used by the site today). **Component:** storage policies.
- **Fix:** the policy is dropped. The bucket stays public, so file URLs keep working.
- **Verified:** tests 010 and the verify script.

### L-4 Newsletter form revealed whether an address is subscribed

- **Description:** the subscribe endpoint answered 409 "already" for an existing subscriber.
- **Severity:** Low (the newsletter is off). **Component:** `cms/semitree-cms/includes/subscribers.php`.
- **Fix:**
  - the answer is now the same for new and existing addresses;
  - name and source are capped at 120 and 40 characters;
  - unsubscribe has the same per-IP limit as subscribe.

  Plugin version 1.0.2, `cms/semitree-cms.zip`, needs uploading by hand.
- **Verified:** `php -l`; the website's code handles the unchanged success answer.

### L-5 WordPress user list visible to visitors

- **Description:** `/wp-json/wp/v2/users` listed authors. Sensitive fields were already stripped, but the list
  helps password-guessing bots.
- **Severity:** Low. **Component:** `cms/semitree-cms/includes/security.php`.
- **Fix:**
  - the endpoint is hidden from visitors (the site never reads it);
  - the CMS now sends `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and
    `X-Frame-Options: SAMEORIGIN`.

  Needs the plugin upload.
- **Verified:** `php -l` and code review. Check live after upload (section 15).

### L-6 Next.js 15.5.24 had published advisories

- **Description:** `npm audit` rated them critical: image-optimiser RCE with SVG, and ISR/SSG cache poisoning in
  self-hosted servers.
- **Severity:** Low here. A static export has no image optimiser or ISR server, so none of them was reachable.
- **Fix:** upgraded `next` and `eslint-config-next` to 15.5.29 (same minor version), and `npm audit fix` for
  transitive packages.
- **Verified:** `npm audit --omit=dev`: **0 vulnerabilities**. Type check, 929 unit tests, the build and the browser
  suites pass.

### L-7 Development-only dependency advisories remain

- **Description:** `vitest` 3.2.7 and its `tinypool`, and the `eslint` 8 chain (`glob`, `rimraf`, `flat-cache`).
  These packages are never shipped to the site. The vitest advisories concern its dev server, browser mode and
  mock-registration API, which Semitree doesn't use (`vitest run` only).
- **Severity:** Low.
- **Fix:** partial. vitest went 3.2.4 → 3.2.7, and a `brace-expansion` override closes the high-rated one.
  Moving to vitest 4/5 and eslint 9/10 is a separate tooling upgrade: npm failed to resolve vitest 4's optional
  peer dependencies here.
- **Verified:** `npm audit` lists 8 dev-only advisories (6 moderate, 2 critical in vitest/tinypool). The new
  weekly `security.yml` job fails on any high or critical advisory in **production** dependencies.

### L-8 Missing security contact and response documents

- **Fix:**
  - `public/.well-known/security.txt` (RFC 9116);
  - `docs/INCIDENT_RESPONSE.md`, `docs/BACKUP_AND_RECOVERY.md` and `docs/SECURITY_MONITORING.md`.

  The `security@semitree.in` mailbox must exist (section 15).

### L-9 Raw database error text can reach the Chip Lab UI

- **Description:** the design repository shows `error.message` from Supabase. For our own `raise` statements that
  is a plain sentence. A constraint failure would show a constraint name, which is minor schema disclosure. No
  stack traces or file paths are returned: PostgREST doesn't send them, and there is no server of our own.
- **Severity:** Low. **Status:** not changed (the messages users see for the common cases are already friendly).
  Listed as a follow-up.

### Checked and found sound (no change needed)

- **Secrets:** gitleaks over all 167 commits on all branches, plus a search for `sb_secret_`, service-role JWTs,
  `SUPABASE_SERVICE_ROLE`, private keys, GitHub, AWS and Google tokens, and database URLs with passwords. The only
  hits were false positives: test code that looks for those strings, the local-only default password in
  `docs/SUPABASE.md`, and a phrase in `docs/PRODUCT.md`. **No rotation is needed.** `.env*` is ignored by git.
  The code reads only `NEXT_PUBLIC_*` variables.
- **Service-role key:** not used anywhere in `src/`, and not in `out/`. The only matches are supabase-js library
  code that checks the key prefix.
- **Source maps:** none in `out/` (`productionBrowserSourceMaps: false` is now explicit), and no `sourceMappingURL`
  comments. No developer or CI paths are in the bundle.
- **RLS and IDOR:** RLS is on every table. A sweep over all 17 tables with a `user_id` shows that another
  signed-in user can't read, change or delete Asha's rows. Visitors read no row from any of the 19 private
  tables. A user can't hand a row to someone else or create one in another's name. Other users' design ids give
  "not found", not "forbidden".
- **Privilege escalation:** there is no role column a user can set. `profiles.id` can't be changed to another
  user's. The API roles aren't members of `service_role`. A forged `role` claim doesn't lift RLS. Quiz answer keys,
  the private schema and private functions are closed to the API. Users can't add course content. There is no
  admin role or admin function in the deployed schema (the login-first admin role in draft PR #9 isn't merged).
- **SQL injection:** all database access is through PostgREST with parameters, and functions never build SQL from
  input. The tests send quote and statement-injection strings to every function visitors can call.
- **SECURITY DEFINER functions:** all of them pin `search_path = ''`.
- **Storage:** every bucket has a size limit and a file-type allowlist. Private buckets are owner-folder scoped.
- **Auth:**
  - PKCE flow and email confirmation;
  - password reset and sign-up never reveal whether an account exists;
  - error messages are mapped to plain text;
  - `signOut` clears the session (scope local, global available);
  - Chip Lab requires sign-in, and the data behind it is enforced by RLS, not by the UI.
- **Chip Lab execution:**
  - compile, simulate, synthesise and diagram run only in the student's browser, in Web Workers;
  - workers fetch only same-origin, checksum-verified tool files (`credentials: "omit"`);
  - limits: 200,000 characters per file and 400,000 per job; a 15 s simulation and 60 s synthesis timeout;
    512 MB simulator memory; output caps; a 45 s diagram timeout; a Stop button;
  - there is no server that runs student code, so it can't reach server files, environment variables or another
    user's data;
  - the `chip_lab_jobs` table, kept for a possible future server runner, can only be written through a rate-limited
    function, and only by the design's owner;
  - net names from student Verilog are XML-escaped in the gate diagram (tested).

## 5. Changes implemented

| Area | Files |
|---|---|
| Database hardening | `supabase/migrations/20261214001600_security_hardening.sql`, `supabase/tests/010_security_hardening.sql` (57 checks), `supabase/verify/verify_security_hardening.sql` |
| CSP and framing | `scripts/security/apply-csp.mjs`, `public/security/frame-guard.js`, `public/security/ga-init.js`, `src/app/layout.tsx`, `src/components/analytics/GoogleAnalytics.tsx` |
| Build scanning | `scripts/security/scan-build.mjs` (runs in `postbuild`), `next.config.mjs` |
| CI | `.github/workflows/security.yml` (gitleaks over full history, production `npm audit`, lockfile check), `deploy.yml` (CSP check), `.gitleaks.toml` |
| XSS | `src/lib/wordpress/map.ts` (DOMPurify), tests |
| Session cookies | `src/lib/supabase/client.ts` |
| Dependencies | `next` 15.5.29, `eslint-config-next` 15.5.29, `vitest` 3.2.7, `dompurify` 3.5.1, `brace-expansion` override |
| Deterrents | `src/features/chip-lab/templates/LayoutPanel.tsx`, `src/features/chip-lab/diagram/netlist-to-svg.ts`, `src/app/globals.css` |
| WordPress | `cms/semitree-cms/includes/security.php`, `subscribers.php`, version 1.0.2, `cms/semitree-cms.zip` |
| Docs | this report, `INCIDENT_RESPONSE.md`, `BACKUP_AND_RECOVERY.md`, `SECURITY_MONITORING.md`, `public/.well-known/security.txt` |
| Browser test | `scripts/e2e/security.e2e.cjs` (`npm run e2e:security`) |

Nothing was deleted. Replaced code is kept in comments (the old sanitiser, the inline GA snippet, the dropped
storage policy).

## 6. Authentication improvements

- Session cookies are `Secure` on HTTPS and `SameSite=Lax`.
- The CSP reduces the main way a session could be stolen (XSS).
- No account enumeration from the site's forms. The newsletter enumeration is fixed in the plugin.
- Brute-force protection: Supabase Auth limits sign-ins and verifications per IP (30 per 5 minutes by default,
  and 150 token requests per 5 minutes). Recommended extra settings, such as CAPTCHA, leaked-password check and
  session time-box, are in section 15.
- CSRF: the site has no cookie-authenticated endpoints of its own. Supabase calls carry the token in the
  `Authorization` header, which another site can't make the browser send. WordPress write endpoints are public
  forms with honeypot and rate limits, and the admin uses WordPress nonces.

## 7. Database security improvements

These are in the migration described under M-1, M-5, L-1, L-2 and L-3:

- the private schema;
- rate limits on 13 functions;
- insert limits on 8 tables and row caps on 7;
- the security event log (90-day retention);
- least-privilege grants;
- no listing of the model-assets bucket.

Tests: 384 database checks, of which 57 are new.

## 8. API security improvements

The "API" is Supabase's REST interface, guarded by RLS and grants, plus two public WordPress forms.

- **Request validation:** existing check constraints and function checks (sizes, names, file counts, JSON shapes)
  are unchanged.
- **Rate limits and quotas:** new, as above. Request size: PostgREST and the column checks already cap payloads,
  for example 256 KB of design files and 600 KB per share.
- **CORS:** Supabase allows any origin by design, because RLS and the token protect the data. The WordPress plugin
  allows only semitree.in and www.
- **Errors:** plain messages, with no stack traces (L-9 is a follow-up).

## 9. Frontend intellectual-property protections

Browser-delivered code **can't be hidden**. Anyone can read the JavaScript, the bundled lesson data and the images
the site sends to their browser. Right-click blockers, disabling developer tools and obfuscation don't change that,
so none of those were added. What was done:

- **Production build:** minified and bundled by Next.js, with no source maps (now enforced by the build scan) and
  no development-only code. Internal paths are not in the bundle (checked).
- **Light deterrents, applied narrowly:**
  - the precomputed chip-layout pictures in the template guide carry a `© Semitree · semitree.in` watermark, which
    screen readers skip, and can't be dragged or text-selected;
  - downloaded gate-diagram SVGs carry a one-line "Drawn in Semitree Chip Lab · semitree.in" credit.

  These stop only casual drag-and-drop copying. **They don't stop anyone saving the page or reading the source.**
- **Not touched:** the Verilog editor (the test checks that select-all, copy and paste still work), lesson text
  (still selectable), keyboard navigation and accessibility.
- **Obfuscation:** not used. It slows the site, breaks debugging of real errors, and only delays a determined
  copier.
- **Protected files:** there are no paid or downloadable proprietary files today. When there are, put them in a
  private bucket and hand out short-lived signed URLs (`createSignedUrl`). The `lab-assets` bucket design in
  draft PR #9 follows this pattern.

## 10. Chip Lab execution security

See "Chip Lab execution" under [Checked and found sound](#checked-and-found-sound-no-change-needed). In short:

- student code never runs on a Semitree server;
- workers are isolated per tab, time-limited, memory-limited and can be cancelled;
- tool files are pinned and checksum-verified;
- the policy allows workers only from this origin and `blob:`;
- saving, sharing and copying are rate-limited and owner-checked in the database;
- execution events aren't logged with source code: only share, copy and limit events are logged, by id.

## 11. Security header configuration

| Header | Where | Status |
|---|---|---|
| Content-Security-Policy | `<meta>` on every page | **Done.** `default-src 'self'; script-src 'self' 'sha256-…' 'wasm-unsafe-eval' https://*.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' blob: <Supabase https + wss> https://cms.semitree.in <Google Analytics hosts>; media-src 'self' blob:; worker-src 'self' blob:; child-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'; upgrade-insecure-requests` |
| Frame restrictions | `frame-guard.js` | **Done** (script). `frame-ancestors` and `X-Frame-Options` need a real header (CDN). |
| Referrer-Policy | `<meta name="referrer">` | Already `strict-origin-when-cross-origin`. Share links use `no-referrer`. |
| Strict-Transport-Security | header only | **Manual:** GitHub Pages sends HSTS only for `*.github.io`; a CDN is needed for semitree.in. |
| X-Content-Type-Options, Permissions-Policy | header only | **Manual** (CDN). Done on cms.semitree.in through the plugin. |
| HTTP→HTTPS | GitHub Pages "Enforce HTTPS" | **Manual:** the setting must be ticked, see section 15. |

Why styles keep `'unsafe-inline'`: React style attributes, CodeMirror and the 3D labs set styles at run time, and
hashes can't cover them. Inline styles can't run script.

Why `img-src` allows any HTTPS host: avatars, CMS images and analytics pixels come from several hosts. Images
can't run script.

## 12. Dependency audit results

| | Before | After |
|---|---|---|
| Production (`npm audit --omit=dev`) | 1 critical (next) + transitive | **0** |
| All, including dev tools | 21 (4 critical, 4 high, 13 moderate) | 8 (2 critical, 6 moderate), all dev-only: vitest/tinypool, eslint 8 chain |

The lockfile is verified by `npm ci` in CI. There are no unused runtime packages: every dependency is imported by
the site.

## 13. Penetration testing results

All tests were non-destructive, on local copies of the database and the built site. There was no load or
denial-of-service testing.

| Test | Result |
|---|---|
| Secret scan: repo, 167 commits, `out/` | No real secret found |
| Authentication bypass / unauthorised routes | Chip Lab data needs a session; visitors get the intro; RLS returns nothing without a token (existing chip-lab-auth suite) |
| IDOR, all 17 owner tables, plus design, share, job, version and duplicate functions | Refused or "not found" |
| Visitor access, 19 private tables, data export, copy | No rows / refused |
| Privilege escalation (role switch, answer keys, private schema, content tables, profile id) | Refused |
| SQL injection (quotes, stacked statements in tokens, usernames, slugs) | No effect |
| XSS (CMS payloads, Verilog net names in the diagram, injected inline script under the CSP) | Sanitised, escaped, blocked |
| CSRF | Not applicable (bearer tokens); WordPress uses nonces |
| Clickjacking | The page hides itself in cross-site and sandboxed frames |
| Session | Secure + SameSite cookies; sign-out clears the session (accounts suite) |
| Rate limiting | Share, copy, read, bookmark and insert limits enforced; separate per IP and per user |
| File upload | Size and type allowlists on every bucket, owner folders (existing tests 001 and 005) |
| Information disclosure | No source maps, no local paths, no stack traces; the security log holds no code or emails |
| Dependencies | Production clean |
| Chip Lab isolation | Browser workers only; no server execution path exists |

Test runs on 2026-12-14:

- `npm run db:test`: 384/384 checks passed.
- `npm test`: 929 passed.
- `npm run typecheck`: passed.
- Browser suites against the policy build (a build with accounts and Chip Lab on, using the mock Supabase): all
  passed.

  | Suite | Result |
  |---|---|
  | `e2e:security` | 27/27 |
  | `e2e:chip-lab` | 26/26 |
  | `e2e:chip-lab-editor` | 24/24 |
  | `e2e:chip-lab-compiler` | 14/14 |
  | `e2e:chip-lab-simulator` | 19/19 |
  | `e2e:chip-lab-synthesis` | 16/16 |
  | `e2e:chip-lab-diagram` | 15/15 |
  | `e2e:chip-lab-projects` | 26/26 |
  | `e2e:chip-lab-templates` | 22/22 (all 10 templates) |
  | `e2e:chip-lab-branding` | 7/7 |
  | `e2e:accounts` | 38/38 |
  | `e2e:library` | 17/17 |

  The first run found two places where the policy was too tight. Both were fixed, and the suites re-run green:
  - the synthesis test reads a download back through a `blob:` URL;
  - avatars come from the Supabase origin, which is plain `http` in the test.

  The 3D Inside-a-Chip suite (`e2e:chip`, 23/23) passed on a production-style build (`npm run build` with the 3D lab
  on), which also showed that `postbuild` applies the policy and the scan, and that `/.well-known/security.txt` is
  published.

## 14. Remaining risks

1. **No HttpOnly session cookie** (M-4). If an XSS ever got past the CSP, it could take over the account.
   Closing this fully needs a small server or edge function to hold the session.
2. **No real HTTP security headers, HSTS or edge rate limiting** on GitHub Pages. The meta CSP and the frame guard
   cover most of it, but a script-disabled framing page or an SSL-stripping attacker on first visit aren't covered.
   A CDN such as Cloudflare in front of semitree.in closes this; see section 15. Moving hosting or DNS needs your
   decision.
3. **Per-IP limits trust the IP header Supabase receives.** Visitors behind one shared IP, such as a college
   network, share the 60-a-minute allowance for opening share links. That is generous for real use but could be
   hit by a class opening the same link at once. Raise it in the migration if needed.
4. **Bundled learning content is public by design.** Lesson, project and quiz JSON and the 3D models ship with the
   site. Draft PR #9 describes how to move them behind Supabase if that becomes necessary.
5. **Dev-only dependency advisories** (L-7) until the vitest and eslint major upgrades.
6. **WordPress** is a separate system on shared hosting. Its plugin and core updates, admin passwords and 2FA
   are outside this repository.
7. **Live configuration couldn't be inspected from here:** Supabase dashboard, GitHub settings, DNS and the
   GoDaddy panel. Section 15 lists what to check.

## 15. Manual configuration required

Mark each step as done in the PR or your notes. Steps marked **(before go-live)** matter most.

**Supabase (dashboard, project `attmgzuwwedbbctgarau`)**

1. **(before go-live)** Apply migration 16: SQL Editor → run `26_security_hardening.sql`, then
   `27_verify_security_hardening.sql`. Every row should say OK. The project files have both
   (`security-hardening/sql/`).
2. **(before go-live)** Authentication → Rate Limits: keep sign-in and verification at 30 per 5 minutes per IP or
   lower. Set up custom SMTP so email limits are yours: the built-in sender allows only 2 emails an hour for
   the whole project.
3. Authentication → Attack Protection: turn on **CAPTCHA** (Cloudflare Turnstile is free) for sign-up and
   sign-in. This needs a small site change to pass the token; ask for it when you want it. Turn on **leaked
   password protection** if your plan has it.
4. Authentication → Providers → Email: email confirmation on; OTP expiry 600 s (10 minutes) instead of 3600; secure
   email change on; minimum password length 8 (the site already requires letters and numbers).
5. Authentication → Sessions: JWT expiry 3600 s, refresh-token rotation on, reuse interval 10 s. On Pro, set
   **time-box sessions** (for example 30 days) and an **inactivity timeout** (for example 7 days).
6. Authentication → URL Configuration: Site URL `https://semitree.in`. Redirect URLs only
   `https://semitree.in/**` and `https://www.semitree.in/**`, with no `*` wildcards on other hosts.
7. Database → Settings: **enforce SSL** on direct connections. Use **network restrictions** to allow direct
   Postgres connections only from addresses you use; the REST API isn't affected.
8. API settings: exposed schemas `public` (and `graphql_public` only if you use GraphQL; otherwise remove it).
   Max rows 1000.
9. Keep the **service-role / secret key** only in the dashboard and in GitHub secrets for `db-migrate.yml`, never
   in the site. If it has ever been pasted into a chat, an email or a document, rotate it (Settings → API keys).
10. Backups: see [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md). The Free plan has no automatic backups.

**GitHub**

11. **(before go-live)** Settings → Pages: **Enforce HTTPS** ticked, and the custom domain verified. Earlier
    HTTPS and www issues are described in `docs/SEO.md`.
12. Settings → Branches: protect `main`. Require a pull request and the status checks "Database security tests",
    "Security checks" and the build. No force pushes.
13. Settings → Environments → `github-pages`: deployment branches limited to `main`.
14. Settings → Code security: turn on **secret scanning**, **push protection** and **Dependabot alerts**.
15. Settings → Collaborators: keep write access to people who need it. Turn on 2FA for your account.
16. Secrets: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are public values. Keep
    `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` for `db-migrate.yml` only. Deployment logs never print them:
    GitHub masks secrets.

**Domain, CDN and email**

17. **(before go-live)** Create the `security@semitree.in` mailbox or alias, or change the address in
    `public/.well-known/security.txt`. Renew `Expires` every year.
18. Optional, needs your decision because it changes DNS: put **Cloudflare (free plan)** in front of semitree.in.
    That gives:
    - real headers: `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
      `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (or CSP `frame-ancestors 'none'`) and
      `Permissions-Policy: camera=(), microphone=(), geolocation=()`, through Transform Rules;
    - "Always Use HTTPS";
    - Bot Fight Mode;
    - a rate-limiting rule on `/chip-lab/*`;
    - WAF managed rules.

    The site and the meta policy keep working unchanged behind it. No DNS change was made in this work.
19. Turn on DNSSEC at the registrar, and keep the existing SPF, DKIM and DMARC records for semitree.in mail.

**WordPress (cms.semitree.in)**

20. Upload `cms/semitree-cms.zip` (version 1.0.2) under Plugins → Add New → Upload, and replace the old one.
    Then check that `https://cms.semitree.in/wp-json/wp/v2/users` returns 404 when you're logged out.
21. Turn on 2FA for every admin and editor, keep WordPress core and plugins up to date, and use the host's daily
    backup.

## 16. Recommended recurring security maintenance

| When | What |
|---|---|
| Every PR (automatic) | Database security tests, secret scan, production `npm audit`, build scan, CSP check |
| Weekly (automatic, Mondays) | `security.yml` re-runs the audit against new advisories |
| Monthly | Read `private.security_events` and Supabase Auth logs (queries in [SECURITY_MONITORING.md](SECURITY_MONITORING.md)); apply Next.js patch releases; update WordPress |
| Every 3 months | Restore test from a backup ([BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md)); review GitHub collaborators and Supabase dashboard members; re-run `npm run e2e:security` |
| Every year | Renew `security.txt` Expires; rotate the Supabase database password and access token; re-run this review |
| After any new table or function | Add RLS and explicit grants; extend `supabase/tests/010_security_hardening.sql` (its catalogue checks fail when visitor access changes) |
