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
