# Tests

`smoke.py` drives the app in headless Chrome (local-only mode) and checks the plan editor, undo/redo, art following rooms, templates, export/import and quality switching. It also saves screenshots to `tests/out/`; open them and look, because a green run does not mean it looks right.

```
npm i three@0.128.0                      # one time, in the repo root
pip install playwright && playwright install chromium
THREE_DIR=$PWD/node_modules/three python3 tests/smoke.py
THREE_DIR=$PWD/node_modules/three python3 tests/smoke.py https://USER.github.io/gallery/   # against the live site
```

If Chrome is already installed: `CHROME=/usr/bin/google-chrome`.

Add a check here whenever you add behavior. Security checks for the cloud version are listed in SPEC.md section 9 and need a real Supabase project with test accounts; they are not part of this smoke test.

`node_modules/` and `tests/out/` should be in `.gitignore`.
