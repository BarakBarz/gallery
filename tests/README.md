# Tests

`smoke.py` drives the app in headless Chrome (local-only mode) and checks the plan editor, undo/redo, art following rooms, templates, export/import and quality switching. It also saves screenshots to `tests/out/`; open them and look, because a green run does not mean it looks right.

```
npm ci                                   # one time, in the repo root (installs three@0.128.0 among the dev tools)
pip install playwright pillow && playwright install chromium
npm run serve &                          # the app uses ES modules, so it must be served over http
python3 tests/smoke.py http://localhost:8080/
python3 tests/smoke.py https://barakbarz.github.io/gallery/     # against the live site
```
Without a URL the script opens `site/index.html` as a file, which no longer works since the module split; always pass a URL.

`smoke.py` is also SPEC.md check 8 (local-only mode keeps working). The test reads and writes the app's old global names (`S`, `px`, `sel`...). Since Phase 1b these are provided by `site/src/test-hooks.js` (docs/DECISIONS.md ADR-010).

The plan screenshot sometimes shows a faint 150 px circle around the mouse (the tooltip radius) and sometimes not. That depends on browser event timing, also in the original app; it is not a regression.

`smoke.py` replaces `config.js` with empty values, so it always tests local-only mode, whatever the deployed config holds.

## Sign-in gate
`gate.py` (same setup, same arguments as `smoke.py`) tests the sign-in screens against a fake Supabase answered inside the test: signed out, email code with a bad email and a wrong code, unapproved, approved viewer, a server error with retry, the Google PKCE redirect and return (the `?code=` is exchanged and removed from the address, an `#invite=` fragment is kept), and the admin path with sign-out. It serves supabase-js from `node_modules`, which also checks the integrity hash in `site/src/storage/cloud-auth.js`. Screenshots: `tests/out/gate_*.png` (phone-sized first).

## Cloud storage and sync
`cloud.py` (same setup and arguments) tests Phase 3 against an in-memory fake of Supabase's tables and file storage (`fake_supabase.py`; it models requests and answers, not access rules, which `supabase/tests/` covers):
- **Check 9 (migration):** a local-only gallery with 2 paintings and 2 sculptures (`make_glb` builds small real GLB files) is uploaded with the button; the cloud row, the works rows and every file are checked (WebP at most 300 KB and 1600 px, 400 px thumbnail, GLB unchanged, content-hash paths), the local copy is still there, and a second "device" shows the same state and the same picture (the band with walls, art and sculpture; floor and ceiling shades are random per load).
- Loading by distance: the sculpture in the other room is downloaded only after walking there; walking away and back, or reloading, downloads nothing again (device cache).
- Offline: with the cloud unreadable, the device copy opens and the save mark says so.
- Saving: nothing is written before the 1.5 s debounce, then exactly once; a failed save shows an error and is retried; a save after another device saved asks the owner.
- Upload (3000 × 2000 PNG becomes 1600 × 1067 WebP plus 400 px thumbnail), GLB upload with the right type, a fake `.glb` refused, rename, delete with its files.
- Sign-out deletes the cached files and `gal-cloud` but keeps `gal`.
Screenshots: `tests/out/cloud_*.png`, including phone-sized ones.

## Database
The security checks (SPEC.md section 9, checks 1 to 5) live in `supabase/tests/`; see the README there.

## Unit tests
`npm test` runs `tests/unit/*.test.js` with `node --test`. They cover the pure modules: walls and openings, collision and walkability, layout import validation (`layout.js`), art following its room, snapping and doors (`edit.js`), undo and redo (`history.js`), the upgrade of old saves (`state.js`), and the sign-in input checks, role parsing and address-bar cleanup (`auth-rules.js`).

If Chrome is already installed: `CHROME=/usr/bin/google-chrome`.

Add a check here whenever you add behavior. Security checks for the cloud version are in `supabase/tests/` (database) and `gate.py` (screens).

`node_modules/` and `tests/out/` are in `.gitignore`.
