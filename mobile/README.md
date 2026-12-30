# likesgram for Android

This is the Chrome extension packaged as an Android app with Capacitor. It is for sideloading onto your own phone only. It is not meant for app stores.

The app runs the extension's own files: `index.html`, `src/feed.js`, `src/cache.js`, `src/dates.js`, `src/app.js`, `src/style.css` and `frame.js`. `scripts/build-web.mjs` copies them from the repo root into `www/` at build time. Only the Chrome-specific pieces are replaced:

| Extension (Chrome) | Android |
| --- | --- |
| `src/api.js` + `bridge.js` in a hidden instagram.com frame | `web/api.js`, which makes the same requests natively (`InstagramPlugin.request`) with the WebView's cookies |
| Browser login, `chrome.cookies`, DNR cookie rule | `LoginActivity` shows Instagram's own login page and closes once Instagram sets `sessionid`. The app never reads the page or the password. |
| `chrome.storage.local` | IndexedDB (`web/chrome-shim.js`) |
| Post pages in frames: DNR rules that strip X-Frame-Options/CSP, `frame.js` as a content script | `MainActivity.Client` answers the post frames with the app's own Reels-style slide (below), with `frame.js` inlined. Instagram's real pages (comments, the embed, the full post) are fetched natively with the framing headers dropped and `frame.js` inlined. |

### The Reels-style viewer

The extension shows Instagram's real post page in each slide. On a phone that is slow, because every slide boots Instagram's whole web app. So when the viewer's frame asks for `https://www.instagram.com/p/CODE/`, `MainActivity` answers at once with `web/slide.html` and `web/slide.js`. `frame.js` is inlined, so `app.js` talks to the slide exactly as it would to a post page. The slide reads the post from Instagram's media-info endpoint (one request, cached for 20 minutes) and plays the video straight from Instagram's CDN. In one on-phone test, a slide was ready in about 0.6 s, against about 2 s for Instagram's page.

- **Media:** the video or photo fills the slide, and carousels swipe sideways. Tap to play or pause, double-tap to like.
- **Right-hand rail:** like, comment, share and save, with counts. Like, save and Follow call Instagram's web endpoints. If Instagram refuses, the slide offers Instagram's full post page (`?lgm=page`).
- **Bottom left:** the author with Follow, the caption (tap to expand), and bubbles for people you follow who liked the post.
- **Comments:** a sheet over the video, read from Instagram's comments endpoint. The first page is fetched as soon as the slide becomes the current one, so the sheet opens instantly. More comments load as you scroll, replies load on tap, and Back closes the sheet. "Add a comment…" opens Instagram's own comments page for writing.
- **Share:** Android's share sheet (`InstagramPlugin.share`).
- **First paint:** the slide draws its Reels layout (rail, shade, author) as soon as it opens, with the grid's thumbnail blurred behind it, and tells the viewer it's ready once that thumbnail shows, so the next posts start loading at once. The real video and counts replace it when the media info arrives.
- **Swiping:** the slide sends vertical drags to `web/viewer-drag.js`, which moves the viewer 1:1 with the finger and settles on the next, previous or same post. Drags beside a post work the same way. The browser's own scroll snapping is off in the app (`web/mobile.css`), because Chrome could snap the list back to the post it last snapped to; the positions a drag can settle on are measured when it starts. While a drag or settle is under way, the viewer holds back loading and unloading post pages, which share the WebView's one thread with the list and made swiping stutter. `npm test` runs the swipe tests (`test/viewer-drag.test.mjs`) and the tests for checking for new likes (`test/new-likes.test.mjs`, which need `npm install --no-save jsdom` first and are skipped without it).

Other phone-only changes:

- On narrow screens the "Checking for new likes" spinner and the "N new likes" notice float as a pill under the header (`src/style.css`), so they never push the date button and ↻ off screen.
- `web/mobile.css` hides the line under each post (author, date, "Open on Instagram").
- Branching off into Reels is turned off in the app (`LikesgramNoBranch` in `web/chrome-shim.js`): Instagram's Reels page stutters in a web view, and its mobile version suggests worse matches. The extension has it.
- Back closes the Reels feed, the viewer, the comments sheet or the date picker. On the grid it sends the app to the background.
- The launcher icon and splash screen use the likesgram heart on white.
- WebView's grey default video poster is replaced with nothing.

The app page is served at `https://likesgram.instagram.com`. That name exists only inside the app (Capacitor answers it from local files and never looks it up). Because it is a subdomain of instagram.com, the post frames count as same-site, so your login cookies reach them without third-party-cookie workarounds.

## Build

You need Node and the Android SDK. Run these in PowerShell from this folder:

```powershell
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\jdk-17.0.21.1+2"   # any JDK 17 works; Capacitor 6's Gradle can't run on JDK 25
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
npm install
npm run apk
```

The APK is written to `android\app\build\outputs\apk\debug\app-debug.apk`.

Run `npm run apk` again after changing the extension's files, since `www/` is a copy of them.

## Install on your phone

1. On the phone, turn on Developer options (tap Settings → About phone → Build number 7 times), then turn on USB debugging.
2. Connect the phone by USB and accept the prompt.
3. Run:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r android\app\build\outputs\apk\debug\app-debug.apk
```

Another way: copy the APK to the phone and open it there. Android will ask you to allow installs from that app.

The first time you open the app, it shows Instagram's login page. After you log in, the grid loads.

## Updates

The app updates itself from this repo's [releases](https://github.com/linnathoncode/likesgram/releases). When you open it, it asks GitHub for a newer version, at most once an hour. If there is one, a yellow dot shows on the heart. Tap the wordmark for the version and the **Update** button. Nothing is downloaded before you press it.

The first time, Android asks you to allow likesgram to install apps. After that it installs the update and closes the app. On Android 12 and newer it usually does that without asking again; on older versions it asks each time. Your login and saved list stay.

What it checks before Android gets the file: that it comes from this repo's releases, that its size and SHA-256 are the ones GitHub lists, that it's likesgram and newer, and that it's signed with the same key as the app you have. Android checks the key again. The code is in `android/app/src/main/java/app/likesgram/update`, tested in `android/app/src/test` (`gradlew.bat :app:testReleaseUnitTest`) and `test/update.test.mjs`.

### Publishing one

1. Raise `version` in `manifest.json` (the extension and the app share it) and commit.
2. With `JAVA_HOME` and `ANDROID_HOME` set as above, run `npm run release:android` in this folder. It builds the APK, checks its version and key, and prints the `gh release create` command.
3. Run that command. It makes the tag and publishes the APK, for anyone to download.

Build it on the same computer each time. The app is signed with that computer's debug key, `%USERPROFILE%\.android\debug.keystore`. **Back that file up:** without it, no phone can update, only uninstall and start over.

## Debugging

Debug builds allow WebView debugging. With the phone or emulator connected, open `chrome://inspect` in desktop Chrome to see the app page's console and network.
