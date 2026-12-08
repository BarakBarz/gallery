# Architecture

Status: describes the code as it is today (`site/index.html`, one file) and the target layout for Phase 1b. Update this file in the same commit as any change that affects it.

## 1. Overview

```
Browser
 ├─ UI layer         DOM panels, top bars, plan-editor canvas (2D)
 ├─ World layer      Three.js scene: walls, floors, ceilings, art, pedestals, avatar, lights
 ├─ Logic layer      layout geometry, edits that move art with rooms, undo/redo (pure data in, data out)
 └─ Storage layer    today: IndexedDB "gal"   ·   Phase 3: Supabase (rows + private files)
```

Rendering is imperative: after the state changes, the world is rebuilt (`buildWorld`, `rebuild`). There is no framework and no virtual DOM.

## 2. Coordinate conventions (read before touching geometry)

- Units are meters. `y` is up, `x` is right, `z` points toward the viewer (down on the plan view).
- The plan canvas draws `x` to the right and `z` downward, so plan and world axes match with no flip.
- Camera forward vector is `(-sin(yaw), -cos(yaw))` on the `x,z` plane. `yaw = 0` looks toward `-z`.
- A room is an axis-aligned rectangle `{x, z, w, d}` where `(x, z)` is its top-left corner on the plan. Sides are named `T` (z = z0), `B` (z = z0 + d), `L` (x = x0), `R` (x = x0 + w).
- A 90-degree rotation step maps an offset `(dx, dz)` from the rotation center to `(-dz, dx)`. This is clockwise on the plan view. A negative step is the inverse.
- Wall thickness is 0.2 m, centered on the rectangle edge. Wall segments get a 0.1 m extension at original rectangle corners so corners close.
- An artwork group is positioned at the wall surface plus 0.03 m along the wall normal. Its local `+z` axis faces the normal, and local `+x` is the viewer's right.

## 3. Geometry engine (`calcGeo`)

Input: the layout `{rooms[], doors[]}`. Output: `{segs[], opens[]}`.

Rules, applied to every edge of every room:
1. An edge lying strictly inside another room's interior is removed (overlapping rooms merge into one space).
2. Two rooms with the same-side edge on the same line: the lower-index room keeps the wall.
3. Two rooms abutting on opposite sides: if either is a corridor (`k === 'cor'`), the overlapping part of both edges is removed and recorded in `opens` (an opening, with a lintel above it). If neither is a corridor, one shared wall remains.
4. Doors cut a gap of width `w` out of any wall on their line, and are also recorded in `opens` with `door: 1`.
5. Segments shorter than 0.04 m are dropped.

Consumers: `buildWorld` (3D meshes and collision boxes) and `drawPlan` (2D lines). Both must call the same `calcGeo`.

## 4. Art follows its room (`applyEdit`)

Artworks, pedestals and doors carry `rid`, the id of their room. When a room's rectangle changes (move, stretch, scale, rotate), `applyEdit(before, roomId, newRect, quarterTurns)` returns new layout, artworks and pedestals:
- Rotation: positions and normals rotate about the old center.
- Stretch or scale: per axis, a point within 1 m of an old edge keeps its distance to the matching new edge; other points scale proportionally.
- Art on a pillar (`pl = 1`) translates with the room center and is not scaled.
- Doors keep their side and fraction `t`; rotation remaps the side (T→R→B→L→T) and flips `t` when the edge direction reverses.

`applyEdit` always starts from a snapshot, so dragging recomputes from the drag-start state and never accumulates error.

## 5. Undo and redo

Snapshots are JSON strings of `{L, a, p}` (layout, artworks, pedestals). The works library is not included. `HU` is the undo stack and `HR` the redo stack, each capped at 10. Any edit calls `push(before)` with a snapshot taken before the change, which clears redo. Slider edits take the snapshot at the first `input` event and push on `change`.

## 6. Rendering and quality

Quality `S.q`: 0 low (no environment map, no shadows, no light decals), 1 medium (environment reflections, contact shadows, wall light), 2 high (adds real shadow maps). Two shadow-casting spot lights and two fill lights are pooled and moved to the room the player is in and the nearest other room, so the shader never recompiles when moving between rooms.

Artwork images use unlit materials with tone mapping off, so colors stay true.

## 7. Walking and collision

`ok(x, z, margin)`: the point must be inside some room rectangle, farther than the margin from every wall box and pillar, and farther than the margin from every pedestal (a lifted pedestal is ignored). Player margin 0.3 m, third-person camera 0.2 m.

## 8. Code map of `site/index.html` today (top to bottom)

utilities and layout templates → state and storage (IndexedDB) → history → procedural textures → scene, lights, environment → geometry (`calcGeo`, `buildWorld`) → walkability → artworks and pedestals → 3D picking, menus → settings and upload → 3D controls → plan editor (`applyEdit`, pointer handling, properties panel, templates, export/import) → plan drawing → main loop and boot.

## 9. Target layout for Phase 1b

```
site/
  index.html          markup and styles only
  config.js           public Supabase settings
  src/
    main.js           boot, wiring
    state.js          state shape, typedefs, defaults, migration of old saves
    layout.js         PURE: calcGeo, doorPos, templates      (no DOM, no THREE)
    edit.js           PURE: applyEdit, snapping helpers      (no DOM, no THREE)
    history.js        PURE: snapshot, push, undo, redo       (no DOM, no THREE)
    world.js          Three.js build of walls, floors, ceilings, lights
    artworks.js       frames, labels, pedestals, models
    controls.js       movement, camera, joystick, picking
    plan.js           plan canvas drawing and pointer editing
    panels.js         settings, menus, properties, templates, export/import
    storage/local.js  IndexedDB adapter
    storage/cloud.js  Supabase adapter (Phase 3)
tests/
  unit/               node --test, for the PURE modules
  smoke.py            browser smoke test
```

Dependency direction: pure modules import nothing from the others; `world`, `artworks`, `plan`, `panels`, `controls` import pure modules and `state`; only `main` imports everything. Storage adapters implement one interface: `load() → state`, `saveState(state)`, `saveWork(work)`, `deleteWork(id)`, `getFileUrl(path)`.
