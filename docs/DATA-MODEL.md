# Data model

All shapes below are what the app holds in memory. In local-only mode it saves them to IndexedDB (database `gal`, object store `k`, key `s`; see `site/src/storage/local.js`). In cloud mode (Phase 3) the same JSON lives in Supabase (`supabase/migrations/0001_init.sql` and `0003_storage_sync.sql`), see "Database" below. The same shapes are defined once in code as JSDoc typedefs in `site/src/state.js` (`GalleryState`, `Room`, `Door`, `Layout`, `Work`, `Artwork`, `Pedestal`). Keep this file and those typedefs in sync.

The short field names (`w`, `a`, `p`, `L`, `k`, `n`...) are what existing users already have saved. Code uses descriptive variable names, but the saved field names stay as they are; renaming one needs a migration in `migrateSavedState`.

## State `S`

| Field | Type | Meaning |
|---|---|---|
| `w` | `Work[]` | Library of uploaded works |
| `a` | `Artwork[]` | Works hung on walls |
| `p` | `Pedestal[]` | Pedestals, with or without a model |
| `L` | `Layout` | Rooms and doors |
| `q` | `0 \| 1 \| 2` | Graphics quality, per device. Cloud mode keeps it in `localStorage` key `gallery-quality`, never in the database |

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
| `y` | string | Year or age, free text. Shown on the plaque |
| `dt` | string, optional | Day the work was made, `YYYY-MM-DD` (menus stage 3). Missing or `''` = not set. Picking a date fills an empty `y` with its year |
| `ds` | string, optional | Description, at most 1000 characters, shown when the work is opened (menus stage 3). Missing or `''` = none |
| `t` | `'i' \| 'g'` | Image or GLB model. The cloud table calls this `kind` (`image` or `model`) |
| `r` | number | Width divided by height, images only |
| `d` | string or ArrayBuffer | Local-only mode only: data URL (image, JPEG up to 1400 px) or the GLB bytes |
| `path` | string | Cloud mode only: object path of the file in bucket `gallery` |
| `thumb` | string | Cloud mode only, images: object path of the 400 px thumbnail |
| `bytes`, `thumbBytes` | number | Cloud mode only: stored sizes, for the download budget |

A cloud work never has `d`; a local work never has `path`. Code that shows a work asks `media.js` instead of reading either field.

## Artwork (hung on a wall)

`{ id, w, p: [x, y, z], n: [nx, ny, nz], h, rid, pl }`
- `p`: world position of the frame center, already offset 0.03 m from the wall.
- `n`: unit normal of the wall it hangs on (pointing into the room).
- `h`: image height in meters (0.6, 1.0 or 1.6 from the menu).
- `rid`: id of the room it moves with. `pl: 1` means it hangs on that room's pillar.
- Moving or resizing a hung work (Phase 6) changes only `p`, `n`, `rid`, `pl` or `h`; `id` and `w` stay. No new field: older saves and the cloud row load unchanged. Works hung before Phase 6 may stick out past a wall end; they stay where they are until moved (the rule that keeps a new frame on its wall is in `hang.js`, docs/ARCHITECTURE.md section 4).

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

`session` in `state.js` (typedef `Session`): view mode, edit toggle, read-only (viewer mode), first or third person, player position and look angles, chosen hang size, the nail (`cursor`), a lifted pedestal, the selected room, and dirty flags. `history` holds the undo and redo stacks. Neither is stored anywhere.

## Sign-in session (browser)

With a backend configured, supabase-js keeps the signed-in session in `localStorage` under `sb-<project-ref>-auth-token` (access token, refresh token, user). The app does not read or write it directly; signing out removes it. During Google sign-in the library also keeps a one-time PKCE verifier there until the return. Nothing about the gallery itself is stored there.

An invite token from a `#invite=` link is kept in `sessionStorage` under `gallery-invite` (this tab only) from the moment the page opens until it is redeemed, refused, or found not needed (the user is already an admin or a viewer). It is never put in `localStorage`, a cookie or a URL.

## Database (Supabase)

Tables, functions and policies are in `supabase/migrations/0001_init.sql`, with a `comment on` for each one. `0002_api_grants.sql` gives signed-in users (`authenticated`) table rights on `gallery`, `works`, `viewers` and `invites`, so their requests reach the RLS policies; `admins` gets none. Roles come from `public.admins` (by `auth.users` id) and `public.viewers` (by lower-case verified email); `my_role()` returns `admin`, `viewer` or `none`. `0003_storage_sync.sql` adds what Phase 3 needs (below). `0004_invites.sql` adds what Phase 4 needs (below). `0005_keepalive.sql` adds `keepalive()`, which answers `true` and reads no table; it is the only function signed-out callers may execute, used by the keep-alive workflow (docs/DECISIONS.md ADR-025). It changes no stored shape. `0006_work_details.sql` adds `works.made_on` and `works.description` (below); the app reads and writes without them if the migration has not run (ADR-033).

**`gallery`** (one row, `id = 1`)
| Column | Holds |
|---|---|
| `layout`, `artworks`, `pedestals` | `S.L`, `S.a`, `S.p` as JSON, the shapes above |
| `v` | Shape version, `1` (see Versioning) |
| `updated_at` | Set by the trigger `gallery_touch_updated_at` on every insert and update, never by the client. A save updates only `where updated_at =` the value the device built on; no row updated means another device saved first (a conflict). |

**`works`** (one row per work): `id` (= `Work.id`), `name` (`n`), `year` (`y`), `kind` (`image` / `model` for `t` = `i` / `g`), `path`, `thumb_path` (`thumb`), `ratio` (`r`), `bytes`, `thumb_bytes` (`thumbBytes`), `made_on` (`dt`, a `date`, null when not set) and `description` (`ds`, at most 1000 characters), both from `0006_work_details.sql`, `created_at` (the list is read oldest first). Mapping in `workFromRow` / `workToRow` (`cloud-rules.js`).

**Bucket `gallery`** (private): `works/<work id>/<content hash>.<ext>`. The hash is the first 128 bits of SHA-256 of the stored bytes, hex. Images: `.webp` (or `.jpg` where the browser cannot encode WebP), at most 1600 px and about 300 KB, plus a second file, the 400 px thumbnail. Models: `.glb`, stored as uploaded, type `model/gltf-binary`. A path never changes content, which is what lets every cache key on it. Uploaded with a one-year `Cache-Control`.

**`invites`** (admin only): `id`, `token_hash` (hex SHA-256 of the token; the token itself is never stored), `label` (optional, at most 60 characters from the app), `expires_at` (default `now() + 24 hours` by the database clock since `0004`; the app does not send it), `max_uses` (1 to 100, default 5), `uses` (people admitted, never above `max_uses`), `revoked`, `created_at`. The app reads every column but `token_hash` (`InviteRow` in `invite-rules.js`).

**`viewers`** (admin only): `email` (lower-case, primary key), `added_via` (the invite that last admitted them; no foreign key), `created_at`, `revoked` (set by "הסרה"; only a new valid invite sets it back). Rows are never deleted by the app, so the list shows removed people too (`ViewerRow`).

**`redeem_invite_status(p_token)`** answers `ok`, `expired`, `full`, `revoked`, `invalid` or `no_email`, in that order of checks: no email, unknown or short token, revoked, expired, already approved (`ok`, nothing spent), full, then admit (insert or un-revoke the viewer, `uses + 1`, `ok`). `redeem_invite(p_token)` is `= 'ok'` of the same function.

Invariants: every `artworks[].w` and `pedestals[].m` should name a `works` row (missing ones are skipped when drawing). When a work is deleted, the gallery row is saved first (without it), then the row, then its files.

## On this device (cloud mode)

| Where | Key | Holds | Removed |
|---|---|---|---|
| IndexedDB `gal-cloud`, store `k`, key `s` | | Offline copy: `{email, role, baseUpdatedAt, dirty, data: {L, a, p}, works}` (typedef `OfflineCopy` in `cloud-rules.js`). `dirty` means edits not yet in the cloud; `baseUpdatedAt` is the cloud version they build on. Used only for the same `email`. A viewer's copy has `role: 'viewer'` and is never dirty. | On sign-out, or when a viewer is found removed |
| Cache Storage `gallery-files-v1` | `https://gallery-files.invalid/<object path>` | Every file downloaded or uploaded on this device. The host can never resolve; it is only a key. | On sign-out, or when a viewer is found removed |
| `sessionStorage` | `gallery-invite` | An invite token on its way through sign-in | When used, refused or not needed; when the tab closes |
| `localStorage` | `gallery-quality` | `0`, `1` or `2` | Never (not private) |

IndexedDB `gal` (local-only mode) is read in cloud mode only by the migration button, and never written or deleted there.

## Versioning

`migrateSavedState(saved)` in `state.js` upgrades older saves on every load: it fills missing room styles, gives artworks and pedestals without `rid` the nearest room, removes the legacy pedestal flag `up`, defaults a missing work year to `''`, and strips file extensions from old image names. It is unit tested in `tests/unit/state.test.js`. Cloud rows go through the same function (via `savedShapeFromRow`), so a row and a local save are upgraded alike.

The cloud row carries `v` (`GALLERY_SHAPE_VERSION` in `cloud-rules.js`, currently `1`); every save writes the current value. When the shape changes: raise the constant, and branch on the old `v` inside the load path before `migrateSavedState`. Local saves in `gal` have no `v` and are treated as version 1.
