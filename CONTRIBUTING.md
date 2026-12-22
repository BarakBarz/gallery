# Contributing

Whether you are the owner, a developer helping out, or Claude Code: the same rules.

## Run it
There is no build. Serve `site/` with any static server (module scripts need `http://`, not `file://`):
```
python3 -m http.server -d site 8080     # then open http://localhost:8080
```
Leave `site/config.js` empty to run in local-only mode (data in your browser).

## Test it
```
npm ci                                  # installs the pinned dev tools (and three for the smoke test)
npm run lint && npm run format:check    # mistakes, missing docs, formatting
npm run typecheck                       # JSDoc types, strict
npm test                                # unit tests (node --test, tests/unit/)
npm run serve &                         # static server on port 8080
python3 tests/smoke.py http://localhost:8080/    # browser smoke test (always local-only mode)
python3 tests/move.py http://localhost:8080/     # moving and resizing a hung artwork on a phone-sized touch screen
python3 tests/sculpture.py http://localhost:8080/  # the closer look at a sculpture (touch gestures, no double download)
python3 tests/gate.py http://localhost:8080/     # sign-in screens and invite links against a fake Supabase
python3 tests/cloud.py http://localhost:8080/    # cloud storage, sync, migration against a fake Supabase (needs pillow)
python3 tests/viewer.py http://localhost:8080/   # Share screen, invite links, viewer mode on a phone, against a fake Supabase
python3 tests/add.py http://localhost:8080/      # Add screen: review list, shared details, camera button, drag and drop
PGURL=postgres://... supabase/tests/run_local.sh # migrations + security checks, THROWAWAY Postgres only
```
`npm run format` fixes formatting. CI runs all of the above before every deploy (`.github/workflows/pages.yml`). A push to main whose files already passed in an earlier run, such as merging a checked pull request, deploys without running them again (docs/DECISIONS.md ADR-020). A change that touches only `.md` files runs only the secret scan and deploys nothing (ADR-026).
Open the screenshots in `tests/out/`. Green tests do not prove it looks right.

## Workflows
| File | When | What |
|---|---|---|
| `.github/workflows/pages.yml` | Every push and pull request | Checks, then deploys `site/` to GitHub Pages from `main`. Only the secret scan for a Markdown-only change |
| `.github/workflows/keepalive.yml` | Every three days, or by hand | Calls `public.keepalive()` so the free Supabase project is not paused (ADR-025). Needs migration `0005` and the repository variables `SUPABASE_URL`, `SUPABASE_ANON_KEY` |
| `.github/workflows/create-tag.yml` | By hand | Creates a phase tag and its release page |

## Code style
- ES modules, `const` by default, `===` always, no globals except `THREE` and `window.GALLERY_CONFIG`.
- Descriptive names. Constants in `UPPER_SNAKE_CASE`, functions and variables in `camelCase`, types in `PascalCase`.
- No inline `onclick` in HTML. Wire events in code.
- Every exported function and every non-trivial internal one has JSDoc: what it does, `@param` and `@returns` with types, and side effects. Every module starts with a header comment saying what it owns.
- Comments explain why, not what. Units go in names or comments (meters, degrees).
- Keep pure logic (geometry, edits, history) free of DOM and Three.js so it can be unit tested.
- Insert untrusted text with `textContent`, never `innerHTML`.
- One change per commit; small commits.

## Commits and versions
- [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`. Example: `fix(plan): keep art on the wall when a room is rotated`.
- [Semantic Versioning](https://semver.org/). Record every user-visible change in `CHANGELOG.md` ([Keep a Changelog](https://keepachangelog.com/) format) in the same commit.
- Tag each finished phase. Cloud sessions cannot push tags or create releases: use the "Create tag" workflow (Actions tab, or dispatched from a Claude Code session). It creates the tag if missing and a release page for it, and can be re-run safely.

## Pull request checklist
- [ ] Lint, format, unit tests and smoke test pass; screenshots checked.
- [ ] JSDoc added or updated; `docs/ARCHITECTURE.md` and `docs/DATA-MODEL.md` updated if structure or data changed.
- [ ] `CHANGELOG.md` updated. An ADR added if a decision was made.
- [ ] New tables have RLS and policies; no secrets in the diff (see `docs/SECURITY.md`).
- [ ] Works on a phone-sized viewport.

## Database changes
New numbered file in `supabase/migrations/`. Never edit one that has been applied. Comment every table, column that is not obvious, and every policy with the rule it enforces. Add checks for any new rule to `supabase/tests/security_checks.sql`, run `supabase/tests/run_local.sh` locally (CI runs it too), and after the owner applies the migration, have them run `security_checks.sql` in the SQL editor. See `supabase/tests/README.md`.
