# Decision records

Format: short ADRs (context, decision, consequences). Add a new one whenever a choice is made that someone could reasonably question later. Never edit an accepted record; supersede it with a new one.

## ADR-001: Plain JavaScript, native modules, no build step
- **Status:** accepted (module split happens in Phase 1b)
- **Context:** The owner is not a developer and wants a human to be able to open the code and change it with little risk. A bundler and framework add tooling the owner would need to maintain.
- **Decision:** Vanilla JavaScript with native ES modules, typed through JSDoc and `// @ts-check`, formatted by Prettier, linted by ESLint, tested with `node --test` and Playwright. Three.js r128 stays a global script.
- **Consequences:** Edit a file, reload the page. Editors flag mistakes without compiling. Some modern syntax conveniences from bundled setups are not available.

## ADR-002: Rooms are axis-aligned rectangles; walls are derived
- **Context:** Free-form rooms would need polygon walls, door placement on arbitrary edges, and harder collision.
- **Decision:** Rooms are rectangles. Walls and openings are computed from them (`calcGeo`). Overlapping rooms merge; corridors open where they touch.
- **Consequences:** Simple, robust editing, L-shapes by overlap. Rotation only in 90-degree steps. Free-angle rotation would need a new engine.

## ADR-003: Art is attached to a room and follows it
- **Context:** Moving or resizing a room must not strand its art.
- **Decision:** Artworks, pedestals and doors store `rid`. `applyEdit` recomputes their positions from a snapshot (see ARCHITECTURE section 4).
- **Consequences:** Predictable behavior, no drift while dragging. Art lives in world coordinates, so a bug in the mapping shows as misplaced art.

## ADR-004: Undo is whole-state JSON snapshots, 10 deep
- **Context:** The state is small and edits are infrequent.
- **Decision:** Snapshot `{layout, artworks, pedestals}` as JSON. Cap 10 for undo and for redo. The works library is excluded.
- **Consequences:** Trivial to reason about. Deleting a work from the library cannot be undone.

## ADR-005: Hosting on GitHub Pages, data on Supabase Free
- **Context:** Must be free, shareable by link, and private.
- **Decision:** Static site on GitHub Pages; Postgres, private storage and auth on Supabase. Alternative considered: Cloudflare (Pages, R2, D1), which has more storage headroom and no inactivity pause but more parts to assemble. MongoDB Atlas rejected: no file storage and not reachable directly from the browser.
- **Consequences:** Repository is public. Supabase Free pauses after a week of low activity and limits storage (1 GB) and downloads (5 GB per month).

## ADR-006: Invite links grant permanent approval of the visitor's verified email
- **Context:** The owner wants family to open one link, sign in once, and never need the link again, while strangers cannot get in.
- **Decision:** Admin creates 24-hour links with a use limit. Redeeming adds the signed-in verified email to `viewers`. Removal revokes it.
- **Consequences:** A forwarded link can add people until it expires or fills, hence the default limit of 5.

## ADR-007: Local-only mode stays
- **Decision:** With empty `config.js` the app runs entirely in the browser as it does today.
- **Consequences:** Development and tests need no backend. The storage layer needs a clean interface with two adapters.

## ADR-008: Single gallery row in the database
- **Decision:** Layout, artworks and pedestals live in one `gallery` row (id = 1). Works are separate rows plus files.
- **Consequences:** Simple writes, no merge logic, valid because there is a single admin. Revisit if multiple editors are ever needed.

## ADR-009: Files are cached on the client by object path
- **Context:** Signed URLs change on every request, so the HTTP cache never helps, and egress is capped.
- **Decision:** Immutable, content-hashed object names, plus a client cache keyed by path.
- **Consequences:** Returning visitors download each file once, protecting the monthly download budget.

## ADR-010: Legacy global names kept for the smoke test
- **Status:** accepted (Phase 1b)
- **Context:** `tests/smoke.py` was written against the single-file app and reads and writes its globals (`S`, `px`, `sel`, `undo`, `SX`...). Modules have no globals. Phase 1b must prove "no change in behavior", and the clearest proof is the same test passing unchanged.
- **Decision:** `site/src/test-hooks.js` defines those names on `window` as getters, setters and function aliases onto the real state and functions. App code never uses them.
- **Consequences:** The smoke test stays the reference for behavior. The names are visible in the browser console; that exposes nothing new, because the browser already holds all of this data and access control lives in the database. When the smoke test is next rewritten, it can switch to the real names and this file can go.

## ADR-011: UI modules may import each other
- **Context:** Panels, the plan editor, the 3D menu and the "after a change" steps call each other (the plan opens the room panel, the room panel closes the plan, both save and record history). Forcing a strict one-way graph would need an event bus or callback registration, which is harder to follow for a non-developer.
- **Decision:** Pure modules and `state.js` stay acyclic and DOM-free. UI modules may import each other, including in cycles, under one rule: no module calls into another while it is being loaded (only inside functions that run later). `main.js` wires the toolbar and starts everything.
- **Consequences:** Plain function calls, easy to trace with "go to definition". Moving top-level code that calls another UI module would break loading; the rule is written in docs/ARCHITECTURE.md section 10.

## ADR-012: Strict type checking of JSDoc, ESLint with required docs
- **Status:** accepted (Phase 1b)
- **Context:** ADR-001 chose JSDoc types over TypeScript. Types only help if they are checked.
- **Decision:** `jsconfig.json` runs the TypeScript checker in `strict` mode over `site/src/` (`npm run typecheck`), with `THREE` declared as `any` in `globals.d.ts` (r128 has no matching type package). ESLint requires JSDoc with descriptions, parameter types and return types on every function declaration and every named function value; inline one-line callbacks are exempt as "trivially obvious" (CLAUDE.md). Lint, format check, type check, unit tests and the smoke test all run in CI before deploy.
- **Consequences:** Mistakes such as a wrong field name or a possibly missing room are flagged before the browser runs. Three.js calls are not type checked.

## ADR-013: supabase-js as a pinned, integrity-checked script, loaded only with a backend
- **Status:** accepted (Phase 2)
- **Context:** SPEC.md section 6 asks for supabase-js v2 from jsDelivr at an exact version. ADR-001 rules out a bundler. Local-only mode must keep working offline and unchanged (CLAUDE.md hard rule 5).
- **Decision:** `storage/cloud-auth.js` adds the UMD build (`dist/umd/supabase.js`, version 2.120.0) as a classic script only when `site/config.js` has values, with a Subresource Integrity hash and `crossorigin="anonymous"`. The same version is a dev dependency, used for JSDoc types and served to the browser tests.
- **Consequences:** If the CDN ever serves different bytes, the browser refuses them and the gate shows its connection error instead of running unknown code. Upgrading means changing the version in two places (`cloud-auth.js`, `package.json`) and recomputing the hash; the gate test fails if they disagree.

## ADR-014: Security checks run inside the database, by impersonating API roles
- **Status:** accepted (Phase 2)
- **Context:** SPEC.md section 9 asks for checks with a signed-out client, an unapproved account, an approved viewer and the admin. Real test accounts need real inboxes or Google accounts, and their tokens would have to be handled outside the app. RLS is what actually protects the data, and it can be exercised directly.
- **Decision:** `supabase/tests/security_checks.sql` switches to the `anon` or `authenticated` role and sets `request.jwt.claims` exactly as the API does, for made-up identities, runs each check, and rolls every test row back. The owner runs it in the SQL editor; CI runs it on a throwaway Postgres with a small stand-in for Supabase's `auth` and `storage` schemas (`supabase_stub.sql`). The browser side (sign-in screens, role routing, PKCE return, address-bar cleanup) is tested against a fake server in `tests/gate.py`.
- **Consequences:** Every policy is tested on every push without touching the real project, and the owner can rerun the same file after any database change. The stub is only as faithful as its few definitions (copied from Supabase); the run in the real project is the one that counts. HTTP-level behavior of the real Supabase API (signed URLs, rate limits) is not covered here and is checked by hand in later phases.

## ADR-015: Phase 2 gate: admins keep the local gallery, viewers wait for Phase 4
- **Status:** accepted (Phase 2)
- **Context:** Phase 2 adds sign-in and role detection; cloud storage is Phase 3 and viewer mode is Phase 4. Something must show for each role in between.
- **Decision:** An admin gets the full app exactly as before, still saving to this browser's IndexedDB. An approved viewer sees "approved, the gallery opens here soon". Everyone else sees the no-access message. The app starts only for an admin, so non-admins never see the editor.
- **Consequences:** After Phase 2 is deployed, the live site needs sign-in, and the owner sees their own device's gallery only after the admin bootstrap SQL has run. The migration must be applied before Phase 2 reaches `main` (otherwise everyone gets the connection error), and the bootstrap right after the owner's first sign-in; in between, the owner sees the no-access screen. Data in the browser is untouched throughout.

## ADR-016: Sculptures and full-size images load by distance; no Draco compression
- **Status:** accepted (Phase 3)
- **Context:** The owner has about 20 sculptures scanned with Scaniverse, GLB files of about 5 MB each (about 100 MB together), and about 100 paintings. Supabase Free allows 5 GB of downloads a month. A visitor who downloads every sculpture on arrival spends 100 MB, waits a long time on a phone, and holds every scan's textures in the phone's memory at once. The owner asked to load sculptures only when approaching their room, and said Draco compression is not needed.
- **Decision:** `updateStreaming` (`artworks.js`) loads a sculpture when the visitor is within 5 m of its room's rectangle (0 m: inside), and frees it beyond 15 m; the gap avoids reloading at a boundary. Images use the same rule: a 400 px thumbnail everywhere, the full image near. Freed files come back from the device cache (ADR-009), not the network. No Draco: GLB files are stored as uploaded; models above 8 MB get a warning that suggests simplifying the scan, above 30 MB they are refused.
- **Consequences:** A first visit costs only what the visitor walks to: thumbnails (a few MB for 100 paintings) plus the rooms they enter. A sculpture appears a moment after entering its room on the first visit (5 MB on a phone connection takes a few seconds); later it comes from the cache. Phone memory holds only nearby scans. Revisit Draco or texture resizing if scans grow well beyond 8 MB.

## ADR-017: Local gallery stays untouched; migration is a button, re-runnable, and replaces the cloud layout
- **Status:** accepted (Phase 3)
- **Context:** SPEC.md section 6: a one-time admin button uploads what the device holds, and must not delete the local copy. CLAUDE.md hard rule 6: existing data must keep loading. A long upload on a phone can be interrupted.
- **Decision:** Cloud mode never writes or deletes IndexedDB `gal`. Its own offline copy lives in a separate database, `gal-cloud`. The button keeps each work's id, skips works already in the cloud, and replaces the cloud's layout, hung works and pedestals only after every work uploaded; otherwise it reports what failed and the next press continues. It asks before replacing.
- **Consequences:** Pressing the button again is always safe. The owner can still open the local gallery by emptying `site/config.js` (local-only mode). Clearing the browser data is the only way `gal` goes away, and that is the owner's choice.

## ADR-018: Saves build on a version stamped by the database
- **Status:** accepted (Phase 3)
- **Context:** One admin, but possibly on two devices (phone and computer). The whole gallery is one row (ADR-008), so a save from a device with an old copy would silently overwrite newer work from the other device. SPEC.md: never silently lose edits.
- **Decision:** A trigger stamps `gallery.updated_at` with the database clock on every write (`0003_storage_sync.sql`); clients cannot set it. A save is `update ... where updated_at = <the value this device built on>`; the first save is an insert. If no row matches, the save queue stops and the owner chooses: keep this device's version (overwrite) or load the cloud's.
- **Consequences:** No lost edits without a question, with no merge logic. The question appears only when two devices really edited in between. The offline copy remembers both the edits and the version they build on, so edits made offline survive a closed tab and are checked the same way when the connection is back.

## ADR-019: This device's cloud copies are deleted on sign-out
- **Status:** accepted (Phase 3)
- **Context:** Files are cached on the device to protect the download budget (ADR-009) and the gallery is kept for offline use. The content is a child's artworks; a family computer or a borrowed phone may be shared.
- **Decision:** Signing out (from the settings panel or a gate screen) deletes the Cache Storage `gallery-files-v1` and the IndexedDB `gal-cloud` before the session ends. The local-only gallery `gal` is not touched. If the role check cannot reach the server, the gate offers to open the admin's own offline copy; writes still need the database's approval when the connection is back.
- **Consequences:** After signing out, the next sign-in on that device downloads the files again (counted against the monthly budget). A device that is never signed out keeps the files, as any browser keeps what it has shown.

## ADR-020: A push to main does not repeat checks its files already passed
- **Status:** accepted
- **Context:** Every pull request runs the full checks (about 6 minutes, mostly the browser tests). Merging it pushes to main, which ran them all again on the very same files before deploying, so the owner waited twice for nothing.
- **Decision:** The first job of `pages.yml` compares the pushed commit's tree hash (git's name for an exact set of files) with the commits of the last 20 successful runs of the workflow. On a match it skips `check` and `database` and deploys. No match, any other event, or an API error runs the full checks.
- **Consequences:** A merge of an up-to-date, checked pull request deploys in about a minute. If main moved on before the merge, the files differ and everything runs as before. A pull request run tests GitHub's merge of the branch into main of that moment; matching on the branch's own tree is the same set of files whenever the branch already contained main, which is the usual case here.

## ADR-021: Redemption says why it failed; the database sets the link's expiry
- **Status:** accepted (Phase 4)
- **Context:** SPEC.md asks for a clear Hebrew message per failure (expired, full, revoked, invalid), but `redeem_invite` from `0001_init.sql` answers only true or false, and an applied migration must not be edited. The 24-hour lifetime was to be computed by the browser, whose clock can be wrong.
- **Decision:** `0004_invites.sql` adds `redeem_invite_status(token)`, which answers `ok`, `expired`, `full`, `revoked`, `invalid` or `no_email`, and redefines `redeem_invite` as `redeem_invite_status(...) = 'ok'` (same signature), so one rule serves both. `invites.expires_at` defaults to `now() + 24 hours`; the app no longer sends it.
- **Consequences:** The reasons tell a stranger only what the holder of a link may know anyway (the link is real but old, full or cancelled); the token is 256-bit random, so guessing is not a concern. An admin who inserted rows by hand could still set any expiry; that is an admin's right. Re-running `0001` alone would put the old body of `redeem_invite` back; run `0004` after it, as `run_local.sh` does.

## ADR-022: Viewer mode is the same app with editing hidden, not a second app
- **Status:** accepted (Phase 4)
- **Context:** Viewers need walking, looking, the view toggle, a map and a closer look at works, and nothing that edits. A separate viewer page would duplicate the world and controls code.
- **Decision:** One flag, `session.readOnly`, set before the controls are wired, plus a `viewer` class on `<body>`. CSS hides the editing controls; `save`, `undo` and `redo` return at once; the plan only pans and zooms; a tap on a work opens `work-view.js`. The settings panel stays for viewers with only graphics quality (per device, so a phone can choose low) and sign-out, which SPEC.md section 6 did not list but a viewer needs. The closer look also opens for the admin when editing is off.
- **Consequences:** Little new code, and every fix to walking or rendering reaches viewers too. Hiding is cosmetic: a viewer who un-hides a button in the browser gets a refusal from RLS, and nothing is lost. New editing controls must get the `edit-only` class or a `body.viewer` rule, or they will show to viewers (harmlessly, but confusingly); `tests/viewer.py` lists the ones it checks.

## ADR-023: The invite token waits in sessionStorage during sign-in
- **Status:** accepted (Phase 4)
- **Context:** Google sign-in leaves the page and comes back to the address given as `redirect_to`. Putting the token in that address would send it to Google and Supabase servers and into their logs, which the fragment design exists to avoid.
- **Decision:** On load, before connecting to Supabase, the gate moves a well-formed token from the `#invite=` fragment to `sessionStorage` and removes the fragment with `history.replaceState`. It is read after sign-in and removed as soon as it is used, refused, or not needed (admin or approved viewer). A network error keeps it for "נסו שוב".
- **Consequences:** The token travels only in the URL fragment of the shared link and in the body of the one redeem request. `sessionStorage` belongs to one tab, so opening the link in one tab and signing in in another loses it; the visitor opens the link again. Malformed fragments are removed from the address but ignored.

## ADR-024: Errors are named by kind in one pure module, and worded for the reader
- **Status:** accepted (Phase 5)
- **Context:** Before Phase 5 almost every failure said "check the connection". On a free Supabase project the likely causes are different and need different actions: the device is offline (wait), the project was paused after a week unused (the owner presses Restore), a free quota was used up (the owner deletes files or waits for next month), the sign-in expired (sign in again). supabase-js reports these in several shapes: PostgREST errors carry no HTTP status (it sits next to them), storage errors answer 400 with the real status as text in `statusCode`, and a failed `fetch` is a TypeError or a message with status 0.
- **Decision:** `error-rules.js` (pure, unit tested) maps any of these to one of eight kinds (`classifyCloudError`) and gives the Hebrew text per kind and audience (`cloudErrorMessage`, `saveErrorText`, `viewerErrorText`). Database calls attach their answer's status to the error (`requestError` in `storage/cloud-auth.js`); failed downloads carry their status and are reported through `onDownloadError`. Only the owner's messages mention the Supabase dashboard; viewers are told to try later or to tell the owner; the sign-in gate, before the role is known, speaks to anyone. Short warnings sit in the `#sync` mark, and tapping them shows the full text. Uploads are checked against the free 1 GB before sending (`checkStorageRoom`), and the settings panel warns at 80% and when a first visit gets heavy (`quotaWarnings`).
- **Consequences:** A paused project and a server outage look the same from the browser (no answer, or 5xx, or 540), so the message names both. What Supabase answers when a quota is exceeded (402 with "exceed_..._quota") is taken from its documentation and community reports, not seen on this project; an answer in another shape falls back to the general message, never to a wrong specific one. Retries and the offline copy are unchanged; only the words changed.

## ADR-025: A signed-out keep-alive function, called every three days by GitHub Actions
- **Status:** accepted (Phase 5)
- **Context:** A free Supabase project is paused after about a week without activity (SPEC.md section 7). A family gallery can easily go a week unvisited. Signed-out callers can do nothing in this database by design, so a plain request with the public key would only be refused, and it is not documented whether a refused request counts as activity.
- **Decision:** `0005_keepalive.sql` adds `public.keepalive()`, a `security invoker` SQL function that runs `select true` and reads no table, executable by `anon`. `.github/workflows/keepalive.yml` calls it every three days with the public key (repository variables `SUPABASE_URL`, `SUPABASE_ANON_KEY`), sending only the `apikey` header because new publishable keys are not JWTs. The run fails with a specific message on 404 (migration not run), 401/403 (wrong key), 402 (quota) and 540 (already paused). The security checks assert that `keepalive` is the only function `anon` may execute.
- **Consequences:** Anyone who knows the public key can call `keepalive()` and learn that the project is up, which the site's own requests show anyway; it returns nothing else and costs a trivial query. Supabase does not publish exactly what counts as activity, so the owner checks after a week that the project stays active (SETUP-he.md, step 5). GitHub disables scheduled workflows in a public repository after 60 days without commits and emails first; the owner re-enables it with one button. Opening the gallery also counts as activity.

## ADR-026: A Markdown-only change runs only the secret scan
- **Status:** accepted
- **Context:** Every pull request ran the full checks (about 6 minutes), also when it changed only `.md` files. None of those checks reads Markdown: lint and the type check read JavaScript, the format check skips `*.md` on purpose, the unit, browser and database tests run the code and the SQL. The site publishes only `site/`, which holds no Markdown. The one check that does read every file is the secret scan (`tests/unit/no-secrets.test.js`, SPEC.md check 7), and a pasted key in a document is a realistic mistake.
- **Decision:** The first job of `pages.yml` lists the changed files (`git diff` from the pull request's base, or from the commit before a push). If every one ends in `.md`, the `check` job runs only the secret scan, `database` is skipped, and nothing is deployed. A new branch, a manual run, an empty or failed diff, or any other file counts as a code change and runs everything.
- **Consequences:** A documentation change is checked in well under a minute. Markdown that the app or a test someday reads would need this rule revisited. A deploy is never skipped for a change that touches anything outside `.md` files.

## ADR-027: A lifted artwork stays in the saved state; one placement rule for hanging and moving
- **Status:** accepted (Phase 6)
- **Context:** Moving a hung painting needs a "lifted" state between the menu and the wall tap, which the visitor may also abandon (floor tap, Escape, the plan, edit mode off). Hanging a new work only kept the height inside the wall; a frame could stick out past a corner, a door or a pillar edge. Moving makes that easier to hit, since the owner taps anywhere on any wall.
- **Decision:** Lifting only sets `session.carriedArtworkId` (runtime, never saved). The artwork keeps its place in `state.a` and is drawn see-through until a wall tap changes its `p`, `n`, `rid` and `pl` in one undo step. Cancelling just clears the id. Where a frame goes is one pure function, `placeOnWall` in `hang.js`, used for new works and for moves: centered on the tap, then kept on the tapped face (wall piece minus 0.1 m at each end, lintel, or pillar side), with the old height rule. The face travels from `buildWorld` to the pick on each wall mesh (`userData.face`). Resizing keeps the place and only re-applies the height rule, because the face is not saved with the artwork.
- **Consequences:** A cancelled move cannot lose or duplicate a painting, saves nothing and needs no undo; a reload or sync in the middle simply shows it where it hung. New hangs near corners now land a little away from the tap, which is the intended change. Paintings hung before Phase 6 are not adjusted, and a resize to "large" near a corner can still stick out (the owner can move it). If walls change how they are built in `world.js`, `wallFace`, `lintelFace` and `pillarFace` must change with them.

## ADR-028: The closer look at a sculpture borrows the gallery's renderer and canvas
- **Status:** accepted (Phase 7)
- **Context:** A sculpture needs its own small 3D view, with turning and zooming, over the gallery. A second `WebGLRenderer` would mean a second WebGL context; phones allow only a few, and losing one blanks the gallery. Drawing into an offscreen target and copying it to a 2D canvas costs a copy per frame and a resize dance. Turning by Euler angles, or orbiting the camera around a fixed up direction, cannot bring the bottom of a scan to the front smoothly.
- **Decision:** One renderer and one canvas. While the view is open, `body.sculpture-open` lifts `#c3` above the gallery's controls, the overlay becomes see-through around its own buttons, and `main.js` draws the small scene (only after a change) instead of the gallery, which is paused. The camera stays still and the sculpture turns as a quaternion, every gesture applied in screen space (trackball). The model is a clone of the gallery's parsed copy when there is one, else parsed from `media.js` and freed on close. The math lives in the pure `inspect-rules.js`.
- **Consequences:** No extra context, no extra memory for a loaded model, no download for a file on the device, and an idle phone draws nothing. The gallery stops walking and streaming while the view is open, which is intended. CSS z-order now matters: anything new that must stay above the gallery canvas during the view needs a z-index above 19, and anything that must be hidden by it, below. If the gallery ever frees a model while the view shows its clone (a sync rebuild), Three.js uploads the shared geometry again on the next draw; nothing breaks.

## ADR-029: Decode Draco and Meshopt compressed GLB files
- **Status:** accepted
- **Context:** Sculptures made by scanning or from a photo by AI tools are often saved with Draco or Meshopt mesh compression. Three.js r128's GLTFLoader rejects such a file unless a decoder is set, so the model opened in other online viewers but its pedestal stayed empty in the gallery (only a `console.warn`).
- **Decision:** `index.html` loads `DRACOLoader.js` and `libs/meshopt_decoder.js` from the same three@0.128.0 package as the loader. `artworks.js` makes one shared GLTFLoader with both decoders; the Draco decoder (JS wrapper and WASM, about 300 KB) is fetched from the same CDN only when the first Draco file is parsed. Both are optional: if a script did not load, plain files still work. KTX2/Basis textures are not supported: r128 has no classic-script KTX2Loader, and such files are rare from these tools.
- **Consequences:** Uploaded files are kept as they are (no re-encoding), so compressed files keep saving storage and download quota. A three.js upgrade must change all three script URLs and `DRACO_DECODER_PATH` together. The browser tests serve every `three@0.128.0/examples/` file from `node_modules`.

## ADR-030: The walking figure is a free CC0 model kept in the repo
- **Status:** accepted (2026-12-09, owner's choice; built in Phase 9)
- **Context:** The owner wants the third-person figure to walk like a person. Options: a figure built from shapes in code with swinging limbs (no file, but looks like a toy), a free ready-made rigged model with idle, walk and run clips, or a custom figure (needs rigging and animation work).
- **Decision:** Free rigged human models under CC0, at most 1 MB each, stored under `site/assets/avatar/` with a license file and served by GitHub Pages. The owner picked five from the same pack (Knight by default); each visitor chooses one, remembered on their device only, so there is no stored-shape or database change. Played with three.js's own `AnimationMixer`; clip blending and playback rate follow the speed the player really moved, from a pure module `gait.js`. Loaded only on the first switch to third person; the old simple figure stays as the fallback.
- **Consequences:** About 1.5 MB more in the site (well inside the 1 GB Pages limit), but a visitor downloads only the figure they use, and no Supabase egress. No license obligations. The look is a generic person, not the child's own; a custom figure can be added later if it has the same three clips. First-person visitors download nothing new.

## ADR-031: Third person walks slower than first person
- **Status:** accepted (2026-12-11, owner's choice; Phase 9)
- **Context:** The gallery moves fast (3 m/s walking, 5.5 m/s running; a person walks about 1.4 m/s). The figures have short legs: their walk clip carries the body about 0.9 m/s and the run clip about 1.65 m/s at playback rate 1. For the feet to grip at the first-person speeds the clips would play about four times faster, which looks frantic. Playing them slower lets the feet slide.
- **Decision:** Third person has its own speeds, 1.6 m/s walking and 3.2 m/s running. Playback rate is always the real speed over the clip's own speed (so the feet grip), now a little under 2. First person keeps 3 and 5.5 m/s.
- **Consequences:** Switching to third person feels slower; first person stays the quick way around, and the map's jump to a work is quicker still. Both speeds are below the first-person ones, so the per-frame step limit in `layout.js` holds without change. A figure set with longer legs would allow faster third-person speeds; re-measure the clip speeds in `gait.js` then.

## ADR-032: One main menu, a bottom bar on phones and a side rail on wide screens
- **Context.** Upload, the works list and settings shared one bottom panel, and the top bar held unlabelled buttons. The owner asked for a menu redesign, done in stages (SPEC.md section 10, Phase 10).
- **Decision.** One `#nav` element, restyled by a media query (at least 900 by 500 px). Three screens: add (`#add`), works (`#lib`) and settings (`#sp`). The rail lies over the 3D view instead of shrinking the canvas, so picking and the renderer's size are unchanged.
- **Consequences.** On a phone the bottom 70 px belong to the menu; the joystick, the run button and the status lines sit above it. On wide screens the rail covers the right edge of the view.

## ADR-033: A work's date and description are new optional fields; the plaque keeps `y`
- **Context.** Menus stage 3 adds a date and a description to each work. Old works have only `y`, free text such as "2024" or "גיל 6", shown on the plaque. The site deploys on merge, and the owner runs migrations by hand, so the new code may reach the site before the database has the columns.
- **Decision.** Two optional fields, `dt` (`YYYY-MM-DD`) and `ds` (text, at most 1000 characters), in columns `works.made_on` and `works.description` (`0006_work_details.sql`). `y` stays the plaque text; picking a date only fills an empty `y` with its year. If the database answers that a column is missing (42703 or PGRST204), `storage/cloud-data.js` reads and writes without the two columns for the rest of the visit, and the work editor says that dates and descriptions stay on the device.
- **Consequences.** No saved data changes and nothing breaks before the migration. A date and the plaque can disagree if the owner edits one of them; that is allowed, the plaque is what visitors read. Age is not computed from the date, because the gallery does not store a birth date.
