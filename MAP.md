# Code map

Goal: for each action, know what to read, and read nothing else.

**How to use it**
1. Read the two indexes (this part, up to the first `## S01`): `awk '/^## S01/{exit} 1' MAP.md`
2. Read one section: `sed -n '/^## S08/,/^## S09/p' MAP.md`
3. In a code file, find the function first (`grep -n "functionName" <file>`), then read only that part.

**Rules of this file**
- It says where things are. How they work is in `docs/`. Why is in `docs/DECISIONS.md`. Sections link there and do not copy.
- "Used by" lists the files that import the module. Tests are listed apart.
- No line numbers, because they change. Search for the name.
- Change the section in the same commit as the code.

## Index 1: function -> section

| Function | Section |
|---|---|
| App start, local-only or cloud mode, frame loop | S01 |
| State, save, undo and redo | S02 |
| Walls, doors, collision math | S03 |
| 3D building, lights, quality | S04 |
| Walking, camera, touch and keyboard | S05 |
| Third-person figure | S06 |
| Pictures and sculptures in 3D, loading by distance | S07 |
| 3D menu: hang, move, resize, pedestals | S08 |
| Add screen (upload) | S09 |
| Works screen: search, filters, edit a work | S10 |
| Closer look at a work or a sculpture | S11 |
| Plan editor and map | S12 |
| Room panel and room chips | S13 |
| Templates and layout backup | S14 |
| Main menu, panels, settings | S15 |
| Cloud save, conflicts, offline copy, migration | S16 |
| Image preparation, file download and cache | S17 |
| Sign-in and roles | S18 |
| Invites and viewers (Share screen) | S19 |
| Viewer mode (read-only) | S20 |
| Error and quota messages | S21 |
| Database, access rules, API calls | S22 |
| Shared helpers, page markup, styles | S23 |
| Tests | S24 |
| Build, checks, deploy | S25 |
| Docs and folders of this repository | S26 |
| Project notes outside this repository | S27 |

## Index 2: action -> what to read

"Doc" is the part of a doc to read, only if you need to know how it works. ARCH = `docs/ARCHITECTURE.md`, DATA = `docs/DATA-MODEL.md`.

| Action | Section | Code to open | Doc |
|---|---|---|---|
| Change start order, or add a module that needs setup | S01 | `site/src/main.js` | ARCH 11 |
| Change what one undo step covers | S02 | `site/src/app.js`, `site/src/history.js` | ARCH 5 |
| Add a saved field to a room | S02, S03, S13 | `site/src/state.js`, `site/src/layout.js` (`makeRoom`, `validateLayoutImport`), `site/src/room-panel.js` | DATA Layout, Versioning |
| Add a saved field to a work | S10, S16, S22 | `site/src/state.js`, `site/src/cloud-rules.js` (`workFromRow`, `workToRow`), `site/src/storage/cloud-data.js` (columns), `site/src/panels.js`, a new migration | DATA Work, Database |
| Change wall, door or corridor rules | S03 | `site/src/layout.js` (`computeGeometry`) | ARCH 3 |
| Change wall or pillar size | S03, S04, S08 | `site/src/layout.js`, `site/src/world.js` (`buildWorld`), `site/src/hang.js` | ARCH 3, 4 |
| Add a floor type | S04, S13 | `site/src/layout.js` (`FLOOR_TYPES`), `site/src/textures.js`, `site/src/room-panel.js` (`FLOOR_LABELS`) | none |
| Change light, shadow or quality levels | S04 | `site/src/world.js` | ARCH 6 |
| Change speed or collision | S03, S05 | `site/src/layout.js` (speeds, `isWalkable`), `site/src/controls.js` | ARCH 7 |
| Fix touch, joystick, long press or camera | S05 | `site/src/controls.js` | ARCH 7 |
| Add or change a figure | S06 | `site/src/avatar.js`, `site/src/gait.js` | ARCH 7 |
| Change frames, wall labels or pedestal look | S07 | `site/src/artworks.js`, `site/src/hang.js` | ARCH 6 |
| Fix a sculpture that does not load | S07, S17 | `site/src/artworks.js` (`loadModel`), `site/src/media.js` (`modelBytes`) | ARCH 8 |
| Change the hang, move or resize menu | S08 | `site/src/art-menu.js` | ARCH 4 |
| Change where a frame lands on a wall | S08 | `site/src/hang.js` | ARCH 4 |
| Change upload choices or the review list | S09 | `site/src/add-screen.js` | none |
| Change upload size limits or image quality | S17, S22 | `site/src/cloud-rules.js`, `site/src/media.js` | DATA Database |
| Replace the picture of a work (not built) | S10, S16, S17 | `site/src/panels.js`, `site/src/cloud-sync.js` (`uploadCloudFiles`, `saveCloudWork`), `site/src/media.js` | ARCH 8 |
| Select many works (not built) | S10 | `site/src/panels.js` (`renderWorksList`), `site/src/library.js` | none |
| Change search, filters or a work's details | S10 | `site/src/library.js`, `site/src/panels.js` | none |
| Change the closer look, next or previous | S11 | `site/src/work-view.js`, `site/src/library.js` (`galleryOrder`) | ARCH 8b |
| Change sculpture turn or zoom | S11 | `site/src/inspect-rules.js`, `site/src/sculpture-view.js` | ARCH 8b |
| Change plan gestures or drawing | S12 | `site/src/plan.js` | none |
| Change jump to a work | S12, S03 | `site/src/plan.js` (`jumpToWork`), `site/src/layout.js` (`viewingSpot`) | ARCH 7 |
| Change how art follows a room | S12 | `site/src/edit.js` | ARCH 4 |
| Change the room panel | S13 | `site/src/room-panel.js` | none |
| Add a template, change export or import | S14 | `site/src/layout.js` (`TEMPLATES`, `validateLayoutImport`), `site/src/layout-io.js` | DATA Layout export file |
| Change the main menu or settings | S15, S23 | `site/src/panels.js`, `site/index.html` | none |
| Fix saving, sync or a conflict | S16 | `site/src/cloud-sync.js`, `site/src/cloud-rules.js` (`createSaveQueue`, `chooseStart`) | ARCH 8 |
| Reduce downloads | S17, S07 | `site/src/storage/file-cache.js`, `site/src/artworks.js` (`updateStreaming`) | ARCH 8 |
| Change sign-in | S18 | `site/src/gate.js`, `site/src/storage/cloud-auth.js` | `docs/SECURITY.md` |
| Change invites or the viewers list | S19 | `site/src/share.js`, `site/src/invite-rules.js` | ARCH 8b, `docs/SECURITY.md` |
| Hide or show something for viewers | S20 | `site/index.html` (search `body.viewer`) | ARCH 8b |
| Change an error message | S21 | `site/src/error-rules.js` | ARCH 8c |
| Change a table, a policy or a database function | S22 | a new file in `supabase/migrations/` | `docs/SECURITY.md`, DATA Database |
| Change colors, sizes or page layout | S23 | `site/index.html` (search the CSS comment) | none |
| Write or run a test | S24 | the one test file | `tests/README.md`, its section |
| Fix a failed check or a deploy | S25 | `.github/workflows/pages.yml` | none |
| Set up a service or a key | S26 | `SETUP-he.md`, its part | none |
| Learn why something is built this way | S26 | `docs/DECISIONS.md`: `grep -n '^## ADR'`, then one ADR | none |
| See what is open | S26, S27 | `TODO-he.md` | none |

## S01 App start, modes, frame loop

- **Files:** `site/src/main.js` (entry), `site/config.js` (public Supabase URL and key; empty = local-only mode).
- **Main functions:** `boot`, `tick`, `resizeAll`.
- **Data:** `window.GALLERY_CONFIG`; `session.mode`, `session.readOnly`.
- **Used by:** `site/index.html` loads it. No module imports it.
- **Tests:** `tests/smoke.py` (local-only), `tests/gate.py` (cloud start).
- **Traps:**
  - Viewer flags must be set before `initControls`, because the controls read them once.
  - `renderSculptureFrame` runs first in each frame. While it returns true, the gallery does not move or draw.
  - `dt` has a cap (`MAX_FRAME_SECONDS`). Collision depends on it (S05).
- **Doc:** `docs/ARCHITECTURE.md` section 11.

## S02 State, save, undo and redo

- **Files:** `site/src/state.js` (shapes and shared objects), `site/src/app.js` (steps after a change), `site/src/history.js` (undo stacks), `site/src/storage/local.js` (IndexedDB).
- **Main functions:** `replaceState`, `migrateSavedState`, `createDefaultState`; `save`, `snapshot`, `recordHistory`, `afterChange`, `commitPlanEdit`, `finishGalleryEdit`, `cancelArtworkMove`, `undo`, `redo`; `recordChange`, `undoStep`, `redoStep`; `loadState`, `saveState`, `loadOfflineCopy`, `saveOfflineCopy`, `clearOfflineCopy`.
- **Data:** `state` (saved), `session` (not saved), `history`. IndexedDB `gal` (local-only) and `gal-cloud` (offline copy).
- **Used by:** `state.js`: every UI module except `gate.js`, `share.js`, `avatar.js` and `sculpture-view.js`; also `world.js`, `artworks.js` and `app.js`. `app.js`: `layout-io.js`, `cloud-sync.js`, `room-panel.js`, `art-menu.js`, `panels.js`, `plan.js`, `controls.js`, `main.js`, `test-hooks.js`. `local.js`: `app.js`, `cloud-sync.js`, `gate.js`, `main.js`.
- **Tests:** `tests/unit/state.test.js`, `tests/unit/history.test.js`, `tests/smoke.py`.
- **Traps:**
  - Never replace the shared objects. Change them in place, because each module holds a reference.
  - Do not rename the short saved names. Old saves use them.
  - Take `snapshot` before the change, then call `recordHistory`. Undo does not include the works list.
  - `save` is the only entry for "the state changed". It does nothing for a viewer.
  - Never write `gal` in cloud mode.
- **Doc:** `docs/DATA-MODEL.md`, `docs/ARCHITECTURE.md` section 5.

## S03 Walls, doors, collision math

- **Files:** `site/src/layout.js` (pure).
- **Main functions:** `computeGeometry`, `doorPosition`, `wallExtent`, `computeCollisionBoxes`, `isWalkable`, `viewingSpot`, `roomIdAt`, `roomIdsWithin`, `makeRoom`, `validateLayoutImport`. Constants: `WALL_THICKNESS_M`, `PLAYER_MARGIN_M`, the speeds, `TEMPLATES`, `FLOOR_TYPES`.
- **Data:** `state.L` (rooms and doors). The result is computed, never saved.
- **Used by:** `world.js`, `artworks.js`, `room-panel.js`, `art-menu.js`, `plan.js`, `state.js`, `main.js`, `layout-io.js`, `hang.js`, `controls.js`.
- **Tests:** `tests/unit/layout.test.js`; also `hang`, `gait` and `edit` unit tests import it.
- **Traps:**
  - `computeCollisionBoxes` must match the meshes of `buildWorld` (S04). Change both together.
  - Room order matters: on a shared line, the room with the lower index keeps the wall.
  - Rooms are rectangles, turned in 90-degree steps only.
  - A running step must stay shorter than the player margin. A unit test checks it.
- **Doc:** `docs/ARCHITECTURE.md` sections 2, 3.

## S04 3D building, lights, quality

- **Files:** `site/src/world.js`, `site/src/textures.js` (floors, shadows, glow).
- **Main functions:** `buildWorld`, `clearGroup`, `updateRoomLights`, `applyQuality`, `resizeRenderer`, `canStand`, `spawnInRoom`, `standBeforeWork`, `fixPlayerPosition`; `getFloorTexture`, `frameShadowTexture`, `wallGlowTexture`, `pedestalShadowTexture`.
- **Data:** `state.L`, `state.p`, `state.q`. Exports `renderer`, `scene`, `camera`, `worldGroup`, `dynamicGroup`, `wallMeshes`, `floorMeshes`.
- **Used by:** `world.js`: `artworks.js`, `sculpture-view.js`, `app.js`, `cloud-sync.js`, `art-menu.js`, `plan.js`, `avatar.js`, `panels.js`, `controls.js`, `main.js`, `test-hooks.js`. `textures.js`: `world.js`, `artworks.js`.
- **Tests:** `tests/smoke.py`. Look at the screenshots.
- **Traps:**
  - Wall meshes carry `userData.face` for hanging. Change it together with `hang.js` (S08).
  - Keep the number of lights constant. If not, shaders recompile between rooms.
  - `clearGroup` frees only textures marked `userData.own`. Shared textures stay.
  - Three.js is a global script, r128. It is not an import.
- **Doc:** `docs/ARCHITECTURE.md` section 6.

## S05 Walking, camera, input

- **Files:** `site/src/controls.js`; math in `site/src/gait.js` (pure).
- **Main functions:** `initControls`, `updateGalleryFrame`, `pickAt`, `showNail`, `tapAt`, `toggleView`; `rampVelocity`, `followPoint`.
- **Data:** `session.player`, `session.cursor`, `session.thirdPerson`. Elements `#c3`, `#stick`, `#run`, `#vb`.
- **Used by:** `controls.js`: `main.js`. `gait.js`: `controls.js`, `avatar.js`.
- **Tests:** `tests/unit/gait.test.js`, `tests/getaround.py`, `tests/move.py` (long press).
- **Traps:**
  - The tap result depends on the mode: viewer or edit off opens the closer look (S11). Edit on sets the nail or opens the menu (S08).
  - The third-person camera must not pass through a wall. Check the smoothed point also.
  - Speeds are in `layout.js`, not here.
  - Do not create objects in each frame.
- **Doc:** `docs/ARCHITECTURE.md` section 7.

## S06 Third-person figure

- **Files:** `site/src/avatar.js`, `site/src/gait.js`, `site/assets/avatar/` (5 GLB files, 5 pictures, license).
- **Main functions:** `prepareAvatar`, `chooseAvatar`, `updateAvatar`, `openAvatarPicker`, `avatarInfo`, `FIGURES`; `gaitWeights`, `playbackRates`, `turnToward`, `figureOpacity`.
- **Data:** `localStorage` key `gal.avatar`. Not in `state`, not in the database.
- **Used by:** `avatar.js`: `controls.js`, `test-hooks.js`.
- **Tests:** `tests/avatar.py`, `tests/unit/gait.test.js`.
- **Traps:**
  - Measure a figure from its bones. The bounding box of a quantized skinned mesh is wrong.
  - Clip speeds go with `FIGURE_HEIGHT_M`. If the height changes, the feet can slide.
  - The simple figure is in `world.js` and shows until the file loads.
- **Doc:** `docs/ARCHITECTURE.md` section 7; ADR-030, ADR-031.

## S07 Pictures and sculptures in 3D

- **Files:** `site/src/artworks.js`.
- **Main functions:** `rebuildArtworks`, `rebuildPedestal`, `updateStreaming`, `parseModel`, `loadedModel`, `applyModelTransform`, `addArtwork`, `makeLabel`, `addPedestal`, `attachModel`, `loadModel`. Constants `LOAD_DISTANCE_M`, `KEEP_DISTANCE_M`.
- **Data:** `state.a`, `state.p`, `state.w`; files through `media.js` (S17).
- **Used by:** `sculpture-view.js`, `cloud-sync.js`, `art-menu.js`, `panels.js`, `app.js`, `plan.js`, `controls.js`, `main.js`, `test-hooks.js`.
- **Tests:** `tests/smoke.py`, `tests/cloud.py` (loading by distance), `tests/sculpture.py` (compressed GLB).
- **Traps:**
  - Never read `work.d` here. Ask `media.js`, which works in both modes.
  - A model from `loadedModel` belongs to the gallery. Clone it, do not free it.
  - A work can be missing. Skip it, do not crash.
  - The Draco decoder path must have the same three.js version as `site/index.html`.
- **Doc:** `docs/ARCHITECTURE.md` sections 6, 8; ADR-016, ADR-029.

## S08 3D menu: hang, move, resize, pedestals

- **Files:** `site/src/art-menu.js`; placement in `site/src/hang.js` (pure).
- **Main functions:** `openMenu`, `placeCarriedArtwork`, `placeCarriedPedestal`, `hangWork`, `resizeArtwork`, `liftArtwork`, `deleteArtwork`, `addPedestalAtNail`, `putModelOnPedestal`, `adjustModel`, `liftPedestal`, `deletePedestal`; `placeOnWall`, `wallFace`, `lintelFace`, `pillarFace`, `clampHangHeight`, `resizedPosition`, `frameOuterSize`.
- **Data:** `state.a`, `state.p`; `session.cursor`, `session.carriedArtworkId`, `session.carriedPedestalId`, `session.pendingSnapshot`. Elements `#mp`, `#h`.
- **Used by:** `art-menu.js`: `controls.js`. `hang.js`: `world.js`, `artworks.js`, `art-menu.js`.
- **Tests:** `tests/move.py`, `tests/unit/hang.test.js`.
- **Traps:**
  - A lifted artwork stays in `state.a` at its old place. To cancel, call `cancelArtworkMove`; there is no undo step.
  - Sliders take the snapshot at the first `input` and record it on `change`.
  - Hang and move use the same `placeOnWall`. Do not make a second rule.
- **Doc:** `docs/ARCHITECTURE.md` section 4; ADR-027.

## S09 Add screen (upload)

- **Files:** `site/src/add-screen.js`; the upload is `uploadNewWorks` in `site/src/panels.js`.
- **Main functions:** `initAddScreen`, `addPendingFiles`, `renderReview`, `uploadPending`, `wireDrop`; from `site/src/library.js`: `fileKind`, `nameFromFile`, `batchFields`.
- **Data:** files wait in memory until upload. Elements `#add`, `#drop`.
- **Used by:** `add-screen.js`: `main.js`.
- **Tests:** `tests/add.py`, `tests/unit/library.test.js`.
- **Traps:**
  - Previews are object URLs. Free them (`clearPending`).
  - The screen must not write `state.w` or the cloud. `uploadNewWorks` does it for both modes.
- **Next step of the flow:** cloud upload is in S16, image shrink in S17.

## S10 Works screen

- **Files:** `site/src/panels.js` (screen), `site/src/library.js` (pure rules).
- **Main functions:** `openLibrary`, `renderWorksList`, `workCard`, `openWorkEditor`, `renderWorkEditor`, `renameWork`, `setWorkDate`, `deleteWork`, `uploadNewWorks`; `filterWorks`, `placementCount`, `cleanDate`, `cleanDescription`, `plaqueAfterDate`, `galleryOrder`.
- **Data:** `state.w`; also `state.a` and `state.p` for "where is it shown". Elements `#lib`, `#wl`, `#we`.
- **Used by:** `library.js`: `add-screen.js`, `art-menu.js`, `work-view.js`, `panels.js`. For `panels.js` see S15.
- **Tests:** `tests/unit/library.test.js`, `tests/cloud.py` (rename, delete).
- **Traps:**
  - In cloud mode, rename and delete go to `cloud-sync.js`, not through `save` only.
  - Undo does not bring back a deleted work.
  - The database limits the description to 1000 characters. `DESCRIPTION_MAX_CHARS` must match it.
- **Doc:** `docs/DATA-MODEL.md`, "Work"; ADR-033.

## S11 Closer look

- **Files:** `site/src/work-view.js` (overlay), `site/src/sculpture-view.js` (3D), `site/src/inspect-rules.js` (pure math).
- **Main functions:** `openWorkView`, `closeWorkView`, `stepWorkView`, `initWorkView`; `openSculptureView`, `closeSculptureView`, `renderSculptureFrame`, `sculptureViewInfo`; `dragRotation`, `rollRotation`, `twoFingerChange`, `fitDistance`, `startView`, `isDoubleTap`.
- **Data:** reads `state` only. Element `#work-view`. One browser history entry.
- **Used by:** `work-view.js`: `art-menu.js`, `controls.js`, `main.js`, `test-hooks.js`. `sculpture-view.js`: `work-view.js`, `main.js`, `test-hooks.js`. `inspect-rules.js`: `sculpture-view.js`.
- **Tests:** `tests/sculpture.py`, `tests/viewer.py`, `tests/unit/inspect-rules.test.js`.
- **Traps:**
  - Do not create a second WebGL renderer. Phones allow only a few.
  - The canvas goes above the page with `body.sculpture-open` in `site/index.html`. Check z-index values there.
  - The phone's back gesture closes the overlay. Keep the history entry when you step to the next work.
  - Order is right to left: "next" is on the left.
- **Doc:** `docs/ARCHITECTURE.md` section 8b; ADR-028.

## S12 Plan editor and map

- **Files:** `site/src/plan.js` (canvas and gestures), `site/src/edit.js` (pure edit math).
- **Main functions:** `openPlan`, `closePlan`, `initPlan`, `drawPlan`, `fitView`, `setTool`, `handlePointerDown`, `applyRoomDrag`, `handlePointerUp`, `toggleDoorAt`, `addRoom`, `jumpToWork`; `applyRoomEdit`, `snapSpan`, `draggedRect`, `makeDoor`.
- **Data:** `state.L`, `state.a`, `state.p`; `session.planDirty`, `session.worldDirty`, `session.selectedRoomId`. Elements `#pv`, `#pbar`, `#tb`, `#ph`.
- **Used by:** `plan.js`: `room-panel.js`, `layout-io.js`, `main.js`, `test-hooks.js`. `edit.js`: `plan.js`, `room-panel.js`.
- **Tests:** `tests/smoke.py`, `tests/getaround.py` (jump), `tests/unit/edit.test.js`.
- **Traps:**
  - `drawPlan` draws only when `session.planDirty` is true. Set it after each change.
  - A drag always starts from the snapshot at drag start. If not, errors add up.
  - 3D walls are rebuilt only when the plan closes (`session.worldDirty`).
  - A viewer taps a dot to jump. The admin long-presses it.
- **Doc:** `docs/ARCHITECTURE.md` sections 4, 7 (jump).

## S13 Room panel and room chips

- **Files:** `site/src/room-panel.js`.
- **Main functions:** `renderRoomPanel`, `renderRoomChips`, `scaleSelectedRoom`, `rotateSelectedRoom`, `deleteSelectedRoom`, `duplicateSelectedRoom`, `setRoomProperty`, `setRoomDimension`, `setPillarChoice`, `walkIntoSelectedRoom`, `FLOOR_LABELS`.
- **Data:** the selected room in `state.L`; `session.selectedRoomId`, `session.spawnRoomId`. Elements `#pp`, `#prooms`.
- **Used by:** `app.js`, `plan.js`, `controls.js`, `test-hooks.js`.
- **Tests:** `tests/smoke.py`.
- **Traps:**
  - If the pillar goes or changes size, the art on it is removed.
  - If a room is deleted, its art, pedestals and doors go too.
  - A new room field also needs `makeRoom` and `validateLayoutImport` (S03) and `migrateSavedState` (S02).

## S14 Templates and layout backup

- **Files:** `site/src/layout-io.js`; data and checks in `site/src/layout.js`.
- **Main functions:** `showTemplates`, `applyTemplate`, `showExport`, `importFromText`, `importLayout`; `TEMPLATES`, `validateLayoutImport`, `IMPORT_ERRORS`.
- **Data:** `state.L` as JSON. Element `#mp`.
- **Used by:** `layout-io.js`: `main.js`, `test-hooks.js`.
- **Tests:** `tests/smoke.py`, `tests/unit/layout.test.js`.
- **Traps:**
  - Import removes art and pedestals of rooms that are not in the file.
  - An import file is untrusted. A field that `validateLayoutImport` does not copy is lost.
- **Doc:** `docs/DATA-MODEL.md`, "Layout export file".

## S15 Main menu, panels, settings

- **Files:** `site/src/panels.js`, `site/index.html` (`#nav`, `#sp`).
- **Main functions:** `openScreen`, `showPanel`, `closePanels`, `openSettings`, `setQuality`, `initSettingsPanel`.
- **Data:** `state.q`, `session.editEnabled`. Elements `#mp`, `#add`, `#lib`, `#sp`, `#cloud`, `#account`.
- **Used by:** `cloud-sync.js`, `add-screen.js`, `layout-io.js`, `art-menu.js`, `app.js`, `avatar.js`, `share.js`, `plan.js`, `main.js`, `test-hooks.js`.
- **Tests:** `tests/smoke.py`.
- **Traps:**
  - Buttons are wired in different files. To find one: `grep -rn "'<button id>'" site/src`.
  - `#cloud` is filled by `cloud-sync.js` (S16), `#account` by `gate.js` (S18).
  - In cloud mode, quality stays on the device (`localStorage` key `gallery-quality`).
- **Doc:** ADR-032.

## S16 Cloud save and sync

- **Files:** `site/src/cloud-sync.js`, `site/src/cloud-rules.js` (pure), `site/src/storage/cloud-data.js` (calls).
- **Main functions:** `startCloud`, `startViewer`, `requestCloudSave`, `writeGallery`, `resolveConflict`, `uploadCloudFiles`, `saveCloudWork`, `deleteCloudWork`, `migrateLocalToCloud`, `clearCloudCopies`, `renderCloudSection`; `createSaveQueue`, `chooseStart`, `workFromRow`, `workToRow`, `galleryColumns`, `savedShapeFromRow`.
- **Data:** tables `gallery` and `works`; IndexedDB `gal-cloud`; element `#sync`.
- **Used by:** `cloud-sync.js`: `app.js`, `panels.js`, `main.js`. `cloud-rules.js`: `cloud-sync.js`, `media.js`, `cloud-data.js`.
- **Tests:** `tests/cloud.py`, `tests/unit/cloud-rules.test.js`.
- **Traps:**
  - A save works only if `updated_at` did not change. If it changed, another device saved first, and the owner must choose.
  - Works do not go through the save queue. They are written directly.
  - Delete order: gallery row, then work row, then files.
  - If the saved shape changes, raise `GALLERY_SHAPE_VERSION`.
- **Doc:** `docs/ARCHITECTURE.md` section 8; ADR-017, ADR-018, ADR-019.

## S17 Images, files, cache

- **Files:** `site/src/media.js`, `site/src/storage/file-cache.js`; limits in `site/src/cloud-rules.js`.
- **Main functions:** `fullImageUrl`, `thumbnailUrl`, `modelBytes`, `showThumbnail`, `prepareImage`, `contentHash`; `getFile`, `getKeptObjectUrl`, `rememberFile`, `downloadStats`, `clearFileCache`; `checkUploadSize`, `objectPath`, `fitWithin`, `firstVisitBytes`.
- **Data:** bucket `gallery`, Cache Storage `gallery-files-v1`.
- **Used by:** `media.js`: `cloud-sync.js`, `sculpture-view.js`, `artworks.js`, `plan.js`, `work-view.js`, `panels.js`. `file-cache.js`: `cloud-sync.js`, `gate.js`, `media.js`.
- **Tests:** `tests/cloud.py`, `tests/unit/cloud-rules.test.js`.
- **Traps:**
  - Signed links change each time, so the browser cache does not help. The key is the object path.
  - A path never gets new bytes. New content needs a new path.
  - Old Safari cannot encode WebP. The code then uses JPEG.
  - Size limits are also on the bucket in `supabase/migrations/0001_init.sql`.
- **Doc:** `docs/ARCHITECTURE.md` section 8; ADR-009.

## S18 Sign-in and roles

- **Files:** `site/src/gate.js` (screens), `site/src/auth-rules.js` (pure), `site/src/storage/cloud-auth.js` (Supabase client).
- **Main functions:** `runGate`, `showAccount`, `showSignIn`, `showCodeEntry`, `showForRole`, `takeInviteFromAddress`; `readBackendConfig`, `parseRole`, `urlWithoutAuthParams`, `authErrorMessage`; `connect`, `getClient`, `fetchRole`, `signInWithGoogle`, `sendEmailCode`, `verifyEmailCode`, `signOut`, `requestError`.
- **Data:** database function `my_role`; `sessionStorage` key `gallery-invite`. Element `#gate`.
- **Used by:** `gate.js`: `main.js`. `auth-rules.js`: `gate.js`, `main.js`, `cloud-auth.js`. `cloud-auth.js`: `cloud-sync.js`, `gate.js`, `cloud-data.js`, `cloud-invites.js`.
- **Tests:** `tests/gate.py`, `tests/unit/auth-rules.test.js`.
- **Traps:**
  - The gate chooses a screen only. The database decides access.
  - Order matters: read the invite, let the library read `?code=`, then clean the address bar.
  - The Supabase library has a fixed version and an integrity hash. Change both, and `package.json`, together.
  - Sign-out must delete the cloud copies on the device.
- **Doc:** `docs/SECURITY.md`; ADR-013, ADR-015, ADR-023.

## S19 Invites and viewers

- **Files:** `site/src/share.js` (screen), `site/src/invite-rules.js` (pure), `site/src/storage/cloud-invites.js` (calls). Redeem starts in `site/src/gate.js`.
- **Main functions:** `openShare`, `closeShare`, `createForm`, `invitesList`, `viewersList`; `makeInviteToken`, `hashInviteToken`, `inviteLink`, `readInviteFragment`, `inviteState`, `redeemMessage`; `createInvite`, `listInvites`, `revokeInvite`, `listViewers`, `removeViewer`, `redeemInvite`.
- **Data:** tables `invites`, `viewers`; function `redeem_invite_status`. Element `#share`.
- **Used by:** `share.js`: `cloud-sync.js` (button in settings). `invite-rules.js`: `gate.js`, `share.js`, `cloud-invites.js`. `cloud-invites.js`: `share.js`, `gate.js`.
- **Tests:** `tests/viewer.py`, `tests/gate.py`, `tests/unit/invite-rules.test.js`, `supabase/tests/security_checks.sql`.
- **Traps:**
  - The database stores only the hash of the token. When the admin creates a link, only the hash is sent.
  - The guest's browser keeps the raw token in `sessionStorage` during sign-in, then sends it in the body of the redeem request. After a network error it keeps the token, so the guest can try again. Never put it in a request URL or a log.
  - The link shows one time only.
  - The database sets the 24 hours. The app does not send it.
- **Doc:** `SPEC.md` section 3, `docs/ARCHITECTURE.md` section 8b; ADR-006, ADR-021.

## S20 Viewer mode

This is not one file. It is `session.readOnly` plus the `viewer` class.

- **Files:** `site/src/main.js` (`boot` sets it), `site/index.html` (search `body.viewer`), `site/src/cloud-sync.js` (`startViewer`, `loadViewerGallery`), `site/src/app.js`, `site/src/controls.js`, `site/src/plan.js`.
- **Data:** `session.readOnly`.
- **Find all uses:** `grep -rn "readOnly" site/src`
- **Tests:** `tests/viewer.py`.
- **Traps:**
  - A new edit control must also be hidden in the `body.viewer` list in `site/index.html`.
  - Hiding is not security. The database must refuse the write.
  - An empty answer can mean that the owner removed the viewer.
- **Doc:** `docs/ARCHITECTURE.md` section 8b; ADR-022.

## S21 Error and quota messages

- **Files:** `site/src/error-rules.js` (pure).
- **Main functions:** `classifyCloudError`, `cloudErrorMessage`, `saveErrorText`, `viewerErrorText`, `checkStorageRoom`, `quotaWarnings`.
- **Data:** the error's status, code and text.
- **Used by:** `cloud-sync.js`, `share.js`, `gate.js`.
- **Tests:** `tests/unit/error-rules.test.js`, `tests/cloud.py`, `tests/gate.py`.
- **Traps:**
  - supabase-js keeps the HTTP status next to the error. `requestError` in `site/src/storage/cloud-auth.js` puts it on the error.
  - Owner, viewer and gate get different words. Change all of them.
  - Sign-in messages are in `auth-rules.js`, invite messages in `invite-rules.js`, import messages in `layout.js`.
- **Doc:** `docs/ARCHITECTURE.md` section 8c; ADR-024. The user guide lists the messages: `GUIDE-he.md` part 11.

## S22 Database and API calls

- **Files:**
  - `supabase/migrations/0001_init.sql`: tables, `is_admin`, `is_viewer`, `my_role`, access policies, bucket.
  - `supabase/migrations/0002_api_grants.sql`: table rights.
  - `supabase/migrations/0003_storage_sync.sql`: `v`, `thumb_bytes`, `touch_updated_at`.
  - `supabase/migrations/0004_invites.sql`: `redeem_invite_status`, 24 hours.
  - `supabase/migrations/0005_keepalive.sql`: `keepalive`.
  - `supabase/migrations/0006_work_details.sql`: `made_on`, `description`.
- **Calls from the app:** only three files. `site/src/storage/cloud-data.js` (`loadGalleryRow`, `saveGalleryRow`, `loadWorkRows`, `upsertWorkRow`, `updateWorkRow`, `deleteWorkRow`, `uploadObject`, `removeObjects`, `signUrls`), `site/src/storage/cloud-auth.js`, `site/src/storage/cloud-invites.js`.
- **Data:** tables `admins`, `viewers`, `invites`, `gallery`, `works`; bucket `gallery`.
- **Used by:** `cloud-data.js`: `cloud-sync.js`, `panels.js`, `file-cache.js`.
- **Tests:** `supabase/tests/security_checks.sql`, run by `supabase/tests/run_local.sh` on plain Postgres with `supabase/tests/supabase_stub.sql`. `tests/fake_supabase.py` does not check access rules.
- **Traps:**
  - Never edit a migration that ran. Add a new numbered file. The owner runs it by hand.
  - The site can go live before the migration runs. `workDetailsInCloud` shows how to handle a missing column.
  - A new table needs RLS, policies and rights in the same file.
  - A new column also needs the column list in `cloud-data.js` and the mapping in `cloud-rules.js`.
- **Doc:** `docs/DATA-MODEL.md` "Database", `docs/SECURITY.md`.

## S23 Shared helpers, markup, styles

- **Files:** `site/src/dom.js`, `site/src/util.js`, `site/index.html` (all markup and all CSS), `site/src/globals.d.ts` (types), `site/src/test-hooks.js` (names for tests), `site/privacy.html` (for Google sign-in).
- **Main functions:** `byId`, `el`, `button`, `onClick`, `IS_COARSE_POINTER`; `makeId`, `deepCopy`, `clamp`; `installTestHooks`.
- **Data:** none.
- **Used by:** `dom.js`: all UI modules, and `world.js`. `util.js`: `room-panel.js`, `plan.js`, `panels.js`, `layout.js`, `cloud-sync.js`, `edit.js`, `inspect-rules.js`, `art-menu.js`. `test-hooks.js`: `main.js`.
- **Find a style:** `grep -nE '^ +/\*' site/index.html` lists the CSS parts. Most name their module. Then read only that part.
- **Traps:**
  - `site/index.html` is large. Do not read all of it. Markup starts after `</style>`.
  - `hidden` must win over `display`. A rule at the top of the CSS does this.
  - Insert user text with `el` or `textContent`, never as HTML.
  - Tests use names such as `S`, `px`, `sel`. If you rename a function, keep the hook.
  - Do not reformat `site/privacy.html`.

## S24 Tests

- **Unit** (`npm test`): `tests/unit/`, one file for each pure module, plus `tests/unit/no-secrets.test.js`. `util.js` has no file of its own.
- **Browser** (start `npm run serve` first, then `python3 <file> http://localhost:8080/`):

| File | Checks | Section |
|---|---|---|
| `tests/smoke.py` | plan, undo, templates, backup, quality | S02, S12, S13, S14 |
| `tests/move.py` | move and resize art | S08 |
| `tests/add.py` | add screen | S09 |
| `tests/sculpture.py` | closer look, compressed GLB | S11 |
| `tests/getaround.py` | jump to a work, running | S05, S12 |
| `tests/avatar.py` | figure and picker | S06 |
| `tests/gate.py` | sign-in, invite links | S18, S19 |
| `tests/cloud.py` | save, sync, migration, cache | S16, S17 |
| `tests/viewer.py` | Share screen, viewer mode | S19, S20 |

- **Shared parts:** `tests/fake_supabase.py`, `tests/fixtures/` (2 compressed GLB files).
- **Database:** `supabase/tests/README.md`.
- **Traps:**
  - While you work, run only the test of your section.
  - Screenshots go to `tests/out/`. Look at them. A green run does not prove the look.
  - `run_local.sh` needs an empty, throwaway database.
- **Doc:** `tests/README.md`.

## S25 Build, checks, deploy

- **Files:** `package.json`, `package-lock.json`, `eslint.config.js`, `jsconfig.json`, `.prettierrc.json`, `.prettierignore`, `.gitignore`, `.github/workflows/pages.yml`, `.github/workflows/keepalive.yml`, `.github/workflows/create-tag.yml`.
- **Commands:** `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run serve`.
- **Data:** repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` (keep-alive only).
- **Used by:** GitHub Pages publishes `site/` after a push to `main`.
- **Traps:**
  - There is no build step. The files in `site/` go live as they are.
  - A push to `main` goes live if checks pass. A change of `.md` files only does not deploy.
  - A new browser test must be added to `pages.yml` by hand.
  - GitHub stops the keep-alive schedule after 60 days without commits.
- **Doc:** `CONTRIBUTING.md`; ADR-020, ADR-025, ADR-026.

## S26 Docs and folders of this repository

Each fact has one home. If two places disagree, the home in this table wins.

| File or folder | Holds | Read it when |
|---|---|---|
| `CLAUDE.md` | rules for Claude | always (loads by itself) |
| `MAP.md` | where things are | always: indexes, then one section |
| `SPEC.md` | what to build: roles, invites, phases | you build a phase or check a requirement; read one section |
| `docs/ARCHITECTURE.md` | how the code works | Index 2 names a section |
| `docs/DATA-MODEL.md` | saved shapes, tables, limits | you change data |
| `docs/DECISIONS.md` | why: ADR-001 to ADR-033 | you want to change a past choice; read one ADR |
| `docs/SECURITY.md` | access controls, release checklist | you touch sign-in, invites, storage or policies |
| `CHANGELOG.md` | what changed for users | you write a change; read "Unreleased" |
| `CONTRIBUTING.md` | commands, code style, PR checklist | you commit |
| `README.md` | short intro | a person is new here |
| `SETUP-he.md` | one-time setup, in Hebrew | you set up Supabase, Google or GitHub |
| `GUIDE-he.md` | user guide, in Hebrew | a screen or message changes |
| `TODO-he.md` | open tasks, in Hebrew | you choose the next task |
| `tests/README.md` | what each test checks | you change a test |
| `supabase/tests/README.md` | database checks | you change the database |
| `site/` | the published site | through a section |
| `site/src/` | the app code | through a section |
| `site/src/storage/` | IndexedDB, Supabase, file cache | S02, S16 to S19 |
| `site/assets/avatar/` | figures and their license | S06 |
| `supabase/migrations/` | database changes, in order | S22 |

## S27 Project notes outside this repository

In the private repository [Barak-HQ](https://github.com/BarakBarz/Barak-HQ), folder `My-Apps/Virtual-Gallery/`:

| File or folder | Holds | Read it when |
|---|---|---|
| `instructions.md` | purpose, status, links to the menu design and old chats | you start work on the project |
| `references/3d-scanning.md` | how to scan a work to GLB (not tested) | the topic is scanning |
| `voice.md` | text style differences (none yet) | you write text |
| `notes/`, `examples/` | empty now, only a README | skip |

Code facts live here, not there. Project status lives there, not here.
