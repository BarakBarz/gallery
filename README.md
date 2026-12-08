# Virtual Gallery

A private 3D gallery for a child's artworks. Walk through rooms and corridors, see framed drawings on the walls and sculptures on pedestals. The owner edits the building from a top-down plan view; family and friends view by invitation.

Current state: a working local app (`site/index.html`). Next: cloud storage, sign-in and invitations (see `SPEC.md`).

## Where to read
| If you want to... | Read |
|---|---|
| Set everything up step by step (Hebrew) | `SETUP-he.md` |
| Know what to build and in which order | `SPEC.md` |
| Work on the code (Claude Code or a developer) | `CLAUDE.md`, `CONTRIBUTING.md` |
| Understand how it works | `docs/ARCHITECTURE.md`, `docs/DATA-MODEL.md` |
| Understand why it is built this way | `docs/DECISIONS.md` |
| Check privacy and security | `docs/SECURITY.md` |
| See what changed | `CHANGELOG.md` |

## Stack
Plain JavaScript, Three.js r128, GitHub Pages for the site, Supabase (free tier) for data, files and sign-in. No build step.

## Quick start
```
python3 -m http.server -d site 8080
```
Open `http://localhost:8080`. With an empty `site/config.js` the app runs locally and keeps data in the browser.
