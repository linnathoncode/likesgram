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
- Embedded reels may need a tap to play or unmute.
- Loading many embeds quickly can get slowed down by Instagram for a while; the load window keeps this rare. Slides hit by it show the fallback card; *Try again* reloads them.
- The export's field names were taken from known export layouts, not yet checked against a current real export. If your export opens with "No liked posts found", the layout has changed: share the structure of `liked_posts.json` (with the links removed) and update `src/parser.js`.

## Development

```bash
npm test
```

Tests run the parser on sample files in `test/fixtures/` (made-up data in both known layouts) and the zip reader on archives built with `zip`. No dependencies.

Your own export is personal data. `.gitignore` keeps `*.zip` and `liked_posts*.json` out of the repo.
