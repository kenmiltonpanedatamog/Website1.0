<img src="assets/avatar.svg" alt="Website 1.0 logo" width="48" />

# Website 1.0

A minimal Obsidian Dark personal site for projects, readings, essays, and notes—synced from GitHub Markdown with a local publishing studio.

[Live Demo](https://kenmiltonpanedatamog.github.io/Website1.0/)

![Website 1.0 home page in Obsidian Dark theme](assets/preview.png)

## Features

- **Obsidian Dark reading layout** — Split-grid pages for Home, Projects, Readings, Essays, and Notes with `[[Wikilinks]]`, backlinks, callouts, code blocks, and footnotes.
- **Markdown from GitHub** — Loads entries from `projects/`, `readings/`, and `essays/` using generated index manifests with live GitHub API fallback.
- **Notes & lightbox** — Filterable notes, links, and images stored in `data/notes.json`.
- **Local studio** — `./edit` opens a `127.0.0.1` editor with live preview (excluded from deployed builds).

## Run Locally

Requires **Python 3** (standard library only). **Git** is optional for last-edited timestamps.

```bash
git clone https://github.com/kenmiltonpanedatamog/Website1.0.git
cd Website1.0
./edit
```

Opens the studio at `http://127.0.0.1:4173/editor/` and live preview at `http://127.0.0.1:4173/`. Pass `--no-open --port 8080` or set `PORT` to customize.

To serve the static site directly:

```bash
python3 scripts/build_essays_index.py
python3 -m http.server 8000
```

## Configuration

- Site profile, bio, avatar, socials, and section intros: `data/site.json`
- Notes and references: `data/notes.json`
- Entries: Markdown files with `title` and `date` frontmatter inside `projects/`, `readings/`, or `essays/`

Pushes to `main` rebuild indexes and deploy via `.github/workflows/deploy.yml`.

## Tech Stack

Plain HTML, CSS, vanilla JavaScript, Python 3 stdlib, GitHub Actions, and GitHub Pages.
