# Changelog

All notable changes to this project are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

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
