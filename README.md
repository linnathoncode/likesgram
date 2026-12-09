# likesgram

A Chrome extension for browsing the Instagram posts and reels you've liked. They show as a grid; click one to open it full screen and scroll through the rest. It uses the Instagram login already in your browser, and nothing leaves your browser.

## Install

Download or clone this repo, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the repo folder. After pulling changes, hit reload on the extension card.

## Use it

1. Log in at instagram.com.
2. Click the likesgram icon in the toolbar. Your likes open in a new tab, newest first.
3. **All / Reels / Posts** filters the grid. The date button shows likes from a date range. ↻ checks Instagram for new likes.
4. Click a post to open it. Scroll to move between posts; `Esc` or Back returns to the grid where you left off. The grid button at the top right shows small thumbnails beside the post; click one to jump there, or **Load more** at the bottom to fetch more likes.

Your list is saved between visits. When you open likesgram again, it shows the saved grid right away and checks Instagram for what changed ("Checking for new likes…" in the header, then "N new likes" if there are any; click it to go to the top).

| Key | Action |
| --- | --- |
| `↓` `j` `Space` / `↑` `k` | Next / previous post |
| `p` | Play / pause the video |
| `g` | Show / hide thumbnails beside the post |
| `m` | Mute / unmute |
| `o` | Open on Instagram |
| `Esc` | Back to the grid |

## How it works

- **Likes** come from Instagram's own Likes screen (*Your activity → Likes*), requested by a hidden instagram.com frame (`bridge.js`) and read by `src/feed.js`.
- **Posts** open as the real Instagram page in a frame. `frame.js` hides everything but the post and lays it out to fill the viewer.
- **Saved list:** `src/cache.js` keeps your likes per account and merges in changes.
- To show Instagram inside its tab with your login, likesgram changes a few request headers for that tab only. Your normal Instagram tabs aren't affected.

## Limits

- It copies an internal Instagram screen, so it can break whenever Instagram changes. The console (F12) logs what went wrong.
- Automated access is against Instagram's terms. likesgram keeps requests close to what scrolling the Likes screen yourself would make.
- Posts are the real Instagram page, so liking, commenting and sharing in the viewer happen on your account, as on instagram.com.
