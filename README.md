# likesgram

A Chrome extension for browsing the Instagram posts and reels you've liked. They show as a grid; click one to open it full screen and scroll through the rest. It uses the Instagram login already in your browser, and nothing leaves your browser.

There's also an Android app in [`mobile/`](mobile/README.md), for sideloading onto your own phone. It reuses the extension's code and adds a Reels-style viewer. See [Android app](#android-app) below.

## Install

Download or clone this repo, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the repo folder. After pulling changes, hit reload on the extension card.

## Use it

1. Log in at instagram.com.
2. Click the likesgram icon in the toolbar. Your likes open in a new tab, newest first.
3. **All / Reels / Posts** filters the grid. The date button shows likes from a date range. ↻ checks Instagram for new likes.
4. Click a post to open it. Scroll to move between posts; `Esc` or Back returns to the grid where you left off. The grid button at the top right shows small thumbnails beside the post; click one to jump there, or **Load more** at the bottom to fetch more likes. The speech bubble next to it hides Instagram's comment panel and gives its room to the photo or video; your choice is remembered. On a reel, the branch button opens Instagram's own Reels feed starting from it, so you can keep scrolling; Back returns to the same post in your likes. On photo posts with a song, the song plays if Instagram gives a link to it (not every song has one).

Your list is saved between visits. When you open likesgram again, it shows the saved grid right away and checks Instagram for what changed ("Checking for new likes…" in the header, then "N new likes" if there are any; click it to go to the top). Instagram hands out likes about 12 at a time, so one check can read several pages; the spinner stays up until it's done and the new likes show together. After a long time away, a check reads at most 5 pages (about 60 likes) and says "60+ new likes". The rest load with **Load more**, in order, before your older saved likes show again. Nothing loads by itself as you scroll: the grid shows 120 posts at first, and **Load more** (at the bottom of the grid, or on the last post in the viewer) adds the next 60 from your saved list per tap. Past the saved list, each tap reads one page from Instagram (about 12 likes). Expired thumbnails in the next 60 are refreshed as you near the end of the grid, before you tap. A tap goes ahead of refreshing expired thumbnails. If Instagram no longer accepts the saved place in your older likes, the tap reads down from the top to find it again, showing how far it has got; **Stop** pauses that, and the next tap carries on from there.

| Key | Action |
| --- | --- |
| `↓` `j` `Space` / `↑` `k` | Next / previous post |
| `p` | Play / pause the video or song |
| `c` | Show / hide the comments |
| `b` | Branch off into Reels from this reel, or come back |
| `g` | Show / hide thumbnails beside the post |
| `m` | Mute / unmute |
| `o` | Open on Instagram |
| `Esc` | Back to the grid |

## How it works

- **Likes** come from Instagram's own Likes screen (*Your activity → Likes*), requested by a hidden instagram.com frame (`bridge.js`) and read by `src/feed.js`.
- **Posts** open as the real Instagram page in a frame. `frame.js` hides everything but the post and lays it out to fill the viewer.
- **Saved list:** `src/cache.js` keeps your likes per account and merges in changes.
- To show Instagram inside its tab with your login, likesgram changes a few request headers for that tab only. Your normal Instagram tabs aren't affected.

## Android app

`mobile/` packages the extension as an Android app with Capacitor. It is a personal sideload only, never a store release. The grid, the like list and its saved copy are the extension's own files (`index.html`, `src/`); only the Chrome-specific parts are replaced.

- **Login:** Instagram's own login page in the app. The app never sees your password.
- **Likes:** the same requests as `bridge.js`, made natively with the app's Instagram cookies.
- **Viewer:** a Reels-style slide per post instead of Instagram's full page, so posts load in well under a second. The video is full screen, with like, comment, share and save down the right. Bubbles show friends who liked the post, comments open in a sheet, and swiping moves 1:1.

Build and install steps are in [mobile/README.md](mobile/README.md).

## Limits

- It copies an internal Instagram screen, so it can break whenever Instagram changes. The console (F12) logs what went wrong.
- Automated access is against Instagram's terms. likesgram keeps requests close to what scrolling the Likes screen yourself would make.
- Posts are the real Instagram page, so liking, commenting and sharing in the viewer happen on your account, as on instagram.com.
