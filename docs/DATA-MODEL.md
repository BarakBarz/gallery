# Data model

All shapes below are what the app holds in memory and, today, saves to IndexedDB (`gal`, key `s`). Phase 3 stores the same JSON in Supabase (see `supabase/migrations/0001_init.sql`). Keep this file in sync with the code.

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
5. The player position must satisfy `ok(x, z)`; otherwise it is moved into the first room.

## Layout export file

`{ "type": "gallery-layout", "v": 1, "rooms": Room[], "doors": Door[] }`. It contains no images and no artwork. Artworks and pedestals whose `rid` still exists are kept on import, others are dropped.

## Versioning

There is no schema version field yet. Add `v` to the saved state and the cloud `gallery` row in Phase 2, and keep a `migrate(state)` function in `state.js` that upgrades older saves (the first migration is: old saves without `rid` get the nearest room).
