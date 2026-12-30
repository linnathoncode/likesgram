// Builds mobile/www from the extension's own files (repo root), so the app and the extension
// share one source. Copied unchanged: src/ (except api.js, replaced by web/api.js), icons/,
// fonts/. index.html gets the Android shims instead of src/api.js. frame.js is copied for the
// native side to inline into post pages, with the viewer's origin swapped in. web/slide.html and
// web/slide.js are the light Reels-style slide the native side serves instead of Instagram's post page.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(mobile, '..');
const www = join(mobile, 'www');
const config = JSON.parse(readFileSync(join(mobile, 'capacitor.config.json'), 'utf8'));
const appOrigin = (config.server.androidScheme || 'https') + '://' + config.server.hostname;

function replaceOnce(text, from, to, file) {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`${file}: expected "${from}" once, found ${n} times`);
  return text.replace(from, to);
}

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const dir of ['src', 'icons', 'fonts']) cpSync(join(root, dir), join(www, dir), { recursive: true });
rmSync(join(www, 'src', 'api.js'));
cpSync(join(mobile, 'web'), join(www, 'mobile'), { recursive: true });

let html = readFileSync(join(root, 'index.html'), 'utf8');
html = replaceOnce(html, '<script src="src/feed.js"></script>',
  '<script src="mobile/chrome-shim.js"></script>\n  <script src="src/feed.js"></script>', 'index.html');
html = replaceOnce(html, '<script src="src/api.js"></script>', '<script src="mobile/api.js"></script>', 'index.html');
html = replaceOnce(html, '<script src="src/app.js"></script>',
  '<script src="src/app.js"></script>\n  <script src="mobile/viewer-drag.js"></script>\n  <script src="mobile/update.js"></script>', 'index.html');
html = replaceOnce(html, '<link rel="stylesheet" href="src/style.css">',
  '<link rel="stylesheet" href="src/style.css">\n  <link rel="stylesheet" href="mobile/mobile.css">', 'index.html');
writeFileSync(join(www, 'index.html'), html);

let frame = readFileSync(join(root, 'frame.js'), 'utf8');
frame = replaceOnce(frame, "'chrome-extension://' + chrome.runtime.id", JSON.stringify(appOrigin), 'frame.js');
if (/<\/script/i.test(frame)) throw new Error('frame.js contains </script>, it can’t be inlined');
writeFileSync(join(www, 'mobile', 'frame.js'), frame);

let slide = readFileSync(join(mobile, 'web', 'slide.js'), 'utf8');
slide = replaceOnce(slide, "'__APP_ORIGIN__'", JSON.stringify(appOrigin), 'slide.js');
if (/<\/script/i.test(slide)) throw new Error('slide.js contains </script>, it can’t be inlined');
writeFileSync(join(www, 'mobile', 'slide.js'), slide);

console.log('Built ' + www + ' (viewer origin ' + appOrigin + ')');
