---
title: QuickNote
date: 2026-12-27
link: https://github.com/kenmiltonpanedatamog/QuickNote
pinned: true
summary: Cross-platform Markdown quick note composer with a global hotkey, daily notes, slash commands, and optional typewriter sounds.
---

![](assets/uploads/20261227-145440-screenshot_20261227_145420.png)
![](assets/uploads/20261227-145634-screenshot_20261227_145613.png)
## The idea
I built this app because I wanted a fast way to take notes when ideas arrive. Since I work with [Obsidian](https://obsidian.md/) heavily, I wanted it to be integrated so well that it feels like a first-party feature. The theme and design even replicates Obsidian's.

## How it works
It works by pressing Ctrl + Space. A pop-up appears; you type your notes, press Enter, and it saves as a Markdown file in your chosen directory. Those are the basics.

But as I developed it, I added new features that made it feel much better to use, at least for me. In the latest release, [QuickNote v1.15.0](https://github.com/kenmiltonpanedatamog/QuickNote/releases/tag/v1.15.0), the feature set was expanded to include:
- ==Typewriter Feel==: A typewriter sound as you type, add a newline, and save. I wanted to add this since I have a thing for old things.
- ==Save Modes==: Two modes that determine which Markdown file it saves to. The default is Daily, which appends the time the note is taken to a single daily file, while pressing Ctrl + D switches to New File mode, which saves it to a single timestamped note.
- ==Slash (/) Commands==: Replicates the slash commands feature in Obsidian.

## Coming soon...
I have a lot of ideas for this project, and the basics are already done. I plan to port this to Android, add..., so stay tuned!

Since I'm using Linux and never bothered to test on Windows (I did run a quick test during early development just to make sure it ran), it might not work as smoothly on Windows or even on other Linux distros with different window managers. It works perfectly on CachyOS with KWin (Wayland). I still need to test it on other systems.
