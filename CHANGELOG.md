# Changelog

All notable changes to this project are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Added
- For developers: `MAP.md`, a code map that says which files to read for each task. No change in the app.
- The closer look has "→ הקודמת" and "הבאה ←", with "2 מתוך 12": they go through every work and sculpture on display, room by room. Also the arrow keys, and a sideways swipe on a picture (right to left, like a Hebrew book).
- Sharing: "כמה אנשים" as one tap on 1, 2, 5 or 10 (any other number still possible), a big "📤 שליחה" button for the new link on phones, working links listed first, and the counts in the headings. On a wide screen sharing opens at the side.
- Building editor: a row of room chips under the top bar selects a room by name and brings it to the middle; "כל המבנה" shows everything. A selected room shows as a card with its size, "עריכת החדר" and "כניסה". Editing a room is one sheet with labeled fields and one-tap choices for floor, ceiling and the center pillar. On a wide screen the sheet sits at the side of the plan.
- "תבניות וגיבוי" shows a small drawing of each template; pick one, then "החלפה". Backing up the layout (copy, load from a file or text) moved into the same screen; the separate "ייצוא" button is gone.
- A figure that really walks (Phase 9). In third person ("🧍 גוף שלישי") the simple doll is replaced by a real figure that stands, walks and runs, with its steps matched to how fast it moves so the feet do not slide. It speeds up and stops in a fraction of a second, turns smoothly toward where it walks, and slows its steps when it walks into a wall. The camera follows it smoothly and still never goes through a wall; when the camera has to come very close, the figure turns see-through so it does not block the view.
- Choose your figure: in third person a new "🧍 דמות" button offers five figures (knight, casual, worker, suit, young doctor). Each visitor picks their own; the choice is kept on their device only and changes nothing in the gallery. Only the chosen figure is downloaded (200 to 330 KB), and only when third person is first used.
- Browser test `tests/avatar.py` (phone-sized touch screen, a missing figure file, a viewer) and unit tests for the walking rules (`gait.js`).
- Getting around faster (Phase 8). Jump from the map: a viewer taps a work's dot on the map, and the owner long-presses it (half a second) in the building editor, where a tap still selects a room. The map closes and you stand in front of the work, facing it: 1.8 m from a painting, or 2 m from a sculpture toward the middle of its room. If that spot is blocked (a narrow corridor, a pillar, another pedestal) a nearby free spot in the same room is used. A jump changes nothing in the gallery and is not an undo step.
- Running: hold Shift on a computer; on a phone tap the new 🏃 button beside the joystick (tap again to walk), or pull your finger past the joystick's edge. Running is 5.5 m/s instead of 3, and still never passes through a wall.
- The viewer's map now has its own help line (tap a work to go there, drag, pinch).
- Browser test `tests/getaround.py` (viewer and owner on a phone-sized touch screen, desktop keyboard) and unit tests for where to stand and for the running speed limit.
- A closer look at a sculpture (Phase 7), for viewers and for the owner when "מצב עריכה" is off. Tapping a sculpture, or its pedestal, shows it alone on a neutral gray background with its name and year. Drag with one finger or the mouse to turn it any way, the bottom too; pinch or use the mouse wheel to come up to four times closer; twist two fingers to tilt it; double tap or "⟲ איפוס" to return to the start, turned as it stands on its pedestal. ✕, Escape or the phone's back gesture return to the gallery. It uses the same graphics as the gallery and draws only while it moves, so it stays light on phones, and a sculpture already on this device is not downloaded again.
- The back gesture now also closes the large view of a painting, instead of leaving the page.
- Browser test `tests/sculpture.py` (phone-sized touch screen as a viewer, and desktop with the mouse) and unit tests for the turning and zoom rules.
- Clear messages when something goes wrong (Phase 5). Instead of "check the connection" for everything, the app says what happened and what to do: no internet, the gallery's server does not answer (for the owner: how to restore a paused Supabase project), the free quota is used up (for the owner: delete heavy works or wait for next month), a file is too large, the sign-in expired, or the server refused. The owner, viewers and the sign-in screen each get wording that fits them. Tapping a warning at the bottom of the screen shows the full explanation. If some works could not be downloaded, the screen says so.
- Before an upload, the app checks the free 1 GB of storage: a file that would not fit is refused with a reason, and above 80% the owner is asked first. The settings show a warning when storage is nearly full and when a new visitor would download a lot.
- Keep-alive: a GitHub workflow ("Keep Supabase awake") calls the database every three days so the free project is not paused after a week without visits. Database migration `supabase/migrations/0005_keepalive.sql` adds the one function it calls, which reads no data. Two new security checks (85 in all).
- `GUIDE-he.md`: a Hebrew guide for the owner (moving around, uploading, hanging, the plan editor, saving marks, sharing and removing people, quotas, a paused server, every error message) with a short part to forward to viewers.
- Browser tests for the new messages: server error, device offline and quota on the sign-in screen and on saving, and unit tests for the error and quota rules.
- Invites and viewers (Phase 4). In the settings, "🔗 שיתוף וצופים" opens the Share screen: create an invite link with an optional name and a limit of people (1 to 100, 5 by default). The link works for 24 hours, is shown once with copy and share buttons, and only a fingerprint of it is stored. The screen lists every link (created, expires, how many used it, active, expired, full or cancelled) with a cancel button, and every viewer (since when, through which link) with a remove button. Removing takes effect at once; the person needs a new link to come back.
- Opening an invite link: the code is removed from the address bar at once, kept through the sign-in (also through Google), and used once. A refused link says why: expired, full, cancelled or not valid. People who already have access spend nothing.
- Viewer mode: approved viewers walk the gallery, look around, switch between first and third person, open the plan as a read-only map with the works' dots and pictures, and tap a work to see it large with its name and year. They see no editing controls; their settings hold only the graphics quality and sign-out. A viewer the owner removed is sent back to the sign-in screen on their next visit, and the copies on their device are deleted.
- Tapping a work when "מצב עריכה" is off opens it large, for the owner too.
- Database migration `supabase/migrations/0004_invites.sql`: the redemption now says why a link was refused, and the 24 hours are counted by the database clock. Fifteen new security checks (83 in all).
- Browser tests of the Share screen, the invite flow and viewer mode on a phone-sized screen (`tests/viewer.py`, more cases in `tests/gate.py`), unit tests for the invite rules, and a check that no secret key is in any file (SPEC.md check 7).
- Cloud storage (Phase 3). When the owner is signed in, the gallery is stored in Supabase: rooms, hung works and pedestals in one row, each work as a row plus files. Changes save by themselves 1.5 seconds after the last edit; a small mark at the bottom shows "שומר…", "✓ נשמר", or a warning. A failed save is kept and retried. If the gallery was saved from another device in between, the app asks which version to keep.
- Uploads in the cloud version: images are resized in the browser to at most 1600 px and saved as WebP (about 300 KB) with a 400 px thumbnail; images over 25 MB are refused. GLB models are stored as they are; a warning above 8 MB, refused above 30 MB, and files that are not GLB are refused. Renaming and deleting works save to the cloud; deleting asks first.
- Button "העלה את מה ששמור במכשיר לענן" in the settings: uploads the gallery saved in this browser, with progress. Can be pressed again after an interruption; it never deletes the local copy.
- Sculptures load only when the visitor comes near their room, and are freed from memory when far away. Paintings show a small thumbnail from afar and the full image nearby.
- Files are downloaded once per device and kept, so returning visits download nothing again. The last gallery state is kept on the device too, so the gallery opens at once and also without a connection. Signing out deletes both from the device.
- The settings show how much storage is used, how much a new visitor downloads, and how many such visits fit in the free monthly download allowance.
- Database migration `supabase/migrations/0003_storage_sync.sql` (shape version column, a version stamp set by the database, thumbnail size). Two new security checks.
- Browser test of the cloud version against a fake server (`tests/cloud.py`), and unit tests for the new rules.
- Sign-in (Phase 2). When `site/config.js` has the Supabase settings, the gallery opens only after signing in with Google or with a one-time code sent by email. The owner (admin) gets the full gallery as before, with "signed in as" and a sign-out button in the settings panel. An account that was not approved sees "אין לך גישה. בקש קישור הזמנה.". An approved viewer saw a "coming soon" screen until viewer mode was added in Phase 4. Without settings, the app works locally exactly as before.
- Database schema, access rules and storage rules (`supabase/migrations/0001_init.sql`), now with a description on every table, function and rule.
- Security checks for the database (`supabase/tests/security_checks.sql`, 67 checks), run in CI on every push and by the owner in the Supabase SQL editor.
- Browser test of the sign-in screens against a fake server (`tests/gate.py`).
- Unit tests for geometry, room edits, history and the upgrade of old saves (`npm test`).
- Developer tooling: ESLint, Prettier, strict JSDoc type checking (`package.json` scripts `lint`, `format`, `format:check`, `typecheck`, `test`, `serve`).

### Changed
- Deleting a room that has works on display asks first.
- New menus in the gallery. Hanging: "מה לתלות כאן?" with the sizes as one control and the works as cards with names, those not yet shown first, and a button to add new pictures. A hung work: its picture, name and year, sizes, "הזזה", "צפייה", "פרטים" (opens it on the works screen) and "הורדה מהקיר". A pedestal: size, height and turning, tipping under "הטיה (מתקדם)", choosing or changing the sculpture, "צפייה", moving and removing.
- Adding works has a review step: each picked file gets a name (from the file name) that can be changed, can be removed from the list, and a year or age, date and description can be given once for the whole batch. Files that are not pictures or GLB models are left out with a note.
- On a phone, "📷 צילום יצירה" opens the camera. On a computer, pictures and GLB files can be dragged onto the window.
- Each work can have a date and a description. Picking a date fills an empty year with the date's year. The description is shown when the work is opened, and the search looks in it too. Needs `supabase/migrations/0006_work_details.sql` for the cloud; without it they stay on the device.
- The works screen shows the works as a grid of cards, with a search by name or year and filters: all, pictures, sculptures, in the gallery, not in the gallery. Each card says whether the work is shown.
- Tapping a card opens the work on its own: a large picture, name, year or age, where it is shown, and delete.
- Deleting a work always asks first, also without the cloud, and says when the work will also be taken off the walls.
- A new main menu: a bar at the bottom on phones and a rail at the side on wide screens, with "היצירות", "הוספה", "מבנה" and "הגדרות". Uploading moved out of the settings into "הוספה", and the list of works (names, years, delete) has its own screen.
- A tidier settings screen: graphics quality as three buttons, and a bar showing how much cloud storage is used.
- The walking figure is a little smaller (1.5 m instead of 1.7 m), so it hides less of the view. Its steps are adjusted to match, so the feet still do not slide.
- In third person, walking is 1.6 m/s and running 3.2 m/s, so the figure's steps look natural. First person keeps 3 and 5.5 m/s.
- Walking and running now ramp up and down over about a fifth of a second instead of starting and stopping at once, in first person too.
- The third-person camera now gets closer in small steps when you stand right in front of a wall, so it never ends up inside the wall.
- A painting hung near a corner, a door or a pillar edge is moved a little along the wall so the whole frame stays on the wall, instead of sticking out past it. Paintings already hung are not moved.
- A change to documentation only (`.md` files) is checked in under a minute: only the scan for secret keys runs, and the site is not published again, since nothing in it changed.
- Merging a pull request that already passed the checks publishes the site right away, without running the same checks again.
- In the cloud version, the graphics quality is remembered per device, not saved with the gallery.
- Also without the cloud, a sculpture is prepared for display only when the visitor comes near its room, which keeps phone memory lower.
- The app's code is split from one inline script into ES modules under `site/src/` (Phase 1b). No change in behavior: the smoke test passes unchanged and the 3D and plan screenshots match the previous version. The site must now be opened through a web server (GitHub Pages or `npm run serve`), not as a local file.
- Menus and panels are built without HTML strings, and buttons no longer use inline `onclick`.
- Deploys now run lint, format check, type check, unit tests and the smoke test first; any failure stops the deploy.

### Fixed
- Hebrew descriptions are typed right to left.
- Moving a local gallery to the cloud keeps each work's date and description.
- Compressed sculpture files now show in the gallery. Scans and models made from a photo are often saved compressed (Draco or Meshopt); they opened in other online viewers but left the pedestal empty here. The app now loads the decoders for both.
- A tap on the sculpture itself, not only on its pedestal, now opens it (and in edit mode, the pedestal's menu).

- Moving a hung painting (Phase 6). In edit mode, a long press or right click on a painting now offers "✋ הזז יצירה": the painting turns see-through and the next tap on a wall or pillar hangs it there, in any room, with the same size and label. A tap on the floor, Escape, "↩ החזר למקומו", or opening the building editor puts it back. The same menu changes its size (small, medium, large) without moving it. Each move or resize is one undo step and is saved like every other change. Viewers do not see these options.
- Browser test `tests/move.py` (phone-sized touch screen) and unit tests for the hanging rules.
- The "העלה את מה ששמור במכשיר לענן" button showed even when nothing was saved on the device; the style of buttons overrode their hidden state.
- Signed-in users could not reach the gallery tables at all in the real project, because newer Supabase projects grant no table rights by default. `supabase/migrations/0002_api_grants.sql` grants them to signed-in users; the access rules (RLS) still decide every row. Found by the security checks on the real project. The local test stand-in now behaves the same way, so CI would catch it.
- Work names containing quote marks or `<` `>` are shown as typed in the works list and the room name field (they used to be stripped).
- Importing a layout rejects door sides other than T, B, L and R.

## [0.1.0] - 2026-12-08
First version handed over to the repository. Local-only (data in the browser).

### Added
- 3D gallery: first-person and third-person avatar, WASD and touch joystick, collision with walls, pillars and pedestals.
- Default layout: two rooms (20 × 10 m, 4 m ceiling, 2 × 2 m center pillar) joined by a 6 × 2.5 m corridor. White walls, mahogany wood-slat ceiling, basket-weave parquet floor.
- Upload 2D images and GLB models. Hang images on walls with a nail click and a menu. Wall labels with name and year.
- Pedestals for sculptures: place, lift and re-place, rotate the model on three axes, scale it, set the pedestal height.
- Top-down plan editor: draw and stretch rooms and corridors, drag walls (Shift or the magnet button for snapping), doors, templates, rotation in 90-degree steps, scale, per-room settings (size, height, wall color, floor, ceiling, pillar).
- Artworks, pedestals and doors follow their room when it changes.
- Plan view dots for each work, with a tooltip (thumbnail and name) when the pointer is within 150 px.
- Undo and redo, 10 steps each, across the 3D and plan modes.
- Export and import of the layout as JSON.
- Three graphics quality levels: spotlights and contact shadows, environment reflections, real shadow maps.
- Browser smoke test with 13 checks.

### Known limits
- Data is stored only in the browser that created it.
- Room rotation is limited to 90-degree steps.
- A work removed from the library cannot be restored with undo.
