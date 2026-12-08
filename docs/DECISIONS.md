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
- **Consequences:** Plain function calls, easy to trace with "go to definition". Moving top-level code that calls another UI module would break loading; the rule is written in docs/ARCHITECTURE.md section 9.

## ADR-012: Strict type checking of JSDoc, ESLint with required docs
- **Status:** accepted (Phase 1b)
- **Context:** ADR-001 chose JSDoc types over TypeScript. Types only help if they are checked.
- **Decision:** `jsconfig.json` runs the TypeScript checker in `strict` mode over `site/src/` (`npm run typecheck`), with `THREE` declared as `any` in `globals.d.ts` (r128 has no matching type package). ESLint requires JSDoc with descriptions, parameter types and return types on every function declaration and every named function value; inline one-line callbacks are exempt as "trivially obvious" (CLAUDE.md). Lint, format check, type check, unit tests and the smoke test all run in CI before deploy.
- **Consequences:** Mistakes such as a wrong field name or a possibly missing room are flagged before the browser runs. Three.js calls are not type checked.
