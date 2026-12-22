# Architecture

Status: describes the code after Phase 7 (ES modules under `site/src/`, sign-in gate in front of the app when a backend is configured, the admin's gallery stored in Supabase, invite links, a read-only viewer mode, error and quota messages, the keep-alive workflow, moving hung art, and the closer look at a sculpture). Update this file in the same commit as any change that affects it.

## 1. Overview

```
Browser
 ├─ UI layer         DOM panels, top bars, plan-editor canvas (2D)
 ├─ World layer      Three.js scene: walls, floors, ceilings, art, pedestals, avatar, lights
 ├─ Logic layer      layout geometry, edits that move art with rooms, undo/redo (pure data in, data out)
 ├─ Gate             sign-in, invite and role screens, before the app starts (only with a backend)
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

### Hanging and moving art on walls (`hang.js`, Phase 6)
Where a frame goes is decided by one pure function, `placeOnWall(point, normal, face, height, ratio)`, used both for hanging a new work and for moving a hung one, so the two always follow the same rules:
- The frame is centered on the tap point, then moved the least needed so the whole frame (image, mat and molding, `frameOuterSize`) stays on the tapped face, and the image stays at least 0.4 m above the floor and 0.3 m below the top of the face (`clampHangHeight`). A frame wider than its face is centered on it.
- The center sits 0.03 m off the face along its normal (`ART_WALL_OFFSET_M`, against z-fighting). The normal is rounded to one axis (`axisNormal`).
- The face is a box stored on each wall mesh by `buildWorld` (`userData.face`) and handed back by picking (`PickHit.face`): a wall piece without the 0.1 m at each end where a corner wall or a door jamb stands (`wallFace`), the wall above an opening from the door top up (`lintelFace`), or the four sides of a pillar (`pillarFace`). Change these together with the meshes in `world.js`.
- `rid` is the tapped wall's room (for a lintel, the room around the frame); `pl` is 1 on a pillar.

**Moving** (`art-menu.js`): "✋ הזז יצירה" sets `session.carriedArtworkId`. The artwork stays in `state.a` at its old place, drawn see-through, without shadow and not pickable (so a tap on it reaches the wall behind). A wall tap calls `placeCarriedArtwork`, which changes only `p`, `n`, `rid` and `pl` (one undo step, then `save()`). A floor tap, Escape, "↩ החזר למקומו", opening the plan, turning edit mode off, or undo/redo cancel it through `cancelArtworkMove` in `app.js`; since nothing was changed, cancelling saves nothing and adds no undo step. **Resizing** sets `h` to one of the three hang sizes and keeps the place; only the height is clamped again (`resizedPosition`). Viewers never get the menu (section 8b).

## 5. Undo and redo

Snapshots are JSON strings of `{L, a, p}` (layout, artworks, pedestals). The works library is not included. `history.js` (pure) holds `undoStack` and `redoStack`, each capped at 10. Any edit takes `snapshot()` before the change and calls `recordHistory(before)` (in `app.js`) afterwards, which clears redo. Slider edits take the snapshot at the first `input` event (`session.pendingSnapshot`) and record it on `change`. `undo`/`redo` in `app.js` restore a snapshot and refresh through `afterChange`.

## 6. Rendering and quality

Quality `S.q`: 0 low (no environment map, no shadows, no light decals), 1 medium (environment reflections, contact shadows, wall light), 2 high (adds real shadow maps). Two shadow-casting spot lights and two fill lights are pooled and moved to the room the player is in and the nearest other room, so the shader never recompiles when moving between rooms.

Artwork images use unlit materials with tone mapping off, so colors stay true.

## 7. Walking and collision

`isWalkable(x, z, margin, world)` in `layout.js` (pure), wrapped as `canStand(x, z, margin)` in `world.js`: the point must be inside some room rectangle (with 5 cm slack), farther than the margin from every wall box and pillar, and farther than the margin from every pedestal (a lifted pedestal is ignored). Player margin 0.3 m, third-person camera 0.2 m. Walking tests x and z separately, so the player slides along walls.

**Speed** (Phase 8, constants in `layout.js`): walking 3 m/s, running 5.5 m/s. Running is Shift on a keyboard; on touch the 🏃 toggle beside the joystick (`#run`, on until tapped again) or the finger pulled past the joystick pad's edge (60 px from its center; full walking speed is at 50 px). Each frame moves at most `MAX_FRAME_SECONDS` (0.05 s, the cap in `main.js`), and collision is checked only at the end of a step, so a step must stay shorter than the player margin: running gives 0.275 m < 0.3 m, and walls (0.2 m thick, 0.3 m margin on each side) can never be stepped over. A unit test fails if a speed change breaks this.

**Speed ramp and third person** (Phase 9). The player's velocity eases toward the input's (`rampVelocity` in `gait.js`, time constants 0.06 s speeding up and 0.04 s slowing down, exponential so frame-rate independent). The result is a blend of the old and the target velocity, so it is never faster than the running speed and the step limit above still holds. A blocked axis loses its speed. Third person uses slower speeds (`THIRD_PERSON_WALK_SPEED_MPS` 1.6, `THIRD_PERSON_RUN_SPEED_MPS` 3.2 in `layout.js`, ADR-031), because the figure's short legs could only keep a grip at 3 and 5.5 m/s by stepping about four times faster than its clips.

**Walking figure** (Phase 9, `avatar.js`). The avatar group of `world.js` holds the simple figure (body, head, nose) and, once loaded, the chosen figure (ADR-030): one of five Quaternius figures in `site/assets/avatar/` that share one skeleton and three clips (`Idle`, `Walk`, `Run`). Only the chosen file is fetched, on the first switch to third person or when picked, and each parsed figure is kept for the session; a failed load keeps the simple figure and only warns in the console. Figures are scaled to 1.5 m (`FIGURE_HEIGHT_M`; 1.7 m at first, smaller at the owner's request) from their bones, not their bounding box (a quantized skinned mesh's box is meaningless); skinned meshes are never frustum-culled. Each frame in third person, `updateGalleryFrame` passes the velocity the player really moved (after collision) to `updateAvatar`: `gaitWeights` blends idle, walk and run by that speed, `playbackRates` sets each clip's rate to speed over the clip's own speed (`WALK_CLIP_SPEED_MPS` about 0.77, `RUN_CLIP_SPEED_MPS` about 1.45 at 1.5 m: measured from the foot bones in the file's units and scaled with the figure's height, since a smaller figure takes shorter steps), clamped to 0.5..2.4, so the planted foot stays still. The figure turns toward its walking direction (`turnToward`, shortest way, 0.05 s time constant), not with the camera. Nothing runs in first person or while the sculpture view is open (the frame loop does not call `updateGalleryFrame` then).

**Third-person camera.** Distances from 3 m down are tried in 0.25 m steps, then 5 cm steps below 0.5 m, until one is 0.2 m clear of walls (`canStand` with the camera margin); if none is, the camera stands at the player. The camera then follows that target smoothly (`followPoint`, 0.05 s), jumps when it is more than 2 m away (switching view, a jump to a work), and falls back to the checked target if the smoothed point is not clear. Closer than 0.9 m, the figure's materials turn 35% opaque (`figureOpacity`).

**Figure picker.** "🧍 דמות" (`#avatar-pick`, shown only in third person, for viewers too) opens the menu panel with a preview picture and Hebrew name per figure. A pick swaps the figure in place and is stored in `localStorage` under `gal.avatar` (the file name without `.glb`); a missing or unknown value means the Knight. It is not part of `state` and never reaches the database.

**Jump to a work** (Phase 8). `viewingSpot(target, world)` in `layout.js` (pure, unit tested) picks where to stand: 1.8 m in front of an image along its wall normal, or 2 m from a pedestal toward its room's center (from the south if the pedestal is at the very center). A candidate must be walkable, inside the work's room, and for an image at least 0.7 m in front of its wall (so never behind it, in the next room). If the preferred point fails: nearer points on the same line (0.1 m steps down to 0.7 m, for a narrow corridor), then rings around it (0.25 m apart up to 4 m, for a pillar or pedestal in the way), then the room's center spiraling out (as `spawnInRoom`). The result always faces the work: `yaw = atan2(-dx, -dz)` toward it, and a pitch toward its height (an image's center, or 0.3 m above a pedestal's top), clamped to ±1 rad. `standBeforeWork(kind, id)` in `world.js` feeds it the live collision boxes and sets `session.player`. On the map (`plan.js`), a viewer taps a dot (within 24 px; a pan that moved 8 px or more is not a tap); the admin long-presses one for 500 ms in the select tool, since a tap there selects or drags a room, and moving 4 px (the room drag's dead zone) cancels it. The jump closes the plan first (which rebuilds the world after edits), then places the player. It is not an undo step and saves nothing.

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

## 8b. Invites and viewer mode (Phase 4)

Only with a backend configured. SPEC.md section 3 is the flow; this is where each step lives.

- **Creating a link** (`share.js`, admin only, from "🔗 שיתוף וצופים" in the settings). `makeInviteToken` (`invite-rules.js`) takes 32 bytes from `crypto.getRandomValues`, base64url. `hashInviteToken` is the hex SHA-256 of the token text, the same as the database computes. Only the hash, the label and the limit are inserted (`createInvite` in `storage/cloud-invites.js`); the database sets `expires_at` to 24 hours by its own clock (`0004_invites.sql`). The link `https://<page>/#invite=<token>` is shown once, with copy and (where the browser has it) share buttons, and forgotten when the panel closes.
- **Lists.** The same panel lists invites (label, created, expires, used of max, state from `inviteState`) with a revoke button while active, and viewers (email, since when, through which link) with a remove button. Remove sets `viewers.revoked`; revoke sets `invites.revoked`. RLS allows both only to an admin.
- **Opening a link** (`gate.js`). `takeInviteFromAddress` runs before anything else in `runGate`: it moves a well-formed token from the fragment into `sessionStorage` (`gallery-invite`) and removes the fragment from the address bar with `history.replaceState`. A fragment never reaches a server, and `signInWithGoogle` redirects to the page address without it, so the token travels only inside this tab and, at the end, in the body of one request.
- **Redeeming** (`showForRole` in `gate.js`). After sign-in, `my_role` is asked first. An admin or an approved viewer just has the kept token forgotten (no use spent). Anyone else with a kept token calls `redeem_invite_status` (`redeemInvite`): `ok` asks the role again and enters as a viewer; `expired`, `full`, `revoked`, `invalid` or `no_email` shows its Hebrew message (`redeemMessage`) and forgets the token. A network error keeps the token, so "נסו שוב" can redeem it.
- **Viewer mode.** `runGate` resolves `{email, role}` for both roles. For a viewer, `main.js` sets `session.readOnly`, turns editing off, adds the `viewer` class to `<body>` and renames the plan button to "🗺 מפה", before the controls are wired. The class hides every editing control in CSS (undo, redo, the 🖼 menu, the plan tools and room panel, upload, edit mode and the works list in the settings); the settings keep quality and sign-out. `save`, `undo` and `redo` (`app.js`) return at once in read-only mode, `plan.js` turns every press into a pan, and `controls.js` opens a tapped work in `work-view.js` instead of setting a nail or opening a menu. None of this is the control: RLS refuses a viewer every write. On the map a viewer's tap on a work's dot jumps to stand in front of it (section 7), and the map's help line (`#ph`) shows the viewer's own text.
- **Viewer data** (`startViewer` in `cloud-sync.js`). This device's copy (if any) shows at once, then the cloud's row and works. No save queue exists for a viewer. The cloud is read again when the connection returns or when the tab becomes visible after 10 minutes away. An empty answer may mean the owner removed this viewer (RLS returns no rows): the role is asked again and, without access, the device's copies are deleted and the page reloads to the gate.
- **Closer look** (`work-view.js`). Full image (from the device cache or one download) over the whole screen with name and year, or a sculpture to turn and zoom (below). Also opens for the admin when "מצב עריכה" is off. Opening adds one browser history entry (`history.pushState`, same address), so the phone's back gesture closes the overlay (`popstate`) instead of leaving the app; ✕ and Escape step back over that entry, so no stray entries pile up.
- **Closer look at a sculpture** (`sculpture-view.js`, Phase 7, ADR-028). A tap on the sculpture's meshes or its pedestal picks the pedestal (`attachModel` gives model meshes the pedestal's pick data).
  - *One renderer.* Phones limit WebGL contexts, so there is no second canvas. `body.sculpture-open` raises the gallery canvas `#c3` above the toolbar and joystick (z-index 19), and `#work-view.wv-3d` turns see-through above it (z-index 20) with only its gesture stage, ✕, "⟲ איפוס" and the caption. Each frame `main.js` asks `renderSculptureFrame()` first: while the view is open it returns true, the gallery neither moves nor draws, and the small scene is drawn only after something changed (a gesture, a resize, the model arriving).
  - *The model.* If the gallery has it parsed (`loadedModel` in `artworks.js`), the view takes `clone(true)`: geometry and materials are shared, nothing is freed on close. Otherwise it reads the bytes through `modelBytes` (`media.js`: the work's own data locally, else the device cache, else one download) and parses with `parseModel`, and frees that copy on close. Either way the file is never downloaded twice. The model is already normalized to a 1 m cube and centered on its bounding box; its radius is the farthest vertex from that center, so the fit holds at any turn. The scene's environment map is the gallery's (medium and high quality), so materials look the same and need no extra shader variant.
  - *The view.* The camera stays on +z looking at the center; the sculpture turns in a pivot. All math is in `inspect-rules.js` (pure, unit tested): orientation is a quaternion; a drag of (dx, dy) pixels turns by 0.008 rad per pixel around the screen axis (dy, dx, 0), multiplied on the left so it is always about the screen's axes (trackball); a two-finger twist rolls about the line of sight; zoom is 1 (whole sculpture, `fitDistance` from the radius, the narrower field of view and a 15% margin) to 4; the start view and reset are the pedestal's rotation `r` (Euler XYZ, as `applyModelTransform` sets it) at zoom 1. The pedestal's scale `s` is ignored here. A double tap is two taps within 320 ms and 30 px.

## 8c. Errors, quotas and keep-alive (Phase 5)

- **One classifier.** Every failed cloud request is named by `classifyCloudError` (`error-rules.js`, ADR-024): `offline` (this device, from `navigator.onLine`), `unavailable` (no answer, 5xx, or 540 from a paused project), `quota` (402, a project restricted for exceeding a free quota), `too_large`, `session` (401 or an expired token), `denied` (RLS or grants), `busy` (429) or `unknown`. It reads `status`, `statusCode`, `code`, `name`, `error` and `message`, whichever exist. Database calls in `storage/` attach their answer's HTTP status with `requestError`, because supabase-js keeps it next to the error, not on it.
- **Words per reader.** `cloudErrorMessage(kind, audience)` gives the Hebrew text: the owner (`admin`) is told what to do in the Supabase dashboard (Restore, Usage); a `viewer` is told to try later or tell the owner; the gate (`anyone`) speaks to both. Used by: the gate's error screen, the owner's `#sync` mark after a failed save (`saveErrorText`), a viewer's mark after a failed read (`viewerErrorText`), upload results, rename and delete alerts, and the Share screen.
- **The `#sync` mark explains itself.** A warning stores its full text in `data-detail`; the mark then takes taps (CSS `#sync[data-detail]`) and `showSyncDetail` shows the text. A failed download (`onDownloadError` in `storage/file-cache.js`) puts "some works did not load" in the mark once per visit, unless the cause is unknown.
- **Storage before upload.** `uploadCloudFiles` checks each file against the free 1 GB with `checkStorageRoom` (an image counts as 400 KB, its size after shrinking; a model as its own size): over the limit it is refused with a reason, above 80% the owner is asked once per batch. The settings panel adds `quotaWarnings` (storage above 80% or over, a first visit above 100 MB).
- **Keep-alive.** `.github/workflows/keepalive.yml` calls `public.keepalive()` (`0005_keepalive.sql`) signed out every three days, so the free project is not paused (ADR-025). It is not part of the site.

## 9. Modules (`site/src/`)

`index.html` holds only markup and styles. Three.js r128, its GLTFLoader and the decoders for compressed GLB files (DRACOLoader, which fetches its WASM decoder on first use, and meshopt_decoder.js) load as classic scripts from CDNs, all from the same three.js version; then `src/main.js` loads as an ES module. Because of the module, the app must be served over `http://` (any static server), not opened as a file.

| Module | Kind | Owns |
|---|---|---|
| `util.js` | pure | `makeId`, `deepCopy`, `clamp` |
| `library.js` | pure | search and filters of the works screen, where a work is shown, cleaning dates and descriptions, batch details, the order of "הבאה" in the closer look (`galleryOrder`) |
| `auth-rules.js` | pure | `readBackendConfig`, email and code checks, `parseRole`, `authErrorMessage`, `urlWithoutAuthParams` |
| `invite-rules.js` | pure | invite token and hash, `inviteLink`, `readInviteFragment`, `clampMaxUses`, `cleanLabel`, `inviteState`, `parseRedeemReason`, `redeemMessage` |
| `error-rules.js` | pure | `classifyCloudError`, `cloudErrorMessage`, `saveErrorText`, `viewerErrorText`, `checkStorageRoom`, `quotaWarnings` |
| `cloud-rules.js` | pure | upload limits, image sizes, `objectPath`, row mapping (`workFromRow`, `workToRow`, `galleryColumns`), `firstVisitBytes`, `chooseStart`, `createSaveQueue` |
| `layout.js` | pure | templates, `computeGeometry`, `doorPosition`, `wallExtent`, `computeCollisionBoxes`, `isWalkable`, `viewingSpot`, walking and running speeds (first and third person), `roomIdAt`, `roomIdsWithin`, `validateLayoutImport` |
| `edit.js` | pure | `applyRoomEdit`, `mapAxis`, snapping, `draggedRect`, `scaledRect`, `rotatedRect`, `makeDoor` |
| `hang.js` | pure | where a frame hangs: `placeOnWall`, `wallFace`, `lintelFace`, `pillarFace`, `frameOuterSize`, `resizedPosition` |
| `history.js` | pure | undo/redo stacks and snapshots |
| `state.js` | no DOM | typedefs for every data shape, the shared `state` (saved), `session` (runtime) and `history` objects, `createDefaultState`, `migrateSavedState` |
| `storage/local.js` | browser | IndexedDB `gal` adapter: `loadState`, `saveState`; the cloud's offline copy in `gal-cloud` |
| `storage/cloud-auth.js` | browser | loads supabase-js (pinned, integrity-checked), the one Supabase client, sign-in calls, `fetchRole`, `requestError` |
| `storage/cloud-data.js` | browser | gallery row (read, conditional write), works rows, upload, remove, batched signed URLs |
| `storage/cloud-invites.js` | browser | invites (create, list, revoke), viewers (list, remove), `redeemInvite` |
| `storage/file-cache.js` | browser | Cache Storage of files by path, batched signing, download counter, `onDownloadError`, `clearFileCache` |
| `media.js` | browser | thumbnail, full image and model bytes of a work in either mode; image resize and encode for upload; content hash |
| `gate.js` | UI | the `#gate` overlay: sign-in (Google, email code), invite redemption, no-access and error screens; the account row in settings |
| `share.js` | UI | the admin's `#share` panel: create a link, show it once, lists of links and viewers with revoke and remove |
| `gait.js` | pure | walking rules: `rampVelocity`, `gaitWeights`, `playbackRates`, `turnToward`, `followPoint`, `figureOpacity`, clip speeds |
| `inspect-rules.js` | pure | closer look at a sculpture: quaternions, `dragRotation`, `rollRotation`, `twoFingerChange`, `pinchZoom`, `wheelZoom`, `fitDistance`, `startView`, `isDoubleTap` |
| `work-view.js` | UI | the `#work-view` overlay: one work larger, with name and year; its history entry for the back gesture |
| `sculpture-view.js` | Three.js / UI | the sculpture's closer look: small scene, camera, lights, gestures, render on demand with the gallery's renderer |
| `dom.js` | browser | `byId`, `el` (safe element builder), `button`, `IS_COARSE_POINTER` |
| `textures.js` | Three.js | procedural floor, shadow and glow textures |
| `world.js` | Three.js | renderer, scene, camera, lights, building meshes, collision boxes, `canStand`, `standBeforeWork`, quality |
| `avatar.js` | Three.js / UI | the third-person figure: list of figures, loading, clip mixing, turning, fading, the `🧍 דמות` picker, the choice in `localStorage` |
| `artworks.js` | Three.js | frames, labels, pedestals, GLB models, loading by distance (`updateStreaming`) |
| `app.js` | glue | `save`, `snapshot`, `recordHistory`, `commitPlanEdit`, `finishGalleryEdit`, `cancelArtworkMove`, `afterChange`, `undo`, `redo` |
| `cloud-sync.js` | glue / UI | cloud start (admin, or read-only for a viewer), save queue and `#sync` mark, conflicts, upload / rename / delete in the cloud, the `#cloud` settings section, migration |
| `panels.js` | UI | menu panel `#mp`, the main menu's screens (add `#add`, works `#lib` with its grid `#wl` and one-work editor `#we`, settings `#sp`), `uploadNewWorks`, quality |
| `add-screen.js` | UI | the add screen's pick buttons, review list and shared details, dropping files on the window (`#drop`) |
| `art-menu.js` | UI | the 3D context menu: hang, move and resize art, pedestals, model sliders |
| `room-panel.js` | UI | room properties panel `#pp` and room-level edits |
| `layout-io.js` | UI | templates menu, export and import |
| `plan.js` | UI | plan canvas, view, gestures, door tool, jump to a work's dot, `drawPlan` |
| `controls.js` | UI | keyboard, look drag, joystick, run toggle, picking, walking and running with the speed ramp, first- and third-person camera |
| `test-hooks.js` | test | legacy global names for `tests/smoke.py` (ADR-010), plus hooks for later browser tests (`AV`, `CAM` for `tests/avatar.py`) |
| `main.js` | entry | local-only or gated start, boot order, toolbar wiring, resize, frame loop |
| `globals.d.ts` | types | declares the `THREE` global for the type checker; never loaded by the browser |

State lives in three shared objects from `state.js`. Modules change them in place and never replace them (`replaceState` swaps the contents of `state` when a save loads).

## 10. Dependency rules

- Pure modules (`util`, `layout`, `edit`, `hang`, `history`, `auth-rules`, `cloud-rules`, `invite-rules`, `error-rules`, `inspect-rules`) import only other pure modules. No DOM, no `THREE`, no shared state. They are unit tested with `node --test` in `tests/unit/`. `state.js` imports only pure modules and has no DOM, so it is unit tested too.
- `textures`, `world`, `artworks` import pure modules and `state`; they draw but build no UI.
- UI modules (`app`, `panels`, `art-menu`, `room-panel`, `layout-io`, `plan`, `controls`, `cloud-sync`, `share`, `work-view`) may import each other. These import cycles are deliberate and safe because every cross-module call happens at runtime, after all modules have loaded; no module calls another while it is being evaluated (ADR-011). Do not add top-level code that calls into another UI module.
- Only `main.js` wires the toolbar buttons that open features, and starts the app.
- `gate.js` never starts the app and never decides access: it shows the screen that matches what the database's `my_role()` and `redeem_invite_status()` answer and hands an admin or a viewer back to `main.js`. Only `storage/cloud-auth.js`, `storage/cloud-data.js` and `storage/cloud-invites.js` talk to Supabase (`storage/file-cache.js` fetches the signed URLs that `cloud-data.js` returns).
- Code that shows a work never reads `work.d` directly; it asks `media.js`, which works in both modes.
- `save()` in `app.js` is the one entry for "the state changed": it picks the local adapter (`saveState`) or the cloud (`requestCloudSave`). Work uploads, renames and deletes go to `cloud-sync.js` from `panels.js` in cloud mode.

## 11. Boot and frame loop

0. `main.js` reads `window.GALLERY_CONFIG` (from `site/config.js`) with `readBackendConfig`. Empty: local-only mode, go to step 1 at once, exactly as before Phase 2. Filled: `runGate` shows `#gate`, loads supabase-js from jsDelivr, lets it exchange a `?code=` returned by Google (PKCE), removes sign-in leftovers from the address bar (the `#` fragment is kept for invite links), and asks `my_role()`. Before connecting, an `#invite=` token moves from the address bar to `sessionStorage` (section 8b). No session: sign-in screen. `none` with a kept token: the token is redeemed (section 8b). `none` otherwise: "אין לך גישה" screen. `admin` or `viewer`: `#gate` hides and steps 1 to 3 run, a viewer in viewer mode; the signed-in email and a sign-out button go into the settings panel. Signing out deletes this device's cloud copies and reloads the page back to the gate. A failed `my_role` call shows an error screen that says why (section 8c) with a retry button, never the app; if this device holds this account's own offline copy (admin or viewer), a second button opens it (writes still go through RLS when the connection is back).
1. `main.js` fills `state` with the default template, wires input, installs test hooks, sizes the canvases, applies quality, builds the world, and starts `requestAnimationFrame`.
2. Local-only mode: `loadState()` reads IndexedDB. If a save exists, `migrateSavedState` upgrades it, `replaceState` swaps it in, and the world and artworks are rebuilt. Cloud mode: `startCloud` (section 8, and 8b for a viewer) does the same from the offline copy and then from the cloud.
3. Each frame: while a sculpture's closer look is open, only `renderSculptureFrame()` (section 8b), which draws only after a change; in plan mode, `drawPlan()` (which returns at once unless `session.planDirty`); in gallery mode, `updateGalleryFrame(dt)` (which also moves the pooled lights every 20 frames and checks what to load every 0.5 s) then render. `dt` is capped at 0.05 s.
