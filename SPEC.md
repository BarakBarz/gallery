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
Guided tour, free-angle room rotation, guestbook, real-time co-editing, comments, payments. Do not start these unless asked. (Moving an artwork after hanging was moved into Phase 6 at the owner's request.)

Ideas the owner has heard and may ask for later, not planned: walk by tapping the floor, next and previous in the closer look, a "new since your last visit" mark, a sentence about each work in the child's words (needs a database column), hanging several works evenly on one wall, a 30-day trash for deleted works, setting the year of several works at once.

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

### Phases after the first release (requested by the owner, 2026-12-09)
Same rules as above: one phase per session, tests and docs in the same change, stop and report, tag `phase-6`, `phase-7`, `phase-8`. None of them changes the database or a stored shape, so no migration and no data upgrade is expected; if one turns out to be needed, stop and ask. All in-app text in Hebrew. Mobile first: check every new control on a phone-sized touch screen before desktop. Viewer mode stays read-only: anything that edits is hidden from viewers and refused by RLS anyway.

**6. Move a hung artwork (admin).** Today a hung image can only be removed and hung again.
- The artwork's menu (long press or right click on it, edit mode on) gets "✋ הזז יצירה". The artwork lifts: it stays visible but semi-transparent, and the help line says "הקש על קיר כדי לתלות כאן. ↩ לביטול". The next tap on a wall (or a pillar) hangs it there, centered on the tap point, keeping its id, work, size and label. A tap on the floor, Escape, the menu's "↩ החזר למקומו", or leaving the gallery view puts it back unchanged. Same interaction as lifting a pedestal, so it feels familiar.
- The new place follows the same rules as hanging a new work: position 0.03 m off the wall along its normal, clamped so the frame stays inside the wall segment and below the ceiling, `rid` set to the room the wall belongs to, `pl` set when it is a pillar. Put the placement math in a pure function (in `edit.js` or a new pure module) and unit test it: wall, pillar, a different room, near a corner, near the ceiling.
- The same menu also lets the admin change the size of a hung artwork (the three hang sizes, 0.6, 1.0, 1.6 m), without moving it.
- One move or one resize is one undo step. Saving goes through `save()` as every other edit (cloud: the 1.5 s debounce).
- Hidden in viewer mode. Works in local-only and cloud mode.
- Acceptance: unit tests for the placement rules; a browser test (extend `tests/smoke.py` or add `tests/move.py`) that hangs a work, moves it to another wall in another room, checks `p`, `n`, `rid` and that undo puts it back, cancels a move, resizes, and checks that a viewer sees no move option. Screenshots of the lifted state on a phone. Docs: GUIDE-he.md section 4, ARCHITECTURE section 4 (art and rooms), CHANGELOG.

**7. Closer look at a sculpture (everyone).** Today tapping a sculpture shows only its name and year.
- Tapping a sculpture (edit mode off; always for a viewer) opens the `#work-view` overlay with the sculpture alone on a neutral background, lit evenly, with its name and year.
- One finger or mouse drag rotates it freely in every direction (trackball style: the drag turns it around the screen's axes, so any side can be brought to the front, including the bottom). Two-finger pinch or the mouse wheel zooms, between fitting the whole sculpture and about 4× closer. A two-finger twist rolls it. Double tap or a "⟲ איפוס" button returns to the start view. ✕, Escape or the back gesture closes it.
- Start view: the sculpture turned as it stands on its pedestal (the pedestal's rotation `r`), centered on its bounding box and scaled to fit the screen (the pedestal's scale `s` does not matter here).
- Performance (CLAUDE.md hard rule 3): reuse the one WebGL renderer (phones limit the number of contexts): while the overlay is open, render a small separate scene into it and pause the gallery's own rendering. Reuse the already parsed model (clone the object, share geometry and materials); if it is not loaded yet, take the file from `media.js` (device cache first, so no extra download for a visitor who already saw it). Render only when something moved. Free everything on close.
- Keep the rotation and zoom math in a pure module (no DOM, no Three.js), unit tested: drag to rotation, zoom clamps, reset.
- Acceptance: unit tests for the math; a browser test on a phone-sized touch screen that opens a sculpture as a viewer, drags (the orientation changes), pinches (the distance changes within limits), resets, closes, and checks that the gallery renders again and that no file was downloaded twice. Screenshots. Docs: GUIDE-he.md (owner and viewer parts), ARCHITECTURE section 8b, CHANGELOG.

**8. Getting around faster (everyone).** Two small features in one phase.
- **Jump from the map.** On the map (viewer) or in the plan editor (admin), choosing a work's dot takes you to stand in front of it and returns to the gallery view. Viewer: a tap on a dot (within 24 px). Admin: a long press on a dot (500 ms), because a tap there selects or drags a room. The standing point is 1.8 m in front of an image along its wall normal, facing it, or 2 m from a pedestal toward its room's center, facing it. If that point is not walkable (`isWalkable`), try nearer points, then points around it, and finally the room's center. Put this in a pure function next to `isWalkable` in `layout.js` and unit test it, including a work in a narrow corridor and one behind a pillar.
- **Running.** Desktop: hold Shift to run. Touch: a "🏃" toggle next to the joystick (on until tapped again), and running also when the finger is pulled beyond the joystick's edge. Running speed 5.5 m/s (walking is 3). At the 0.05 s frame cap a step is 0.275 m, still less than the 0.3 m player margin, so collision with the 0.2 m walls stays safe; keep this true if the speed changes, and say so in a comment.
- Acceptance: unit tests for the standing point; a browser test that jumps to a work in another room as a viewer (position, facing, gallery view shown) and as an admin (long press), and that running covers about 1.8× the distance of walking in the same time without passing through a wall. Docs: GUIDE-he.md section 2 and the viewer part, ARCHITECTURE sections 7 and 8b, CHANGELOG.

**9. A figure that really walks (everyone).** Requested by the owner on 2026-12-09, after Phase 8. Start it only after Phase 8 is merged, because both change `controls.js`. Today the third-person figure is a cylinder with a head that glides and turns instantly.
- **Model.** One rigged human figure in a GLB file with three clips: idle, walk, run. License CC0 (no attribution needed), from a known free source (for example Quaternius or Kenney). Budget: at most 1 MB, about 10,000 triangles, one skinned mesh, one texture of at most 1024 px. Kept in the repo under `site/assets/avatar/` with a `LICENSE.txt` naming the source, author and license. Served by GitHub Pages, never from Supabase storage, so it costs no egress. See ADR-030.
  - Chosen by the owner on 2026-12-11: five figures from Quaternius's Ultimate Animated Character Pack in `site/assets/avatar/`: `knight.glb` (the default), `casual.glb`, `worker.glb`, `suit.glb`, `doctor.glb`, each with a preview picture (`knight.png`, ...). All already slimmed (only `Idle`, `Walk`, `Run`; 200 to 330 KB; quantized with `KHR_mesh_quantization`, which r128's `GLTFLoader` reads) and with the skin set to a light tone. `LICENSE.txt` lists every change. They share one skeleton and the same clip names, so one code path plays them all.
  - Trap: in a quantized skinned mesh the geometry's bounding box is meaningless (positions are normalized to -1..1). Measure the figure from its bones: the highest bone is the neck, and the big head adds about 55% of that height. Scale the figure to about 1.7 m (it is about 3 units tall as delivered). Changed to 1.5 m at the owner's request on 2026-12-11, after seeing it live.
- **Choosing a figure (every visitor).** A "🧍 דמות" button, shown only in third person, opens a small strip of the five preview pictures with Hebrew names (אביר, יומיומי, פועל, בחליפה, רופא צעיר). A tap swaps the figure at once, keeping its place, facing and motion. The choice is this visitor's own, remembered on the device (`localStorage`, key `gal.avatar`, value the file name without `.glb`); an unknown or missing value means the Knight. It is not part of the gallery's saved state and goes to no database. Touch first: 44 px targets, the strip fits a 360 px screen, Escape or a tap outside closes it.
- **Loading.** Load only the chosen figure's file, on the first switch to third person or when it is picked; keep each parsed figure for the session so switching back costs nothing, through the existing `GLTFLoader` (one parse, kept for the session). Until it is ready, and if loading fails, show today's simple figure; a failure only writes a console warning. First person never downloads it.
- **Walking that looks real.** Play the clips with `THREE.AnimationMixer` (core three.js r128, no new library).
  - Blend idle, walk and run by the speed the player really moved this frame, after collision, not by the stick. Pushing into a wall slows the steps instead of walking in place.
  - Playback rate = real speed / the clip's own speed (stride length / cycle time, measured once per clip and written as a named constant with a comment), so the feet do not slide.
  - Short speed ramps: full speed after about 0.2 s, standing after about 0.12 s, in both first and third person.
  - Decided by the owner on 2026-12-11 while building: third person walks at 1.6 m/s and runs at 3.2 m/s (first person keeps 3 and 5.5), so the short-legged figures can step naturally with their feet gripping. See ADR-031. Keep the Phase 8 rule: the largest step per frame stays below the 0.3 m player margin.
  - The figure turns toward where it walks gradually (shortest way round, about 0.15 s for a half turn), not at once.
  - Update the mixer only when the figure is visible; nothing runs in first person or while the sculpture view is open. No allocations per frame.
- **Camera.** In third person the camera follows smoothly (about 0.15 s lag) and the wall check from today stays, done on the smoothed position, so it still never passes through a wall. When the camera is pulled closer than about 0.9 m, the figure becomes semi-transparent so it does not hide the view.
- **Pure logic.** Speed ramps, clip weights, playback rate and turn smoothing go in a new pure module `site/src/gait.js` (no DOM, no Three.js), unit tested: weights always sum to 1, stopping goes back to idle, a blocked step lowers the speed, angle wrap-around (turning from 170° to -170° goes the short way), the per-frame step limit.
- No stored shape changes, no database change, nothing new in viewer rules (movement is the same for everyone).
- Acceptance: unit tests for `gait.js`; a browser test `tests/avatar.py` on a phone-sized touch screen: switch to third person, the model loads (a test hook exposes clip weights and playback rate), the joystick walks (walk weight leads, rate matches speed), running (run weight leads), letting go (idle within 0.5 s), walking into a wall (the speed and rate drop, no passing through, the camera stays out of the wall), first person (no request for the model file), a missing model file (the simple figure is shown, no error on screen), and choosing a figure (the strip opens, a pick swaps the figure without moving it, only that figure's file is downloaded, and the choice is still there after a reload). `tests/getaround.py` still passes, adjusted only for the speed ramp if needed. Screenshots of idle, walk and run, on a phone first. Docs: ARCHITECTURE sections 7 and 9 (new module and asset), DECISIONS ADR-030, GUIDE-he.md (the walking part: third person and choosing a figure), CHANGELOG. Tag `phase-9`.

**10. New menus (requested by the owner, 2026-12-21).** A redesign of every menu, one stage per pull request, each checked by the owner before the next. Mobile first; all text in Hebrew; viewers stay read-only.
1. Main menu (bottom bar on phones, side rail on wide screens), and the add, works and settings screens. See ADR-032.
2. Works screen with search and filters, and editing one work.
3. Date, age and description fields (needs a migration).
4. Uploading several works with shared details; drag and drop on a computer.
5. Menus for hanging, a hung work and a sculpture.
6. Building editor and templates.
7. Sharing, sign-in and viewer mode. The sign-in screen already matched the design, so it is unchanged; sharing got quick choices and a send button, and the closer look got previous and next.

## 11. Known limits to tell the owner honestly
- Free project pauses after a week without activity; restore is possible for a limited time.
- 1 GB of files and 5 GB of monthly downloads. Images are cheap, scans are not.
- Free email sending is limited until custom SMTP is configured.
- Anyone approved can forward the app link, but cannot enter without their own approved email.
- A person who was approved keeps access until the owner removes them.
