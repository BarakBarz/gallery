# Virtual Gallery: guide for Claude Code

Read this file, then use `MAP.md` (next section) to find what else to read. SPEC.md is the source of truth for what to build and in which order; read only the section your task needs.

## Read only what the map names
- Before any task, read the two indexes at the top of `MAP.md`, then only the section of your task. Open only the files, functions and doc sections that it names. The commands are at the top of `MAP.md`.
- If the map is not enough, search first (`grep`), then open the smallest part that answers the question. Then fix the map.
- Update `MAP.md` in the same commit as the code when you add, move, rename or delete a file, a main function, a data field, a dependency or a trap.
- The map says where things are. It links to `docs/` for how and why. Do not copy facts between them.

## What this is
A private 3D virtual gallery of a child's artworks. Visitors walk through rooms and corridors (first person or simple third-person avatar), see 2D works framed on walls and 3D sculptures on pedestals. The owner (admin) edits the building in a top-down plan editor and uploads works. Family and friends only view.

The owner is not a developer. Explain decisions briefly in plain language, in Hebrew when talking to them. Keep all in-app text in Hebrew, RTL.

## Current state
- `site/index.html` holds markup and styles; the code is in ES modules under `site/src/` (split in Phase 1b, see docs/ARCHITECTURE.md section 9). Three.js r128 from a CDN. Local-only mode keeps the state in the browser's IndexedDB (database `gal`); with a backend, the admin's gallery lives in Supabase (Phase 3, docs/ARCHITECTURE.md section 8). The older single-file version is published as a Claude artifact.
- Main parts: layout engine (`layout.js`, `computeGeometry`: rooms as rectangles, walls and openings computed from them), room edits (`edit.js`, `applyRoomEdit`), world build (`world.js`, `buildWorld`), artworks and pedestals (`artworks.js`), 3D input and picking (`controls.js`) and menus (`art-menu.js`), undo/redo (`history.js`, 10 steps, snapshots of layout + artworks + pedestals), top-down plan editor (`plan.js`, `drawPlan`), room panel, templates, layout export/import, quality levels.
- State shape (`state` in `state.js`, the `S` of the docs): `{w: works[], a: artworks[], p: pedestals[], L: {rooms[], doors[]}, q: quality}`. Artworks and pedestals carry `rid` (the room they belong to) and move with their room when the room is edited.

## Hard rules
1. No secrets in the repo, ever. Only the Supabase project URL and the `anon` key may be committed (public by design). Never ask for, store or use the `service_role` key. Deploy tokens go in GitHub Secrets.
2. Access control lives in the database (RLS and storage policies), never only in client code. Every new table gets RLS enabled in the same migration.
3. Mobile first. Test phone-sized viewports before desktop. Keep it smooth on mid-range phones: compress images, reuse textures, avoid per-frame allocations.
4. Free tiers only. Respect: Supabase Free (1 GB file storage, 5 GB egress per month, 500 MB database, project pauses after a week of inactivity), GitHub Pages (site up to 1 GB). Do not add paid services.
5. Without a configured backend (`site/config.js` has empty values) the app must keep working in local-only mode exactly as today. This is also how you test.
6. Do not break existing users' data. Anything stored in IndexedDB today must still load, and Phase 3 migrates it to the cloud on request.
7. Outside Phase 1b, do not rewrite or reformat whole files. Make focused changes. Phase 1b is the one planned restructuring (split into modules, see SPEC.md section 10 and docs/ARCHITECTURE.md section 9); do it there, not earlier or piecemeal.
8. Documentation is part of the work, not an afterthought. A change is not done until the docs listed under "Documentation rules" are updated in the same commit.

## How to work
- Work in the phases of SPEC.md section 10, in order. One phase per session. Stop at the end of each phase and report.
- Before committing: run the tests (see `tests/README.md`), look at screenshots of the 3D view and the plan view, and check the browser console for errors.
- Commit small, with clear messages. Push to `main` only after tests pass; `main` auto-deploys to GitHub Pages. Tag each finished phase (`phase-1`, `phase-2`, ...) so the owner can roll back.
- Database changes go in new numbered files under `supabase/migrations/`. Never edit an applied migration. The owner runs migrations in the Supabase SQL editor unless you have been given CLI access.
- If something in SPEC.md is unclear or looks wrong, say so and ask. Do not guess on anything touching security or the owner's data.

## Code conventions (target, enforced from Phase 1b)
The goal: a developer can open any file, understand it quickly, and change it by hand with little risk of breaking something.
- Plain JavaScript with native ES modules. No framework, no bundler, no build step. Three.js r128 stays a global script. See docs/DECISIONS.md ADR-001.
- Types through JSDoc with `// @ts-check` on every module and a `jsconfig.json` (`checkJs: true`). No TypeScript migration.
- Prettier for formatting and ESLint for mistakes (`no-undef`, `no-unused-vars`, `eqeqeq`, `prefer-const`, plus the jsdoc plugin requiring docs on functions). Both run in CI before deploy; a failure blocks the deploy.
- Naming: `camelCase` for variables and functions, `PascalCase` for types, `UPPER_SNAKE_CASE` for constants. Descriptive names, no single-letter globals. Put units in names or comments.
- No inline `onclick` or other handler attributes in HTML. Wire events in code, so renaming a function is caught by the linter.
- Keep logic that does not need the browser (geometry, edits, history, validation) in pure modules with no DOM and no Three.js imports, and unit test it with `node --test`.
- One state shape, defined once in `state.js` with JSDoc typedefs that match docs/DATA-MODEL.md.
- Text from users or the database is inserted with `textContent`, never `innerHTML`.
- Commits follow Conventional Commits. Versions follow SemVer.

## Documentation rules
Follow widely used conventions, and keep every item below current in the same commit as the code change.
1. **JSDoc on every function** (exported or not, unless trivially obvious): one-line purpose, `@param` with type and unit, `@returns`, `@throws` if relevant, and any side effects (DOM, scene, storage, network). Use `@typedef` for the data shapes.
2. **Module header comment** at the top of every file: what it owns, what it must not do, what it depends on.
3. **Inline comments explain why**, not what: the reason for a number, an ordering constraint, a workaround, a trap.
4. **docs/ARCHITECTURE.md** when structure, geometry rules, coordinate conventions or data flow change.
5. **docs/DATA-MODEL.md** when any saved or database shape changes, including invariants and migrations.
6. **docs/DECISIONS.md**: add an ADR (context, decision, consequences) for any choice someone could reasonably question later. Never rewrite an accepted ADR; supersede it.
7. **docs/SECURITY.md** when access, auth, storage or invites change, and run its release checklist.
8. **CHANGELOG.md** (Keep a Changelog) for every user-visible change, under Unreleased until released.
9. **SQL**: a comment on every table, every non-obvious column, every function, and every policy stating the rule it enforces.
10. **README.md** and **CONTRIBUTING.md** when setup, commands or workflow change.
11. **User-facing Hebrew guide** (Phase 5) written for a non-developer: what each screen does and how to invite or remove people.
At the end of every phase, list which docs you updated, and say if you left any out and why.

## Things that are easy to get wrong
- Signed storage URLs change on every request, so the browser cache never hits. Cache downloaded files yourself (Cache Storage or IndexedDB) keyed by object path, and give uploaded files unique immutable names. This protects the 5 GB egress budget.
- `auth.jwt() ->> 'email'` is the identity used for the viewer allow-list. Only providers that verify the email may be enabled (Google, email one-time code). No password sign-in, no anonymous sign-in.
- Invite tokens: 256-bit random, only the SHA-256 hash is stored, the link carries the token in the URL fragment (`#invite=...`) so it never reaches server logs, and the app removes it from the address bar right after reading it.
- Camera in third person must not clip through walls. Collision uses wall boxes computed in `buildWorld`; keep that in sync with any geometry change.
- Rooms are axis-aligned rectangles. Rotation is in 90-degree steps only. Free-angle rotation would need a different wall engine; do not attempt it unprompted.
- Google OAuth consent screen must be set to "In production" or only listed test users can sign in. Verify this during setup.
