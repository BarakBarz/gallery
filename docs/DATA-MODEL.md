# Data model

All shapes below are what the app holds in memory and, today, saves to IndexedDB (database `gal`, object store `k`, key `s`; see `site/src/storage/local.js`). Phase 3 stores the same JSON in Supabase (see `supabase/migrations/0001_init.sql`). The same shapes are defined once in code as JSDoc typedefs in `site/src/state.js` (`GalleryState`, `Room`, `Door`, `Layout`, `Work`, `Artwork`, `Pedestal`). Keep this file and those typedefs in sync.

The short field names (`w`, `a`, `p`, `L`, `k`, `n`...) are what existing users already have saved. Code uses descriptive variable names, but the saved field names stay as they are; renaming one needs a migration in `migrateSavedState`.

## State `S`

| Field | Type | Meaning |
|---|---|---|
| `w` | `Work[]` | Library of uploaded works |
| `a` | `Artwork[]` | Works hung on walls |
| `p` | `Pedestal[]` | Pedestals, with or without a model |
| `L` | `Layout` | Rooms and doors |
| `q` | `0 \| 1 \| 2` | Graphics quality, per device (stays local in the cloud version) |

## Layout

`Layout = { rooms: Room[], doors: Door[] }`

**Room**
| Field | Type | Notes |
|---|---|---|
| `id` | string | Unique, referenced by `rid` |
| `k` | `'room' \| 'cor'` | Corridors open automatically where they touch another room |
| `n` | string | Display name |
| `x`, `z` | number (m) | Top-left corner on the plan |
| `w`, `d` | number (m) | Width (x) and depth (z). Minimum 1.5 in the editor, maximum 80 |
| `h` | number (m) | Ceiling height, 2.5 to 8 |
| `wall` | `#rrggbb` | Wall color |
| `floor` | `'parquet' \| 'planks' \| 'marble' \| 'concrete'` | |
| `ceil` | `'wood' \| 'white'` | Wood is mahogany slats |
| `pil` | `{ on: 0\|1, s: 1\|1.5\|2\|3 }` | Optional center pillar, `s` is its side length in meters |

**Door**: `{ id, rid, side: 'T'|'B'|'L'|'R', t: 0..1, w }`. `t` is the position along the edge as a fraction, `w` the opening width in meters.

## Work (library item)

| Field | Type | Notes |
|---|---|---|
| `id` | string | Referenced by `Artwork.w` and `Pedestal.m` |
| `n` | string | Name, shown on the wall label and in tooltips (file extension stripped on upload) |
| `y` | string | Year or age, free text |
| `t` | `'i' \| 'g'` | Image or GLB model. The cloud table calls this `kind` (`image` or `model`) |
| `r` | number | Width divided by height, images only |
| `d` | string or ArrayBuffer | Local mode: data URL (image) or the GLB bytes. Cloud mode: replaced by file paths |

## Artwork (hung on a wall)

`{ id, w, p: [x, y, z], n: [nx, ny, nz], h, rid, pl }`
- `p`: world position of the frame center, already offset 0.03 m from the wall.
- `n`: unit normal of the wall it hangs on (pointing into the room).
- `h`: image height in meters (0.6, 1.0 or 1.6 from the menu).
- `rid`: id of the room it moves with. `pl: 1` means it hangs on that room's pillar.

## Pedestal

`{ id, x, z, m, rid, ph, r: [degX, degY, degZ], s }`
- `m`: work id of the model on it, or `null`.
- `ph`: pedestal height (0.3 to 1.6, default 1.1). `r`: model rotation in degrees. `s`: model scale (0.3 to 2).

## Invariants (check these when changing code or importing data)

1. Every `rid` refers to an existing room. When a room is deleted, its artworks, pedestals and doors are deleted.
2. Ids are unique within their collection.
3. `Artwork.w` refers to an image work, `Pedestal.m` to a model work or `null`. Missing works are skipped when rendering, never crash.
4. Room sizes respect the limits above. Imports are validated and clamped.
5. The player position must satisfy `canStand(x, z)` (`world.js`); otherwise it is moved into the first room.

## Layout export file

`{ "type": "gallery-layout", "v": 1, "rooms": Room[], "doors": Door[] }`. It contains no images and no artwork. Artworks and pedestals whose `rid` still exists are kept on import, others are dropped.

## Runtime state (never saved)

`session` in `state.js` (typedef `Session`): view mode, edit toggle, first or third person, player position and look angles, chosen hang size, the nail (`cursor`), a lifted pedestal, the selected room, and dirty flags. `history` holds the undo and redo stacks. Neither is stored anywhere.

## Sign-in session (browser)

With a backend configured, supabase-js keeps the signed-in session in `localStorage` under `sb-<project-ref>-auth-token` (access token, refresh token, user). The app does not read or write it directly; signing out removes it. During Google sign-in the library also keeps a one-time PKCE verifier there until the return. Nothing about the gallery itself is stored there.

## Database (Supabase)

Tables, functions and policies are in `supabase/migrations/0001_init.sql`, with a `comment on` for each one. `0002_api_grants.sql` gives signed-in users (`authenticated`) table rights on `gallery`, `works`, `viewers` and `invites`, so their requests reach the RLS policies; `admins` gets none. Roles come from `public.admins` (by `auth.users` id) and `public.viewers` (by lower-case verified email); `my_role()` returns `admin`, `viewer` or `none`. In Phase 2 the app only calls `my_role()`; the `gallery` and `works` tables are written from Phase 3.

## Versioning

There is no schema version field yet. `migrateSavedState(saved)` in `state.js` upgrades older saves on every load: it fills missing room styles, gives artworks and pedestals without `rid` the nearest room, removes the legacy pedestal flag `up`, defaults a missing work year to `''`, and strips file extensions from old image names. It is unit tested in `tests/unit/state.test.js`. Add `v` to the saved state and the cloud `gallery` row in Phase 3, when the gallery is first written to the cloud, and branch on it inside `migrateSavedState`. (Phase 2 writes no gallery data to the cloud, so there was nothing to version yet.)
