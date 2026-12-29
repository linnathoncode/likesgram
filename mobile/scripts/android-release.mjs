// Builds the APK for a GitHub release and checks it, so phones that have the app can update to it.
// It publishes nothing: at the end it prints the command that does.
//
//   node mobile/scripts/android-release.mjs
//
// Raise the version in manifest.json and commit first. Run it on the computer that built the app
// on the phone: its debug key signs the update, and Android refuses one with another key.
import { execFileSync, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = 'likesgram';
const REPO = 'linnathoncode/likesgram';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const android = join(root, 'mobile', 'android');
const version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;
function buildWeb() {
  run('node scripts/build-web.mjs', join(root, 'mobile'));
  run('npx cap sync android', join(root, 'mobile'));
}

const windows = process.platform === 'win32';
const certificateFile = join(android, 'signing-certificate.txt');
const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
function stop(message) {
  console.error('\n' + message);
  process.exit(1);
}

if (git('status', '--porcelain', '--untracked-files=no')) stop('Commit your changes first, so the APK matches a commit.');
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`"${version}" has to look like 1.2.3.`);
if (!process.env.ANDROID_HOME) stop('Set ANDROID_HOME to your Android SDK first.');

const answer = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`).catch((e) => stop(`Couldn't reach GitHub: ${e.message}`));
if (!answer.ok) stop(`GitHub answered ${answer.status}. Try again later.`);
const number = (v) => v.split('.').reduce((n, part) => n * 1000 + Number(part), 0);
for (const { tag_name: tag } of await answer.json()) {
  const v = tag.replace(/^v/, '');
  if (/^\d+\.\d+\.\d+$/.test(v) && number(v) >= number(version)) stop(`${tag} is already on GitHub, and phones only take a higher version than that. This one is ${version}.`);
}

buildWeb();
run(windows ? 'gradlew.bat :app:testReleaseUnitTest :app:assembleRelease' : './gradlew :app:testReleaseUnitTest :app:assembleRelease', android);

const built = join(android, 'app', 'build', 'outputs', 'apk', 'release');
const { versionName, versionCode, outputFile } = JSON.parse(readFileSync(join(built, 'output-metadata.json'), 'utf8')).elements[0];
if (versionName !== version || versionCode !== number(version)) stop(`The APK says ${versionName} (${versionCode}), not ${version} (${number(version)}).`);

// The certificate is public (it's inside every APK). Keeping its fingerprint here catches a build with another key.
const tools = join(process.env.ANDROID_HOME, 'build-tools');
const newest = readdirSync(tools).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop();
const apksigner = join(tools, newest, windows ? 'apksigner.bat' : 'apksigner');
const printed = execSync(`"${apksigner}" verify --print-certs "${join(built, outputFile)}"`, { encoding: 'utf8' });
const certificate = printed.match(/certificate SHA-256 digest: ([0-9a-f]{64})/i)?.[1].toLowerCase();
if (!certificate) stop('Couldn\'t read which key signed the APK:\n' + printed);
const firstTime = !existsSync(certificateFile);
if (firstTime) writeFileSync(certificateFile, certificate + '\n');
else if (readFileSync(certificateFile, 'utf8').trim() !== certificate) {
  stop('This APK is signed with a different key than the earlier ones, so no phone could update to it.\nBuild it on the computer that built those, or copy its .android/debug.keystore here.');
}

const out = join(root, 'release');
mkdirSync(out, { recursive: true });
const apk = join(out, `${APP}-${version}.apk`);
copyFileSync(join(built, outputFile), apk);

console.log(`\nReady: ${relative(process.cwd(), apk)}`);
if (firstTime) console.log(`First release: commit ${relative(process.cwd(), certificateFile)} too, then run this again.`);
else {
  if (!git('branch', '-r', '--contains', 'HEAD')) console.log('This commit isn\'t on GitHub yet. Push it first.');
  console.log(`To publish it, which makes the tag v${version} and offers the update to every phone that has the app:\n`);
  console.log(`  gh release create v${version} "${relative(process.cwd(), apk)}" --repo ${REPO} --target ${git('rev-parse', 'HEAD')} --title "${APP} ${version}" --notes ""`);
}
