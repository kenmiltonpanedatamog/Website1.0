---
title: Notes as Plain Files
date: 2026-12-12
tags: [notes, obsidian, workflows]
summary: Treating personal essays and knowledge notes as durable Markdown files versioned in Git rather than locked inside a proprietary app.
---

Tools come and go, services pivot, and cloud databases silently deprecate their export buttons. Plain text files in a directory do not ask permission to keep working. That is why every essay on this site lives as a regular Markdown document alongside the philosophy in [[Building Simple Tools]].

## Why plain text compounds

When your writing lives in local `.md` files, every tool in your ecosystem immediately interoperates without glue code. You can draft in Obsidian, capture quick thoughts in a scratchpad, search with `rg`, and publish straight from Git—all on top of the exact same folder.

> [!quote] File over app
> If you want to create digital artifacts that last, they must be files you can control, in formats that are easy to retrieve and read.

| Layer | Storage Format | Primary Benefit |
| :--- | :--- | :--- |
| Essays | Markdown + YAML frontmatter | Human-readable, portable, Obsidian-compatible |
| Pinboard | `data/pins.json` | Easy to filter, sort, and edit locally |
| Revision history | Git commits (`git log`) | Exact per-essay last-edited timestamps for free |

## Version history as metadata

One quiet perk of storing essays in Git is that the repository itself tracks when each piece was genuinely revised. Instead of manually maintaining an `updated:` field every time you fix a typo or sharpen a paragraph in [[Abstraction]], the build script asks Git for the latest commit timestamp on that specific file.

Plain files keep the boundary between private thinking and public writing thin, calm, and entirely yours.
