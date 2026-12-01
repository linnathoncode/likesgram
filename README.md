# Likesgram

Scroll through the Instagram posts and reels you've liked, one per screen, like Reels.
Instagram's own Likes screen is a grid; this reads your data export and shows each liked post through Instagram's public embed, stacked vertically with snap scrolling.

No login, no API, no scraping. The export is read in your browser and never uploaded.

## Use it

1. **Get your export.** Instagram → Accounts Center → *Your information and permissions* → *Download your information* → pick your account → *Some of your information* → tick only **Likes** → format **JSON**, date range **All time**.
2. **Open the page.** Serve the folder (needs Python 3, nothing to install):

   ```bash
   npm start
   ```

   then go to http://localhost:8080. Double-clicking `index.html` also works, but some browsers treat `file://` pages strictly, so the local server is the safer choice for embeds and saved position.
3. **Drop the export** (the `.zip` as downloaded, or `liked_posts.json` from inside it) on the page, or use *Choose file*.

The list and your position are saved in the browser's local storage, so reopening the page brings you back to the post you were on. Opening a new export replaces the list.

## Chrome extension: real Instagram pages with your login

Instagram's public embed often makes you tap to play reels, and some reels won't play in it at all. The extension shows each liked post as the normal Instagram page instead, signed in with the Instagram login already in your browser, so videos play in Instagram's own player.

1. Make sure you're logged in at instagram.com in Chrome (or Edge, Brave, Arc).
2. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick this folder (the one with `manifest.json`).
3. Click the Likesgram icon in the toolbar. The viewer opens in its own tab; drop your export there. It keeps its own saved list and position, separate from the site version.

What it does:

- Instagram pages normally refuse to be shown inside other pages. The extension lifts that **only for frames inside the Likesgram tab**, for as long as that tab is open. Your normal Instagram tabs are untouched.
- `extension/frame.js` runs inside those framed posts only (it does nothing in ordinary Instagram tabs). It plays the current post's video, pauses the ones loaded around it, tells the viewer when a post can't be shown or you're logged out, and passes arrow keys and scrolling back to the feed after you click into a post.
- It loads the current post plus one ahead and one behind, since full Instagram pages are heavier than embeds.
- No Instagram API calls and no automation: to Instagram it's you opening posts one by one.

### Controls

| Key | Action |
| --- | --- |
| Scroll / swipe, `↓` `j` `Space` `PageDown` | Next post |
| `↑` `k` `PageUp` | Previous post |
| `Home` / `End` | First / last |
| `o` | Open the current post in Instagram |

Toolbar: newest first, oldest first, shuffled (⤮ reshuffles), jump to a date, and *Open…* for another export.
After clicking inside an embed (to play a reel, say), the embed has keyboard focus; click outside it to use the keys again.

## How it works

- `src/parser.js` finds liked posts in the export. It knows the older layout (`likes_media_likes` → `string_list_data[].href`, author in `title`) and the newer one (array of `label_values` with a `URL` entry and a nested `Username`), and falls back to picking up any object that holds an `instagram.com/p/…`, `/reel/…` or `/tv/…` link. Duplicates are merged, keeping the latest like. Instagram's garbled text encoding ("JosÃ©") is repaired.
- `src/zip.js` reads the export `.zip` directly with the browser's built-in `DecompressionStream`, so you don't need to unzip it. Inside the zip it reads `liked_posts*.json`, skipping liked comments.
- `src/app.js` builds one full-screen slide per post. Only the current embed plus 3 ahead and 1 behind are loaded, one at a time with a short gap, and embeds more than a few slides away are unloaded. Flinging through the feed doesn't load the posts you skip.
- **Private and deleted posts.** Instagram's embed page sends the parent page a `MEASURE` message once a post renders. If an embed loads but never sends it within 8 seconds, the slide turns into a card with *Open in Instagram* and *Try again*. This check only switches on after at least one embed in the session has sent the message, so if Instagram ever drops it, posts keep showing as embeds instead of all turning into cards.

Tuning constants (load window, delays) are at the top of `src/app.js`.

## Limits

- The export is a snapshot. New likes need a new export.
- Site version: embedded reels may need a tap to play or unmute. Extension: videos start muted until you've clicked or pressed a key in the tab (a browser rule), and Instagram's page layout inside the frame is whatever Instagram serves at that width.
- Loading many embeds quickly can get slowed down by Instagram for a while; the load window keeps this rare. Slides hit by it show the fallback card; *Try again* reloads them.
- The parser was checked against a real export from December 2026 (newer layout: every post had a link, username and time). If a future export opens with "No liked posts found", the layout has changed again: look at the structure of `liked_posts.json` and update `src/parser.js`.

Files: `index.html` and `src/` are shared by both versions. `manifest.json` and `extension/` are only used by the extension.

## Development

```bash
npm test
```

Tests run the parser on sample files in `test/fixtures/` (made-up data in both known layouts) and the zip reader on archives built with `zip`. No dependencies.

Your own export is personal data. `.gitignore` keeps `*.zip` and `liked_posts*.json` out of the repo.
