# Likesgram

A Chrome extension that shows the Instagram posts and reels you've liked as a grid. Click one to open it full screen, scroll through the rest from there, and go back to the grid exactly where you left off. Filter by the date you liked them, and your list is kept between visits, so opening it again only asks Instagram what changed.

It uses the Instagram login already in your browser. There's nothing to export or upload, and nothing leaves your browser.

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
3. **All / Reels / Posts** filters the grid. ↻ reloads everything from Instagram.
4. The date button (**Any time**) shows only what you liked in certain dates: pick a quick range (last 7 days, last 30 days, last 3 months, this year, last year) or pick your own on the calendar: click a start day, then an end day (arrow keys and PageUp / PageDown work too), then **Show likes**. One picked day shows just that day. This is the date you *liked* a post, not the date it was posted, the same filter as *Sort & filter* on Instagram's Likes screen.
5. Click a post to open it. Each post shows as the real Instagram post page, so videos, carousels, captions and comments work as on instagram.com. Scroll or swipe to move through your likes. Back (the ← button, `Esc`, or the browser's Back) returns to the grid, scrolled to the post you were on.

### Your list is kept

Likesgram keeps the list it has loaded, per Instagram account, in the extension's own storage. When you open it again, the saved grid shows right away and Likesgram checks the top of your likes for changes ("· checking" next to the count): new likes go on top, and posts you unliked near the top drop out. If nothing changed, that's a single request. Scrolling past the end of the saved list carries on from where the last visit stopped.

Instagram's thumbnail links stop working after a few days. Saved posts whose links have expired show the loading signal and get fresh links as you scroll to them. Reloading the tab within 2 minutes of the last check doesn't check again. ↻ throws the saved list away and loads everything from the top. A date-filtered list isn't saved; it's kept only while the tab is open (for up to 3 hours).

### Viewer keys

| Key | Action |
| --- | --- |
| Scroll / swipe, `↓` `j` `Space` `PageDown` | Next post |
| `↑` `k` `PageUp` | Previous post |
| `Home` / `End` | First / last loaded |
| `m` | Mute / unmute |
| `o` | Open the post on Instagram |
| `Esc` | Back to the grid |

After you click into a post, arrow keys and scrolling still move between posts. The volume control at the top right sets the volume for every post. It starts at 7% and is remembered. While a post is the current one, Likesgram keeps its volume on that post's video even if another extension (or Instagram's own sound button in the post) changes it, so use Likesgram's mute button or `m` instead.

## How it works

- **The like list.** It's loaded the way instagram.com's own Likes screen (*Your activity → Interactions → Likes*) loads it. The Likesgram tab holds a hidden frame on `instagram.com/robots.txt`. `extension/bridge.js` runs only in that frame (it checks that its parent is this extension's page). Each helper-frame load uses a unique address (a cached copy would still carry Instagram's "don't frame me" header) and is retried up to 3 times. It reads the Likes screen's request tokens from that page's HTML, then sends the screen's own two requests: `liked_media_screen` for the first page and `liked_next` for each page after, to `/async/wbloks/fetch/`. Your login cookies go along as on instagram.com. With a date range, the first page instead comes from `liked_refresh`, the request the Likes screen's *Sort & filter* sends when you apply dates (start and end as Unix seconds, local midnight to the end day's last second); the pages after it come from `liked_next` as usual and stay inside the range. Pages are requested only when needed, at least 1.5 s apart.
- **Keeping the list** (`extension/src/cache.js`). The Likes screen lists posts in the order you liked them and can only be read from the top. So Likesgram "walks" it from the top and merges each page into the saved list: a post not in the saved list is new (or liked again) and goes in at that spot, saved posts missing between ones the page does have were unliked, and every post the walk passes gets its fresh thumbnail link. On open, the walk runs until it reaches posts that were already saved. After that it only goes on when you scroll near thumbnails whose links have expired (the time is in each link's `oe=` parameter) or reach the end of the list. Past the end of the saved list, the next-page request saved on the last visit continues from there; if Instagram no longer accepts it, Likesgram walks down instead. The list is stored in `chrome.storage.local` (`storage` and `unlimitedStorage` permissions), keyed by your Instagram user id (the `ds_user_id` cookie), so each account has its own.
- **Reading the answers.** They're "Bloks" UI descriptions, not plain data. `extension/src/feed.js` reads them: each liked post is a key/value map with its post code, type, a small square thumbnail and an "@author, shared <date>" label, and each answer carries the exact request for the next page.
- **The viewer** shows each post as the real Instagram post page in a frame. If a post page fails, the card says why and shows what the frame displayed (address, title, start of the text), with a button to show Instagram's public embed instead. `extension/frame.js` runs inside those pages only. It plays the current post's video and pauses the others, tells the viewer when a post can't be shown or you're logged out, and passes arrow keys and scrolling back to the viewer. The next two posts in the direction you're scrolling are preloaded so they're ready when you get there, plus one the other way. They load one at a time: each starts as soon as the one before it shows its post, so the post you're on loads first. Posts further away are unloaded (at most five post pages are open at once). In a viewer at least 760×420 (most windows), each post page loads at the viewer's own size and `frame.js` lays the post out to fill it, with nothing scaled: the comment panel gets 36% of the width (340–500 px) and the full height, and the photo or video takes the rest, as big as fits at its own shape, so Instagram's text stays its normal size. Smaller viewers use the older layout: post pages load at a fixed desktop size (820×660), where Instagram shows the media at its own shape with the caption, comments and "Liked by" beside it, and are scaled to fit the viewer. Instagram switches to its phone layout below about 740 px wide and doesn't fit posts to the window height, so the page itself can't adapt. In that mode `frame.js` finds the post card (media plus side panel: the box around the post's largest image or video that also holds its date; thumbnails linking to other posts never count) and hides everything around it, leaving the card where Instagram laid it out: every sibling on the way up from the card (the top bar, "More posts from …") and Instagram's pinned page chrome (the icon bar, the floating Messages button). They're hidden with `visibility`, so nothing moves and the hidden parts can't be clicked or scrolled, and the page itself is held still. `frame.js` reports the card's box whenever it changes (a photo loading, a carousel slide, Instagram re-rendering), and the viewer scales and centres exactly that box, up to 2.5× on big windows. Dialogs Instagram opens later (who liked, share) still show. Viewers narrower than 560 px get the phone layout unscaled.
- **Framing, images and your login.** Instagram refuses to be framed and its image servers can refuse other sites. Chrome also treats instagram.com inside the Likesgram tab's frames as third-party and leaves your login cookies off, so post pages would show logged out. Likesgram allows instagram.com cookies only when instagram.com is shown inside Likesgram's own pages (the `contentSettings` permission; Chrome removes the setting if you uninstall). Three session rules apply **only to requests from the Likesgram tab**: one lifts the framing and image blocks; one makes post-page frame loads send the request headers of a normal page open, because Instagram answers "Page not found" to post pages requested for a frame; the other adds your instagram.com cookies to Instagram requests as a backup (`cookies` permission, refreshed when Instagram changes them). All three are removed when the tab closes. Your normal Instagram tabs are untouched, and the cookies only go to instagram.com.
- The viewer is an overlay on the grid, so the grid never re-renders and keeps its scroll position. Opening it adds a browser history entry, which is why Back closes it.

Tuning constants (request spacing, preload distances) are at the top of `extension/src/app.js`.

## Limits and risks

- This copies the requests of an internal instagram.com screen. Instagram can change them at any time. If the grid says Instagram's answer had no posts or couldn't be read, open the console (F12) on the Likesgram tab: the raw answer is logged there, and `extension/src/feed.js` (or the token patterns in `extension/bridge.js`) need updating.
- Automated access is against Instagram's terms. Likesgram keeps requests to about what scrolling the Likes screen yourself would make, but scrolling through thousands of likes in one go is still many requests on your account. If Instagram asks it to slow down, it stops; wait a few minutes before retrying.
- Unliking a post deep in your list is noticed only when the walk passes it (when its thumbnail link expires and you scroll to it), or after ↻.
- The grid only knows what the Likes screen shows: thumbnail, type, author and post date. Like and comment counts appear once you open a post.
- It only reads: no liking, unliking or commenting from the grid.

## Design

The layout follows Instagram (profile-style tabs over a 3-column grid, a dark post viewer). Colours and type follow the portfolio design system in `../design-system/DESIGN_SYSTEM.md`: porcelain light and dark neutrals with the paper grain, Inter for text and Martian Mono for numbers, and the warm ASCII loading signal. Controls are flat, as on Instagram, instead of the design system's engraved press, and the viewer's buttons and volume control look like Instagram's video controls (round translucent buttons, a thin white slider). Likesgram's accent is the magenta mid-stop of its logo gradient (`#B8336A` light, `#9C2C5B` / `#D9628F` dark).

- **Logo:** a heart with an Instagram-style gradient (`extension/icons/logo.svg`). The toolbar PNGs are drawn from the same gradient by `node scripts/make-icons.js`.
- **Wordmark:** `likesgram` in lowercase Grand Hotel, a free script font close in feel to Instagram's lettering (Instagram's own wordmark font isn't available).
- **Fonts** are bundled in `extension/fonts/` (Latin and Latin Extended), each with its SIL Open Font License file.

## Development

`extension/` is the extension as Chrome loads it. `scripts/build.js` packages it into `dist/`.

```bash
npm test
npm run build
```

Tests run `feed.js` on made-up answers shaped like the Likes screen's, the list merging in `cache.js`, and the date ranges in `dates.js`. No dependencies.
