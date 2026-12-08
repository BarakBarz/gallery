# Changelog

All notable changes to this project are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Changed
- Merging a pull request that already passed the checks publishes the site right away, without running the same checks again.

### Added
- Cloud storage (Phase 3). When the owner is signed in, the gallery is stored in Supabase: rooms, hung works and pedestals in one row, each work as a row plus files. Changes save by themselves 1.5 seconds after the last edit; a small mark at the bottom shows "שומר…", "✓ נשמר", or a warning. A failed save is kept and retried. If the gallery was saved from another device in between, the app asks which version to keep.
- Uploads in the cloud version: images are resized in the browser to at most 1600 px and saved as WebP (about 300 KB) with a 400 px thumbnail; images over 25 MB are refused. GLB models are stored as they are; a warning above 8 MB, refused above 30 MB, and files that are not GLB are refused. Renaming and deleting works save to the cloud; deleting asks first.
- Button "העלה את מה ששמור במכשיר לענן" in the settings: uploads the gallery saved in this browser, with progress. Can be pressed again after an interruption; it never deletes the local copy.
- Sculptures load only when the visitor comes near their room, and are freed from memory when far away. Paintings show a small thumbnail from afar and the full image nearby.
- Files are downloaded once per device and kept, so returning visits download nothing again. The last gallery state is kept on the device too, so the gallery opens at once and also without a connection. Signing out deletes both from the device.
- The settings show how much storage is used, how much a new visitor downloads, and how many such visits fit in the free monthly download allowance.
- Database migration `supabase/migrations/0003_storage_sync.sql` (shape version column, a version stamp set by the database, thumbnail size). Two new security checks.
- Browser test of the cloud version against a fake server (`tests/cloud.py`), and unit tests for the new rules.
- Sign-in (Phase 2). When `site/config.js` has the Supabase settings, the gallery opens only after signing in with Google or with a one-time code sent by email. The owner (admin) gets the full gallery as before, with "signed in as" and a sign-out button in the settings panel. An account that was not approved sees "אין לך גישה. בקש קישור הזמנה.". An approved viewer sees a "coming soon" screen until viewer mode is added. Without settings, the app works locally exactly as before.
- Database schema, access rules and storage rules (`supabase/migrations/0001_init.sql`), now with a description on every table, function and rule.
- Security checks for the database (`supabase/tests/security_checks.sql`, 67 checks), run in CI on every push and by the owner in the Supabase SQL editor.
- Browser test of the sign-in screens against a fake server (`tests/gate.py`).

### Changed
- In the cloud version, the graphics quality is remembered per device, not saved with the gallery.
- Also without the cloud, a sculpture is prepared for display only when the visitor comes near its room, which keeps phone memory lower.
- The app's code is split from one inline script into ES modules under `site/src/` (Phase 1b). No change in behavior: the smoke test passes unchanged and the 3D and plan screenshots match the previous version. The site must now be opened through a web server (GitHub Pages or `npm run serve`), not as a local file.
- Menus and panels are built without HTML strings, and buttons no longer use inline `onclick`.
- Deploys now run lint, format check, type check, unit tests and the smoke test first; any failure stops the deploy.

### Fixed
- Signed-in users could not reach the gallery tables at all in the real project, because newer Supabase projects grant no table rights by default. `supabase/migrations/0002_api_grants.sql` grants them to signed-in users; the access rules (RLS) still decide every row. Found by the security checks on the real project. The local test stand-in now behaves the same way, so CI would catch it.
- Work names containing quote marks or `<` `>` are shown as typed in the works list and the room name field (they used to be stripped).
- Importing a layout rejects door sides other than T, B, L and R.

### Added
- Unit tests for geometry, room edits, history and the upgrade of old saves (`npm test`).
- Developer tooling: ESLint, Prettier, strict JSDoc type checking (`package.json` scripts `lint`, `format`, `format:check`, `typecheck`, `test`, `serve`).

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
