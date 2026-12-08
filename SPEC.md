# Virtual Gallery: specification for the cloud version

Goal: take the working single-file gallery (`site/index.html`) and make it a shared, private, free-to-run web app. The owner edits; invited family and friends view. Hosting on GitHub Pages, data and files on Supabase Free.

## 1. Roles
| Role | Who | Can |
|---|---|---|
| Admin | The owner's Google account(s) listed in `public.admins` | Everything: edit building, upload works, hang art, create invite links, see and remove viewers |
| Viewer | Emails in `public.viewers` (not revoked) | Walk the gallery, open works. No edit UI, no writes |
| Nobody | Signed out, or signed in but not approved | Sees only a sign-in / invite screen. No data, no files |

Admin is granted only by running SQL in the Supabase console. The app can never grant it.

## 2. Authentication
- Providers enabled: Google OAuth, and Email one-time code (6 digits). Disabled: email+password, anonymous sign-ins, every other provider.
- Use the one-time code, not a magic link (mail scanners consume links and cross-device opening fails). The Supabase email template must include the code token.
- PKCE flow. Redirect URLs allow-list contains the Pages URL only (plus `http://localhost:*` for dev).
- Identity for access checks: the verified email in the JWT, lower-cased.
- Supabase's built-in mail sender is heavily rate limited and meant for testing. Before real use, configure custom SMTP with a free provider (for example Resend). Say so during setup; do not assume it works at scale.

## 3. Invite flow (the heart of privacy)
1. Admin opens "Share" in the app, sets a label (optional) and max people (default 5, range 1 to 100), and creates a link. The link is valid 24 hours.
2. The app generates 32 random bytes (base64url), computes SHA-256 in the browser, inserts only the hash into `public.invites` with `expires_at = now() + 24h`, and shows the link once: `https://<pages-url>/#invite=<token>`. Admin can copy it. It cannot be shown again. Admin can create any number of links.
3. A visitor opens the link. The app reads the token from the fragment, stores it in `sessionStorage`, and removes it from the address bar with `history.replaceState`.
4. Visitor signs in with Google or the email code.
5. After sign-in the app calls `rpc('redeem_invite', {p_token})`. On success the visitor's email is stored in `public.viewers` permanently and the token is cleared. On failure show a clear Hebrew message (expired, full, revoked, invalid).
6. Next visits need no link: signed-in approved email goes straight in.
7. Signed in, no approval, no token: show "אין לך גישה. בקש קישור הזמנה."
8. Admin screen lists links (label, created, expires, used/max, status) with a revoke button, and lists viewers with a remove button. Removing a viewer sets `revoked = true`; the same person can come back only with a new link (redeeming un-revokes them).

Revocation takes effect immediately for database reads (RLS). Signed file URLs already issued keep working until they expire, so keep their lifetime short (10 to 60 minutes).

## 4. Data model
See `supabase/migrations/0001_init.sql` (draft, verify per section 9).
- `gallery` (single row, id = 1): `layout` = `S.L` (rooms, doors), `artworks` = `S.a`, `pedestals` = `S.p`.
- `works`: one row per uploaded work. `kind` is `image` or `model`. `path` and `thumb_path` point into the private bucket `gallery`. `id` is the client id already used by `S.a[].w` and `S.p[].m`.
- Bucket `gallery` is private, 30 MB per file, mime allow-list.
- Quality setting (`S.q`) is per device: keep it in localStorage, not in the database.

## 5. Files
- Images: on upload, resize in the browser to at most 1600 px on the long side, encode WebP (fall back to JPEG), target about 300 KB. Also create a 400 px thumbnail. Reject originals over 25 MB before processing.
- 3D models: GLB only. Warn above 8 MB and suggest simplifying the scan; reject above 30 MB. Do not promise this is enough for large high-resolution scans. Ask the owner how heavy their scans are before investing in Draco compression.
- File names: `works/<id>/<contenthash>.<ext>`, immutable. Upload with a long `cacheControl`.
- Read through batched signed URLs (`createSignedUrls`), lifetime 30 minutes. Load images with `crossOrigin = 'anonymous'`.
- Because signed URLs change each time, keep a client cache keyed by object path (Cache Storage or IndexedDB) so a returning visitor downloads each file once.
- Egress budget: Supabase Free allows 5 GB per month. Log the size of what a first full visit downloads and show it to the owner.

## 6. App changes
- Add `site/config.js` with `window.GALLERY_CONFIG = {supabaseUrl, supabaseAnonKey}`. Empty means local-only mode (current behavior).
- Load `@supabase/supabase-js` v2 from jsDelivr, pinned to an exact version.
- Boot sequence: local-only if no config. Otherwise get session; none: sign-in/invite screen; has session: call `my_role`; `admin`: full app with sync; `viewer`: viewer mode; `none`: no-access screen.
- Viewer mode hides: settings, upload, edit mode, undo/redo, the plan editor button, nail and hang menus, pedestal menus. Keeps: movement, POV/third-person toggle, a read-only plan view with the dots and tooltips (nice for orientation), and opening a work for a larger look.
- Admin sync: load the `gallery` row and `works`; render. After any change, save with a 1.5 second debounce (upsert id = 1). Show a small saved/saving/error indicator. If a save fails, keep local changes and retry; never silently lose edits. Undo history stays client-side.
- Offline cache for the last loaded state so the gallery opens instantly and survives a bad connection.
- Migration: a one-time admin button "העלה את מה ששמור במכשיר לענן" that reads IndexedDB `gal`, compresses and uploads each work, writes `works` and `gallery`, and shows progress. Do not delete the local copy automatically.
- Work metadata (name, year) editing keeps working and syncs.

## 7. Hosting and CI
- `.github/workflows/pages.yml` deploys `site/` to GitHub Pages on every push to `main`. The owner enables Pages with source "GitHub Actions".
- `.github/workflows/keepalive.yml` pings the project every 3 days so the free project is not paused. Uses repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Whether an anonymous request counts as enough activity is not guaranteed: check the project's activity after a week and, if needed, make the ping do something an authenticated-free query can do, or tell the owner to open the app weekly.
- The repo is public (required for free Pages). Treat everything in it as public.

## 8. Not in scope now
Moving an artwork after hanging, guided tour, free-angle room rotation, guestbook, real-time co-editing, comments, payments. Do not start these unless asked.

## 9. Acceptance checks (run them, report results)
Security (use two test accounts: one approved viewer, one unapproved; plus a signed-out client):
1. Signed out: every select on `gallery`, `works`, `viewers`, `invites` returns no rows or an error. Storage object fetch fails.
2. Signed in, not approved: same as above. `my_role()` returns `none`.
3. Approved viewer: can read `gallery`, `works`, and download files via signed URLs. Cannot insert, update or delete in any table or in storage. Cannot read `viewers` or `invites`.
4. Admin: can do all of the above and write.
5. `redeem_invite`: valid token adds the viewer once; same email again does not consume a use; expired, revoked, full and invalid tokens return false and change nothing; a removed viewer is restored by a new valid token.
6. The token never appears in server-visible URLs, and is gone from the address bar after load.
7. No `service_role` key anywhere in the repo or the built site.

Functional:
8. Local-only mode (empty config) passes the existing smoke test in `tests/`.
9. Migration from IndexedDB uploads all works and the gallery looks identical afterwards.
10. A viewer on a phone-sized viewport can walk, look, switch view, and open a work, with no edit controls visible.

## 10. Phases (one per session, stop and report after each)
0. Owner setup (see `SETUP-he.md`): Supabase project, Google OAuth, GitHub repo and Pages, repository variables. You help verify it.
1. Put `site/` on GitHub Pages unchanged. Confirm it loads and the smoke test passes against the live URL.
1b. Readability and documentation, with no change in behavior. Split `site/index.html` into the modules of docs/ARCHITECTURE.md section 9 (inline script moves out, markup and styles stay). Remove inline handlers. Rename cryptic globals. Add JSDoc, `@ts-check` and `jsconfig.json`, Prettier, ESLint (with the jsdoc plugin), `package.json` scripts (`lint`, `format:check`, `test`), `node --test` unit tests for the pure modules (`layout`, `edit`, `history`, plus validation of imported layouts), and a CI workflow that runs lint, format check, unit tests and the smoke test before deploying. Fill in function-level JSDoc and module headers everywhere. Bring docs/ARCHITECTURE.md and docs/DATA-MODEL.md in line with the real code. Acceptance: smoke test passes unchanged, 3D and plan screenshots match the pre-refactor ones, lint and format checks are clean, every function has JSDoc, no `onclick=` attributes remain, and the app still runs from a static server in local-only mode. Do this before any cloud work.
2. Apply the migration. Add config, sign-in (Google and email code), role detection and the gating screens. Admin bootstrap by SQL. Run security checks 1 to 4.
3. Storage layer: upload with compression, works table, gallery sync, signed URLs with client cache, offline cache, migration button. Checks 8 and 9.
4. Invites and viewers: admin Share screen, redeem flow, viewer mode. Checks 5, 6, 7, 10.
5. Hardening: keep-alive, error and quota messages, final test pass, the Hebrew user guide for a non-developer, and a last check that every document under `docs/` matches the code.

Documentation is required in every phase, per the "Documentation rules" in CLAUDE.md.

## 11. Known limits to tell the owner honestly
- Free project pauses after a week without activity; restore is possible for a limited time.
- 1 GB of files and 5 GB of monthly downloads. Images are cheap, scans are not.
- Free email sending is limited until custom SMTP is configured.
- Anyone approved can forward the app link, but cannot enter without their own approved email.
- A person who was approved keeps access until the owner removes them.
