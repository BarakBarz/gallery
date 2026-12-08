# Tests

`smoke.py` drives the app in headless Chrome (local-only mode) and checks the plan editor, undo/redo, art following rooms, templates, export/import and quality switching. It also saves screenshots to `tests/out/`; open them and look, because a green run does not mean it looks right.

```
npm ci                                   # one time, in the repo root (installs three@0.128.0 among the dev tools)
pip install playwright && playwright install chromium
npm run serve &                          # the app uses ES modules, so it must be served over http
python3 tests/smoke.py http://localhost:8080/
python3 tests/smoke.py https://barakbarz.github.io/gallery/     # against the live site
```
Without a URL the script opens `site/index.html` as a file, which no longer works since the module split; always pass a URL.

The test reads and writes the app's old global names (`S`, `px`, `sel`...). Since Phase 1b these are provided by `site/src/test-hooks.js` (docs/DECISIONS.md ADR-010).

The plan screenshot sometimes shows a faint 150 px circle around the mouse (the tooltip radius) and sometimes not. That depends on browser event timing, also in the original app; it is not a regression.

## Unit tests
`npm test` runs `tests/unit/*.test.js` with `node --test`. They cover the pure modules: walls and openings, collision and walkability, layout import validation (`layout.js`), art following its room, snapping and doors (`edit.js`), undo and redo (`history.js`), and the upgrade of old saves (`state.js`).

If Chrome is already installed: `CHROME=/usr/bin/google-chrome`.

Add a check here whenever you add behavior. Security checks for the cloud version are listed in SPEC.md section 9 and need a real Supabase project with test accounts; they are not part of this smoke test.

`node_modules/` and `tests/out/` are in `.gitignore`.
