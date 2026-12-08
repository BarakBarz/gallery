# Architecture

Status: describes the code after Phase 3 (ES modules under `site/src/`, sign-in gate in front of the app when a backend is configured, the admin's gallery stored in Supabase). Update this file in the same commit as any change that affects it.

## 1. Overview

```
Browser
 ├─ UI layer         DOM panels, top bars, plan-editor canvas (2D)
 ├─ World layer      Three.js scene: walls, floors, ceilings, art, pedestals, avatar, lights
 ├─ Logic layer      layout geometry, edits that move art with rooms, undo/redo (pure data in, data out)
 ├─ Gate             sign-in and role screens, before the app starts (only with a backend)
 └─ Storage layer    local-only mode: IndexedDB "gal"   ·   cloud mode: Supabase rows + private files,
                     with a device cache (Cache Storage for files, IndexedDB "gal-cloud" for the gallery)
```

Rendering is imperative: after the state changes, the world is rebuilt (`buildWorld` in `world.js`, `rebuildArtworks` in `artworks.js`). There is no framework and no virtual DOM. UI panels are built with `document.createElement` and `textContent` (helper `el` in `dom.js`), never with HTML strings.

## 2. Coordinate conventions (read before touching geometry)

- Units are meters. `y` is up, `x` is right, `z` points toward the viewer (down on the plan view).
- The plan canvas draws `x` to the right and `z` downward, so plan and world axes match with no flip.
- Camera forward vector is `(-sin(yaw), -cos(yaw))` on the `x,z` plane. `yaw = 0` looks toward `-z`.
- A room is an axis-aligned rectangle `{x, z, w, d}` where `(x, z)` is its top-left corner on the plan. Sides are named `T` (z = z0), `B` (z = z0 + d), `L` (x = x0), `R` (x = x0 + w).
- A 90-degree rotation step maps an offset `(dx, dz)` from the rotation center to `(-dz, dx)`. This is clockwise on the plan view. A negative step is the inverse.
- Wall thickness is 0.2 m, centered on the rectangle edge. Wall segments get a 0.1 m extension at original rectangle corners so corners close.
- An artwork group is positioned at the wall surface plus 0.03 m along the wall normal. Its local `+z` axis faces the normal, and local `+x` is the viewer's right.

## 3. Geometry engine (`computeGeometry` in `layout.js`)

Input: the layout `{rooms[], doors[]}`. Output: `{segments[], openings[]}` (typedefs `WallSegment` and `Opening` in `layout.js`). Both are recomputed on demand and never saved.

Rules, applied to every edge of every room:
1. An edge lying strictly inside another room's interior is removed (overlapping rooms merge into one space).
2. Two rooms with the same-side edge on the same line: the lower-index room keeps the wall.
3. Two rooms abutting on opposite sides: if either is a corridor (`k === 'cor'`), the overlapping part of both edges is removed and recorded in `opens` (an opening, with a lintel above it). If neither is a corridor, one shared wall remains.
4. Doors cut a gap of width `w` out of any wall on their line, and are also recorded in `opens` with `door: 1`.
5. Segments shorter than 0.04 m are dropped.

Consumers: `buildWorld` (3D meshes) and `drawPlan` (2D lines). Both call the same `computeGeometry`. Collision boxes come from `computeCollisionBoxes(geometry, rooms)`, which mirrors the wall and pillar sizes of `buildWorld`; change both together. Wall pieces that end at an original room corner are extended by 0.1 m (`wallExtent`).

## 4. Art follows its room (`applyRoomEdit` in `edit.js`)

Artworks, pedestals and doors carry `rid`, the id of their room. When a room's rectangle changes (move, stretch, scale, rotate), `applyRoomEdit(before, roomId, newRect, quarterTurns)` returns new layout, artworks and pedestals:
- Rotation: positions and normals rotate about the old center.
- Stretch or scale: per axis, a point within 1 m of an old edge keeps its distance to the matching new edge; other points scale proportionally.
- Art on a pillar (`pl = 1`) translates with the room center and is not scaled.
- Doors keep their side and fraction `t`; rotation remaps the side (T→R→B→L→T) and flips `t` when the edge direction reverses.

`applyRoomEdit` always starts from a snapshot, so dragging recomputes from the drag-start state and never accumulates error. Snapping (`snapValue`, `snapSpan`), drag rectangles (`draggedRect`), scale and rotate rectangles, and new door placement (`makeDoor`) live in the same pure module.

## 5. Undo and redo

Snapshots are JSON strings of `{L, a, p}` (layout, artworks, pedestals). The works library is not included. `history.js` (pure) holds `undoStack` and `redoStack`, each capped at 10. Any edit takes `snapshot()` before the change and calls `recordHistory(before)` (in `app.js`) afterwards, which clears redo. Slider edits take the snapshot at the first `input` event (`session.pendingSnapshot`) and record it on `change`. `undo`/`redo` in `app.js` restore a snapshot and refresh through `afterChange`.

## 6. Rendering and quality

Quality `S.q`: 0 low (no environment map, no shadows, no light decals), 1 medium (environment reflections, contact shadows, wall light), 2 high (adds real shadow maps). Two shadow-casting spot lights and two fill lights are pooled and moved to the room the player is in and the nearest other room, so the shader never recompiles when moving between rooms.

Artwork images use unlit materials with tone mapping off, so colors stay true.

## 7. Walking and collision

`isWalkable(x, z, margin, world)` in `layout.js` (pure), wrapped as `canStand(x, z, margin)` in `world.js`: the point must be inside some room rectangle (with 5 cm slack), farther than the margin from every wall box and pillar, and farther than the margin from every pedestal (a lifted pedestal is ignored). Player margin 0.3 m, third-person camera 0.2 m. Walking tests x and z separately, so the player slides along walls.

## 8. Cloud storage and sync (Phase 3)

Only with a backend configured and an admin signed in (`session.cloud`). Local-only mode is unchanged.

- **Where things live.** The gallery row (`gallery`, id 1) holds layout, artworks and pedestals; each work is a `works` row plus files in the private bucket `gallery`. Images are stored twice: up to 1600 px (WebP, else JPEG, about 300 KB) and a 400 px thumbnail. GLB models are stored as uploaded. Paths are `works/<id>/<contenthash>.<ext>`, so a path never points at different bytes.
- **Saving.** Every change calls `save()` (`app.js`), which in cloud mode writes this device's offline copy at once (`gal-cloud`) and asks the save queue (`createSaveQueue` in `cloud-rules.js`) to write the gallery row 1.5 s after the last change. One write at a time; a failed write is retried (3, 10, 30, 60 s) and never dropped. Works are written directly (upload, rename, delete), not through the queue. The `#sync` mark shows saved, saving, error or conflict.
- **Two devices.** The database stamps `gallery.updated_at` on every write (`0003_storage_sync.sql`). A save sends the value it built on and updates only if it still matches (`saveGalleryRow`). No match means another device saved: the queue stops and the owner chooses to keep this device's version or load the cloud's (ADR-018).
- **Start.** `startCloud` shows this device's offline copy at once (if any), then reads the cloud and decides with `chooseStart`: unsaved edits on this device are pushed, otherwise the cloud wins. If the cloud cannot be read, the device copy stays on screen and edits wait in the queue.
- **Reading files.** `storage/file-cache.js` keeps every downloaded file in Cache Storage keyed by object path. Only misses are downloaded, through signed URLs (30 minutes) asked for in batches. Uploads are put in the cache right away, so the owner never downloads their own files back. `media.js` hides the difference between the modes: in local-only mode it hands out the work's own data.
- **Loading by distance** (`updateStreaming` in `artworks.js`, every 0.5 s and after each rebuild). Sculptures are downloaded and parsed only for rooms within 5 m of the visitor (`roomIdsWithin` in `layout.js`; 0 m means inside) and freed beyond 15 m. Images show their thumbnail everywhere and swap to the full image the same way. A freed file comes back from the device cache, not the network. In local-only mode images have no separate thumbnail, so only sculptures are affected (ADR-016).
- **Migration.** The settings panel offers "העלה את מה ששמור במכשיר לענן" while `gal` holds works or hung art. It uploads every local work that is not yet in the cloud (same id), then replaces the cloud's layout, artworks and pedestals with the local ones. If any upload fails it stops before replacing the layout; running it again uploads only what is missing. `gal` is never written or deleted in cloud mode (ADR-017).
- **Budget.** The settings panel shows the files' total size, what a new visitor who walks through every room downloads (`firstVisitBytes`), how many such visits fit in the monthly 5 GB, and what this visit downloaded. The same estimate goes to the console.
- **Sign-out** deletes the file cache and `gal-cloud` from the device, so a shared device keeps no copy.

## 9. Modules (`site/src/`)

`index.html` holds only markup and styles. Three.js r128 and its GLTFLoader load as classic scripts from CDNs; then `src/main.js` loads as an ES module. Because of the module, the app must be served over `http://` (any static server), not opened as a file.

| Module | Kind | Owns |
|---|---|---|
| `util.js` | pure | `makeId`, `deepCopy`, `clamp` |
| `auth-rules.js` | pure | `readBackendConfig`, email and code checks, `parseRole`, `authErrorMessage`, `urlWithoutAuthParams` |
| `cloud-rules.js` | pure | upload limits, image sizes, `objectPath`, row mapping (`workFromRow`, `workToRow`, `galleryColumns`), `firstVisitBytes`, `chooseStart`, `createSaveQueue` |
| `layout.js` | pure | templates, `computeGeometry`, `doorPosition`, `wallExtent`, `computeCollisionBoxes`, `isWalkable`, `roomIdAt`, `roomIdsWithin`, `validateLayoutImport` |
| `edit.js` | pure | `applyRoomEdit`, `mapAxis`, snapping, `draggedRect`, `scaledRect`, `rotatedRect`, `makeDoor` |
| `history.js` | pure | undo/redo stacks and snapshots |
| `state.js` | no DOM | typedefs for every data shape, the shared `state` (saved), `session` (runtime) and `history` objects, `createDefaultState`, `migrateSavedState` |
| `storage/local.js` | browser | IndexedDB `gal` adapter: `loadState`, `saveState`; the cloud's offline copy in `gal-cloud` |
| `storage/cloud-auth.js` | browser | loads supabase-js (pinned, integrity-checked), the one Supabase client, sign-in calls, `fetchRole` |
| `storage/cloud-data.js` | browser | gallery row (read, conditional write), works rows, upload, remove, batched signed URLs |
| `storage/file-cache.js` | browser | Cache Storage of files by path, batched signing, download counter, `clearFileCache` |
| `media.js` | browser | thumbnail, full image and model bytes of a work in either mode; image resize and encode for upload; content hash |
| `gate.js` | UI | the `#gate` overlay: sign-in (Google, email code), no-access, viewer and error screens; the account row in settings |
| `dom.js` | browser | `byId`, `el` (safe element builder), `button`, `IS_COARSE_POINTER` |
| `textures.js` | Three.js | procedural floor, shadow and glow textures |
| `world.js` | Three.js | renderer, scene, camera, lights, building meshes, collision boxes, `canStand`, quality |
| `artworks.js` | Three.js | frames, labels, pedestals, GLB models, loading by distance (`updateStreaming`) |
| `app.js` | glue | `save`, `snapshot`, `recordHistory`, `commitPlanEdit`, `finishGalleryEdit`, `afterChange`, `undo`, `redo` |
| `cloud-sync.js` | glue / UI | cloud start, save queue and `#sync` mark, conflicts, upload / rename / delete in the cloud, the `#cloud` settings section, migration |
| `panels.js` | UI | menu panel `#mp`, settings panel `#sp`, works list, upload, quality |
| `art-menu.js` | UI | the 3D context menu: hang, pedestals, model sliders |
| `room-panel.js` | UI | room properties panel `#pp` and room-level edits |
| `layout-io.js` | UI | templates menu, export and import |
| `plan.js` | UI | plan canvas, view, gestures, door tool, `drawPlan` |
| `controls.js` | UI | keyboard, look drag, joystick, picking, walking, camera |
| `test-hooks.js` | test | legacy global names for `tests/smoke.py` (ADR-010) |
| `main.js` | entry | local-only or gated start, boot order, toolbar wiring, resize, frame loop |
| `globals.d.ts` | types | declares the `THREE` global for the type checker; never loaded by the browser |

State lives in three shared objects from `state.js`. Modules change them in place and never replace them (`replaceState` swaps the contents of `state` when a save loads).

## 10. Dependency rules

- Pure modules (`util`, `layout`, `edit`, `history`, `auth-rules`, `cloud-rules`) import only other pure modules. No DOM, no `THREE`, no shared state. They are unit tested with `node --test` in `tests/unit/`. `state.js` imports only pure modules and has no DOM, so it is unit tested too.
- `textures`, `world`, `artworks` import pure modules and `state`; they draw but build no UI.
- UI modules (`app`, `panels`, `art-menu`, `room-panel`, `layout-io`, `plan`, `controls`, `cloud-sync`) may import each other. These import cycles are deliberate and safe because every cross-module call happens at runtime, after all modules have loaded; no module calls another while it is being evaluated (ADR-011). Do not add top-level code that calls into another UI module.
- Only `main.js` wires the toolbar buttons that open features, and starts the app.
- `gate.js` never starts the app and never decides access: it shows the screen that matches what the database's `my_role()` answers and hands an admin back to `main.js`. Only `storage/cloud-auth.js` and `storage/cloud-data.js` talk to Supabase (`storage/file-cache.js` fetches the signed URLs that `cloud-data.js` returns).
- Code that shows a work never reads `work.d` directly; it asks `media.js`, which works in both modes.
- `save()` in `app.js` is the one entry for "the state changed": it picks the local adapter (`saveState`) or the cloud (`requestCloudSave`). Work uploads, renames and deletes go to `cloud-sync.js` from `panels.js` in cloud mode.

## 11. Boot and frame loop

0. `main.js` reads `window.GALLERY_CONFIG` (from `site/config.js`) with `readBackendConfig`. Empty: local-only mode, go to step 1 at once, exactly as before Phase 2. Filled: `runGate` shows `#gate`, loads supabase-js from jsDelivr, lets it exchange a `?code=` returned by Google (PKCE), removes sign-in leftovers from the address bar (the `#` fragment is kept for invite links), and asks `my_role()`. No session: sign-in screen. `none`: "אין לך גישה" screen. `viewer`: an approved-viewer screen (viewer mode arrives in Phase 4). `admin`: `#gate` hides and steps 1 to 3 run; the signed-in email and a sign-out button go into the settings panel. Signing out deletes this device's cloud copies and reloads the page back to the gate. A failed `my_role` call shows an error screen with a retry button, never the app; if this device holds the admin's own offline copy, a second button opens it (writes still go through RLS when the connection is back).
1. `main.js` fills `state` with the default template, wires input, installs test hooks, sizes the canvases, applies quality, builds the world, and starts `requestAnimationFrame`.
2. Local-only mode: `loadState()` reads IndexedDB. If a save exists, `migrateSavedState` upgrades it, `replaceState` swaps it in, and the world and artworks are rebuilt. Cloud mode: `startCloud` (section 8) does the same from the offline copy and then from the cloud.
3. Each frame: in plan mode, `drawPlan()` (which returns at once unless `session.planDirty`); in gallery mode, `updateGalleryFrame(dt)` (which also moves the pooled lights every 20 frames and checks what to load every 0.5 s) then render. `dt` is capped at 0.05 s.
