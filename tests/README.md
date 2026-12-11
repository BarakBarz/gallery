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

## Moving a hung artwork
`move.py` (same setup and arguments as `smoke.py`, local-only mode) tests Phase 6 on a phone-sized touch screen. Long presses are real touch events sent through the Chrome DevTools protocol, so the app's 550 ms long-press timer opens the menu. A painting on a wall of room 1: the menu offers "✋ הזז יצירה" and the three sizes; lifting shows the help line and leaves the painting in place; a floor tap, Escape, "↩ החזר למקומו" and opening the plan each put it back without an undo step; a tap on the right wall of room 2 hangs it there (`p`, `n`, `rid`, `pl`, same id, work and size, one undo step); undo puts it back, redo moves it again, and a reload shows the new place; on the pillar it stays on the tapped face; near a corner the frame is kept clear of the side wall; "גדול" resizes in place (height kept below the ceiling, one undo step, undo restores); with edit mode off there is no move option. The viewer side (no move or resize option for a viewer) is in `viewer.py`. Screenshots: `tests/out/move_*.png` (the lifted painting, the painting in room 2, the resize menu).

## Closer look at a sculpture
`sculpture.py` (same setup and arguments) tests Phase 7 against the fake Supabase of `cloud.py`, signed in as a viewer on a phone-sized touch screen; touches are real multi-finger touch events sent through the Chrome DevTools protocol. A tap on a sculpture opens it with name, year, ✕ and "⟲ איפוס", turned as on its pedestal (`r` = 0, 90, 0) at zoom 1; nothing is drawn while nothing moves, so the gallery is paused (the renderer's frame counter `R3` stands still). A one-finger drag turns it; a pinch zooms in, stops at 4× and back at the fit; a two-finger twist rolls it; a double tap and the reset button return to the start view; ✕, the back gesture (the page stays) and Escape close it, and the gallery draws again. A sculpture in the other room, not yet loaded, is downloaded once for the closer look and not again when walking there; the near one, already loaded, is not downloaded again. Then on a desktop in local-only mode: mouse drag turns, the wheel zooms within the limits, a double click resets. Last, compressed files: `tests/fixtures/figure-draco.glb` and `figure-meshopt.glb` (the same figure, compressed with `gltf-transform draco` and `gltf-transform meshopt`) must load with all four parts, and the Draco one shows in the closer look. `make_figure` builds a small GLB of colored boxes so a turn shows in the screenshots: `tests/out/sculpture_*.png`.

## Getting around faster
`getaround.py` (same setup and arguments) tests Phase 8. Every animation frame is given exactly 1/60 s of app time (an init script wraps `requestAnimationFrame`), so speeds are measured per frame and do not depend on how slow the software-rendered browser is. Before and after pressing, it waits by frame count (the renderer's `R3`), not by the clock: since Phase 9 the speed eases in and out, and a slow machine would otherwise carry the last run's speed into the next measurement. A viewer (fake Supabase of `cloud.py`, phone-sized touch screen) opens the map: a drag that starts on a dot pans without jumping, a tap on the dot of the sculpture in room 2 shows the gallery with the player 2 m from it toward the room's center, facing it. The admin (local-only, touch) hangs a painting in room 2: in the plan editor a short tap on its dot only selects the room, a long press jumps (1.8 m in front, facing it, no room moved, no undo step), and a press that drifts does not jump. Running on touch: the joystick past its edge and the 🏃 toggle give 5.5 m/s against 3 for walking. Desktop: Shift + W against W alone, then running into two walls with the longest step the app allows (0.05 s): the player stops 0.3 m or more from the wall and never reaches the next room. Screenshots: `tests/out/getaround_*.png`.

## Walking figure
`avatar.py` (same setup and arguments) tests Phase 9. Frames get exactly 1/60 s of app time, as in `getaround.py`, and the test waits by frame count (the renderer's `R3`), not by the clock, because the software renderer draws fewer than 60 frames a second. On a phone-sized touch screen in local-only mode: first person still walks 3 m/s and requests no figure file; third person shows "🧍 דמות" and loads the Knight once; the joystick walks at 1.6 m/s (walk clip leads, playback rate = speed / the walk clip's own speed, about 0.77 m/s for the 1.5 m figure), past the pad's edge runs at 3.2 m/s (run clip leads, rate = speed / about 1.45), letting go stands within 0.5 s; running into a wall stops at the margin with the real speed, clip and rates dropping and the camera inside the room; backed against a wall the camera stays 0.2 m clear and the figure fades, and is opaque again farther out. The picker shows five figures with the current one marked; a pick swaps the figure in place, downloads only that file, and survives a reload (which then downloads only it); Escape closes the picker. A missing figure file keeps the simple figure with no error on screen. A viewer (fake Supabase) has the button and can pick, and nothing is written. Hooks: `AV()` (figure, loaded, weights, rates, opacity, heading) and `CAM` (camera position). Screenshots: `tests/out/avatar_*.png`.

## Sign-in gate
`gate.py` (same setup, same arguments as `smoke.py`) tests the sign-in screens against a fake Supabase answered inside the test: signed out, email code with a bad email and a wrong code, unapproved, approved viewer (enters viewer mode), a server error with retry (also the Phase 5 messages: server error, device offline, and a project restricted for its quota), and the admin path with sign-out. Invite links (SPEC.md check 6 and the browser side of check 5): the token leaves the address bar at once and is kept in `sessionStorage`; it is redeemed once after an email code and after the Google PKCE round trip (Google is sent the page address without it); it appears in no request URL and in no request body except the redeem call; each refusal (expired, full, revoked, invalid) shows its message; a failed redeem keeps the token for "try again"; an admin who opens a link spends nothing. Each scenario closes the previous one's page, so background 3D rendering does not slow the next. It serves supabase-js from `node_modules`, which also checks the integrity hash in `site/src/storage/cloud-auth.js`. Screenshots: `tests/out/gate_*.png` (phone-sized first).

## Cloud storage and sync
`cloud.py` (same setup and arguments) tests Phase 3 against an in-memory fake of Supabase's tables and file storage (`fake_supabase.py`; it models requests and answers, not access rules, which `supabase/tests/` covers):
- **Check 9 (migration):** a local-only gallery with 2 paintings and 2 sculptures (`make_glb` builds small real GLB files) is uploaded with the button; the cloud row, the works rows and every file are checked (WebP at most 300 KB and 1600 px, 400 px thumbnail, GLB unchanged, content-hash paths), the local copy is still there, and a second "device" shows the same state and the same picture (the band with walls, art and sculpture; floor and ceiling shades are random per load).
- Loading by distance: the sculpture in the other room is downloaded only after walking there; walking away and back, or reloading, downloads nothing again (device cache).
- Offline: with the cloud unreadable, the device copy opens and the save mark says so.
- Saving: nothing is written before the 1.5 s debounce, then exactly once; a failed save shows an error and is retried; a save after another device saved asks the owner.
- Messages (Phase 5): a server error says the server does not answer and tapping the mark explains (Restore in Supabase); a 402 quota answer says the free quota is used up (Usage in Supabase); with the device offline the mark says there is no connection, and the edit is saved when it is back.
- Upload (3000 × 2000 PNG becomes 1600 × 1067 WebP plus 400 px thumbnail), GLB upload with the right type, a fake `.glb` refused, rename, delete with its files.
- Sign-out deletes the cached files and `gal-cloud` but keeps `gal`.
Screenshots: `tests/out/cloud_*.png`, including phone-sized ones.

## Share screen and viewer mode
`viewer.py` (same setup and arguments) uses the same fake as `cloud.py`, which also answers the invite and viewer tables and `redeem_invite_status`, with each browser being the email it signed in with:
- The admin uploads a small gallery, creates a link for 2 people in the Share screen, and copies it. Only the SHA-256 hash reaches the server; the label is cleaned; the link is gone when the panel closes.
- **Check 10:** a guest opens the link on a phone-sized touch screen, signs in with a code and lands in viewer mode. They walk with the joystick, look by dragging, switch to third person and back, tap the painting and see it large (full image, name and year), and long-press without getting a menu. Undo, redo, the 🖼 menu, upload, edit mode, the works list, the Share and migration buttons and every plan tool are hidden; quality and sign-out are shown; dragging a room on the map only pans. Nothing is written to the cloud.
- The admin sees "1 of 2" and the guest with the link's name, removes the guest and cancels the link. The guest's next visit shows "no access", and the cancelled link is refused for someone new.
Screenshots: `tests/out/viewer_*.png`.

## Database
The security checks (SPEC.md section 9, checks 1 to 5) live in `supabase/tests/`; see the README there.

## Unit tests
`npm test` runs `tests/unit/*.test.js` with `node --test`. They cover the pure modules: walls and openings, collision and walkability, layout import validation (`layout.js`), art following its room, snapping and doors (`edit.js`), undo and redo (`history.js`), the upgrade of old saves (`state.js`), the sign-in input checks, role parsing and address-bar cleanup (`auth-rules.js`), the invite rules (`invite-rules.js`), where a frame hangs on a wall, pillar or lintel, near corners, openings and the ceiling, and on resize (`hang.js`), the turning and zoom rules of the closer look at a sculpture (`inspect-rules.js`: drag about the screen axes, twist, pinch and wheel limits, fit distance, start view against THREE.Euler, double tap), the walking rules (`gait.js`: speed ramp times and frame-rate independence, the step limit, clip weights summing to 1, playback rates, turning the short way, camera follow and fading), where to stand when jumping to a work from the map and the running speed limit (`layout.js`: in front of an image, toward a pedestal's room center, a narrow corridor, behind a pillar, a shared wall, nowhere free), and the error and quota rules (`error-rules.js`: the error shapes supabase-js and `fetch` produce, Hebrew wording per reader, storage room before upload).

If Chrome is already installed: `CHROME=/usr/bin/google-chrome`.

`invite-rules.test.js` covers the invite token (43 base64url characters, never repeated), its hash (equal to the database's), the link and reading it back from the address, the limits and labels, invite states and redeem messages. `no-secrets.test.js` is SPEC.md check 7: no service_role JWT or `sb_secret_` key in any file, and only a public key in `site/config.js`.

Add a check here whenever you add behavior. Security checks for the cloud version are in `supabase/tests/` (database), `gate.py` (screens and invite links) and `viewer.py` (viewer mode).

`node_modules/` and `tests/out/` are in `.gitignore`.
