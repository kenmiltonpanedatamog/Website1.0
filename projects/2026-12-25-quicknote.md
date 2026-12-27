---
title: QuickNote
date: 2026-12-25
link: https://github.com/kenmiltonpanedatamog/QuickNote
summary: Fast, Wayland-native GTK4 scratchpad for capturing thoughts straight to Markdown.
---

QuickNote is a single-file Python 3 and GTK4 desktop scratchpad built for instant capture on Linux Wayland (KDE Plasma 6). Press a global shortcut, jot down a thought, and save straight to timestamped Markdown files without breaking focus.

## Why build another note app

Most note tools take seconds to open or bury quick capture behind workspaces, sync spinners, and nested folders. QuickNote focuses on one job: appearing immediately as a layer-shell overlay via `gtk4-layer-shell` and saving clean `.md` files into a regular folder.

## Key details

- **Wayland overlay**: Preloads `libgtk4-layer-shell.so.0` before importing GTK so the scratchpad floats cleanly over active windows.
- **Plain Markdown output**: Saves individual timestamped files (`YYYY-MM-DD_HHMMSS_slug.md`) compatible with [[Notes as Plain Files]] and Obsidian vaults.
- **Zero clutter**: Single executable with a simple INI config file.
