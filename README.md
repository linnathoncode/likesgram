# Likesgram

A Chrome extension that shows the Instagram posts and reels you've liked as a grid. Click one to open it full screen, scroll through the rest from there, and go back to the grid exactly where you left off.

It uses the Instagram login already in your browser. There's nothing to export or upload.

## Install

1. Build it (needs Node 18+, nothing to install):

   ```bash
   npm run build
   ```

   This writes `dist/likesgram-<version>.zip` (for the Chrome Web Store or sharing) and an unpacked copy in `dist/likesgram/`.
2. Go to `chrome://extensions` (works in Chrome, Edge, Brave, Arc), turn on **Developer mode**, click **Load unpacked** and pick the `dist/likesgram` folder (the one with `manifest.json` in it, not `dist` itself). While developing you can pick `extension/` instead and hit reload on the extension card after edits.

## Use it

1. Log in at instagram.com in the same browser.
2. Click the Likesgram icon in the toolbar. Your likes open in a new tab, most recently liked first, and more load as you scroll.
3. **All / Reels / Posts** filters the grid. ↻ reloads from Instagram.
4. The date button (**Any time**) shows only what you liked in certain dates: pick a quick range (last 7 days, last 30 days, last 3 months, this year, last year) or pick your own on the calendar: click a start day, then an end day (arrow keys and PageUp / PageDown work too), then **Show likes**. One picked day shows just that day. This is the date you *liked* a post, not the date it was posted, the same filter as *Sort & filter* on Instagram's Likes screen.
5. Click a post to open it. Each post shows as the real Instagram post page, so videos, carousels, captions and comments work as on instagram.com. Scroll or swipe to move through your likes. Back (the ← button, `Esc`, or the browser's Back) returns to the grid, scrolled to the post you were on.

Reloading the tab keeps the grid, the filters and your scroll position for up to 3 hours. After that it fetches again, because Instagram's image links expire.

### Viewer keys

| Key | Action |
| --- | --- |
| Scroll / swipe, `↓` `j` `Space` `PageDown` | Next post |
| `↑` `k` `PageUp` | Previous post |
| `Home` / `End` | First / last loaded |
| `m` | Mute / unmute |
| `o` | Open the post on Instagram |
| `Esc` | Back to the grid |

After you click into a post, arrow keys and scrolling still move between posts. The volume slider at the top right sets the volume for every post. It starts at 7% and is remembered. While a post is the current one, Likesgram keeps its volume on that post's video even if another extension (or Instagram's own sound button in the post) changes it, so use Likesgram's mute button or `m` instead.

## How it works

- **The like list.** It's loaded the way instagram.com's own Likes screen (*Your activity → Interactions → Likes*) loads it. The Likesgram tab holds a hidden frame on `instagram.com/robots.txt`. `extension/bridge.js` runs only in that frame (it checks that its parent is this extension's page). Each helper-frame load uses a unique address (a cached copy would still carry Instagram's "don't frame me" header) and is retried up to 3 times. It reads the Likes screen's request tokens from that page's HTML, then sends the screen's own two requests: `liked_media_screen` for the first page and `liked_next` for each page after, to `/async/wbloks/fetch/`. Your login cookies go along as on instagram.com. With a date range, the first page instead comes from `liked_refresh`, the request the Likes screen's *Sort & filter* sends when you apply dates (start and end as Unix seconds, local midnight to the end day's last second); the pages after it come from `liked_next` as usual and stay inside the range. Pages are requested only as you near the end of what's loaded, at least 1.5 s apart.
- **Reading the answers.** They're "Bloks" UI descriptions, not plain data. `extension/src/feed.js` reads them: each liked post is a key/value map with its post code, type, a small square thumbnail and an "@author, shared <date>" label, and each answer carries the exact request for the next page.
- **The viewer** shows each post as the real Instagram post page in a frame. If a post page fails, the card says why and shows what the frame displayed (address, title, start of the text), with a button to show Instagram's public embed instead. `extension/frame.js` runs inside those pages only. It plays the current post's video and pauses the others, tells the viewer when a post can't be shown or you're logged out, and passes arrow keys and scrolling back to the viewer. The next two posts in the direction you're scrolling are preloaded so they're ready when you get there, plus one the other way. They load one at a time: each starts as soon as the one before it shows its post, so the post you're on loads first. Posts further away are unloaded (at most five post pages are open at once). Post pages load at a fixed desktop size (820×660), where Instagram shows the media at its own shape with the caption, comments and "Liked by" beside it, and are scaled to fit the viewer. Instagram switches to its phone layout below about 740 px wide and doesn't fit posts to the window height, so the page itself can't adapt. In that mode `frame.js` pins the post card (media plus side panel) at the size it had in the page, blacks out everything around it and hides Instagram's pinned page chrome (the icon bar, the floating Messages button), then reports the card's size so the viewer scales exactly that card. Dialogs Instagram opens later (who liked, share) still show on top. Viewers narrower than 560 px get the phone layout unscaled.
- **Framing, images and your login.** Instagram refuses to be framed and its image servers can refuse other sites. Chrome also treats instagram.com inside the Likesgram tab's frames as third-party and leaves your login cookies off, so post pages would show logged out. Likesgram allows instagram.com cookies only when instagram.com is shown inside Likesgram's own pages (the `contentSettings` permission; Chrome removes the setting if you uninstall). Three session rules apply **only to requests from the Likesgram tab**: one lifts the framing and image blocks; one makes post-page frame loads send the request headers of a normal page open, because Instagram answers "Page not found" to post pages requested for a frame; the other adds your instagram.com cookies to Instagram requests as a backup (`cookies` permission, refreshed when Instagram changes them). All three are removed when the tab closes. Your normal Instagram tabs are untouched, and the cookies only go to instagram.com.
- The viewer is an overlay on the grid, so the grid never re-renders and keeps its scroll position. Opening it adds a browser history entry, which is why Back closes it.

Tuning constants (request spacing, preload distances) are at the top of `extension/src/app.js`.

## Limits and risks

- This copies the requests of an internal instagram.com screen. Instagram can change them at any time. If the grid says Instagram's answer had no posts or couldn't be read, open the console (F12) on the Likesgram tab: the raw answer is logged there, and `extension/src/feed.js` (or the token patterns in `extension/bridge.js`) need updating.
- Automated access is against Instagram's terms. Likesgram keeps requests to about what scrolling the Likes screen yourself would make, but scrolling through thousands of likes in one go is still many requests on your account. If Instagram asks it to slow down, it stops; wait a few minutes before retrying.
- The grid only knows what the Likes screen shows: thumbnail, type, author and post date. Like and comment counts appear once you open a post.
- It only reads: no liking, unliking or commenting from the grid.

## Design

The layout follows Instagram (profile-style tabs over a 3-column grid, a dark post viewer). Colours, type and controls follow the portfolio design system in `../design-system/DESIGN_SYSTEM.md`: porcelain light and dark neutrals with the paper grain, Inter for text and Martian Mono for numbers, engraved press on controls, and the warm ASCII loading signal. Likesgram's accent is the magenta mid-stop of its logo gradient (`#B8336A` light, `#9C2C5B` / `#D9628F` dark).

- **Logo:** a heart with an Instagram-style gradient (`extension/icons/logo.svg`). The toolbar PNGs are drawn from the same gradient by `node scripts/make-icons.js`.
- **Wordmark:** `likesgram` in lowercase Grand Hotel, a free script font close in feel to Instagram's lettering (Instagram's own wordmark font isn't available).
- **Fonts** are bundled in `extension/fonts/` (Latin and Latin Extended), each with its SIL Open Font License file.

## Development

`extension/` is the extension as Chrome loads it. `scripts/build.js` packages it into `dist/`.

```bash
npm test
npm run build
```

Tests run `feed.js` on made-up answers shaped like the Likes screen's. No dependencies.
