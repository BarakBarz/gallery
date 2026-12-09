# Security

Content: a child's artworks. Treat it as private family material.

## What is public and what is not
| Item | Visibility |
|---|---|
| Repository and the site code | Public (free GitHub Pages requires it) |
| Supabase project URL and `anon` key | Public by design. Safe only because every table and file is protected by row-level security and storage policies |
| `service_role` key | Must never exist in the repo, the site, chat, or CI logs |
| Artworks, models, layout, viewer list, invites | Private. Readable only by an admin or an approved viewer |

## Controls
1. **Access in the database.** RLS is enabled on every table. Reads need `is_admin()` or `is_viewer()`. Writes need `is_admin()`. Signed-out requests get nothing. The client UI hides controls, but never is the control. Table rights are granted explicitly (`0002_api_grants.sql`), only to signed-in users and never on `admins`; they only let a request reach the policies.
2. **Private storage.** The bucket is private. Files are fetched through signed URLs that live 30 minutes and are used at once; the app never shows or stores a signed URL. Upload, update and delete are admin only. Object names are content hashes under `works/<id>/`; `objectPath` refuses ids or extensions that could leave that folder.
3. **Identity.** Only providers that verify the email: Google and the email one-time code. Password and anonymous sign-in are off. Viewers are matched on the verified lower-case email in the JWT.
4. **Invites.** 256-bit random token from `crypto.getRandomValues`, only its SHA-256 hash is stored, 24-hour lifetime set by the database clock, limited uses (1 to 100), revocable. The link carries the token in the URL fragment so servers never see it; the app moves it to `sessionStorage` (this tab only) and removes it from the address bar before it connects to anything, so it is not in Google's redirect, the history or a copied address (ADR-023). It leaves the browser only in the body of the redeem request, and is forgotten right after. The admin sees a new link once; the database cannot show it again. Redemption is a single database function (`redeem_invite_status`, which says why a link was refused, ADR-021), so there is no separate server to attack. Admins and already approved viewers who open a link spend no use.
5. **Sign-in screens are not the control.** With a backend configured, `gate.js` shows the app only when `my_role()` answers `admin` (full app) or `viewer` (viewer mode), and otherwise a sign-in, invite-refused or no-access screen. Viewer mode hides the editing controls and makes saving a no-op (ADR-022), but RLS is what refuses a viewer's writes. That only chooses what to show; a user who bypasses it in the browser still gets nothing from the database. Google returns through the PKCE flow (a one-time `?code=` exchanged by the library), and the app removes it from the address bar right away. Email sign-in uses a typed one-time code, not a link. The Supabase library is pinned and integrity-checked (ADR-013).
6. **Admin is granted only by SQL** in the Supabase console. Nothing in the app can create an admin.
7. **Least privilege functions.** Security-definer functions fix `search_path` to empty and use schema-qualified names. Anonymous callers have no execute rights, with one exception: `keepalive()` (`0005_keepalive.sql`), which reads no table and only answers `true`, so the keep-alive workflow can reach the database signed out (ADR-025). A security check asserts it stays the only one.
8. **Content handling.** Anything from the database or a file name is inserted into the page as text, never as HTML. This includes work names, years and labels.
9. **Upload limits.** File size and MIME allow-list on the bucket; client-side checks before upload (images over 25 MB and models over 30 MB refused, models must start with the GLB header). Images are re-encoded in the browser, which also drops their metadata (for example the GPS position a phone photo may carry).
10. **Copies on the device.** Files the device has shown are kept in Cache Storage, and the last gallery state in IndexedDB `gal-cloud`, so returning visits cost no downloads and the gallery opens offline. Both are deleted when the user signs out (ADR-019). They are readable by anyone who uses that browser profile, like any page the browser has shown. The gate offers the offline copy only to the same signed-in account, and only when the role check could not reach the server; it grants nothing in the database. When a viewer's read comes back empty and `my_role()` no longer says `viewer`, both copies are deleted and the page returns to the gate.
11. **Saves cannot fake their version.** `gallery.updated_at` is set by a database trigger, so a client cannot hide a conflicting save behind a made-up timestamp (`0003_storage_sync.sql`).
12. **Error messages reveal nothing new.** The Hebrew messages (`error-rules.js`, ADR-024) are chosen in the browser from the answer's status and text; they say what kind of problem happened (no internet, server down, quota, expired sign-in, refused), which the browser already knows. Advice that points to the Supabase dashboard is shown only to the admin.
13. **The keep-alive workflow holds no secret.** It uses the repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY`, which are public like `site/config.js`, runs with no GitHub token permissions (`permissions: {}`), and sends only the `apikey` header.

## Supabase settings that are part of security
Not in the repo, so check them by hand in the dashboard:
- Authentication, Sign In / Providers: only Google and Email are on. Anonymous sign-ins off. Phone off.
- Email: the "Confirm signup" and "Magic Link" templates both contain `{{ .Token }}` (the code) and no link, so people sign in by typing a code (first-time addresses get "Confirm signup").
- URL Configuration: Site URL and Redirect URLs list only the Pages URL (plus `http://localhost:8080/` for testing, if wanted).
- Google OAuth consent screen: "In production".

## Known limits (be honest with the owner)
- An approved viewer keeps access until removed, and can be removed at any time. Already issued signed URLs work until they expire (30 minutes). A removed viewer's open tab keeps showing what it already loaded until its next read of the cloud (on return to the tab after 10 minutes, or a reload); then it is sent to the gate and the device copies are deleted.
- Anyone who holds an active link can use it, up to its limit, within 24 hours. Send links privately, keep the limit small, and revoke a link sent to the wrong place.
- An approved viewer can save images they can see. This is a viewing tool, not copy protection.
- A removed viewer keeps the files already cached on their device until they sign out or clear the browser. The database refuses them everything new at once.
- Anyone can try to sign up with an email, which triggers a verification mail to that address. They get no access, but it is a nuisance vector. Add a CAPTCHA if abuse appears.
- Free email sending is rate limited until custom SMTP is configured.
- The free project pauses after about a week without activity. The keep-alive workflow prevents that as long as it runs; GitHub disables it after 60 days without commits (with an email first). A paused project shows "the server does not answer" to everyone until the owner presses Restore. Nothing is lost while paused.
- When a free quota is used up, Supabase may restrict the project (requests refused with 402) until the next month or until usage drops. The app says so; it cannot prevent it beyond the warnings before uploads.

## Checklist before each release
- [ ] No keys or tokens in the diff (search for `service_role`, `sb_secret`, `eyJ`). `tests/unit/no-secrets.test.js` (SPEC.md check 7) scans every file for a service_role JWT or a secret key on every run.
- [ ] New tables have RLS enabled and policies tested with an unapproved account.
- [ ] Acceptance checks 1 to 7 and 10 in SPEC.md section 9 still pass (6 and 10 in `tests/gate.py` and `tests/viewer.py`). Checks 1 to 5 in the database: run `supabase/tests/security_checks.sql` in the SQL editor after every database change; every row must say PASS (85 rows since `0005`; CI runs the same file on a local stand-in on every push).
- [ ] The last run of "Keep Supabase awake" in the Actions tab succeeded.
- [ ] Dependencies pinned to exact versions; CDN scripts only from trusted hosts.

## Reporting a problem
This is a private family project. Tell the owner directly; do not open a public issue containing details of an access problem.
