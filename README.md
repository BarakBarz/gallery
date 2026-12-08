# Virtual Gallery

A private 3D gallery for a child's artworks. Walk through rooms and corridors, see framed drawings on the walls and sculptures on pedestals. The owner edits the building from a top-down plan view; family and friends view by invitation.

Current state: a working app (`site/index.html` plus ES modules in `site/src/`) with sign-in in front of it when Supabase is configured (Phase 2). The owner's gallery is stored in Supabase, with automatic saving, compressed uploads and a button that moves a gallery saved in the browser to the cloud (Phase 3). The owner shares it with invite links, and invited family and friends walk through it in a read-only viewer mode (Phase 4). Next: hardening and the Hebrew user guide (see `SPEC.md`).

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
npm run serve        # same as: python3 -m http.server -d site 8080
```
Open `http://localhost:8080`. It must be served over http; opening `index.html` as a file does not work (ES modules). With an empty `site/config.js` the app runs locally and keeps data in the browser. With values in it, a sign-in screen comes first.
