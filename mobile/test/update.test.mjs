// Tests for the app's update panel (web/update.js), against a stand-in for UpdatePlugin.java. The
// update itself is tested in android/app/src/test. Run from mobile/: npm test. The ones that open
// the panel need jsdom (npm install --no-save jsdom) and are skipped without it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

let JSDOM;
try { ({ JSDOM } = await import('jsdom')); } catch (e) { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom is not installed (npm install --no-save jsdom)';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = readFileSync(join(root, 'mobile', 'web', 'update.js'), 'utf8');

const idle = { phase: 'idle', installed: '0.21.0', available: null, bytes: 0, percent: 0, checking: false, newest: true, error: null };
const offer = { ...idle, available: '0.22.0', bytes: 6.5 * 1048576, newest: false };

const window = {};
vm.runInNewContext(script, { window });
const words = window.LikesUpdate.words;

test('says which version is on the phone, and that it is the newest only when GitHub said so', () => {
  assert.equal(words(idle).title, 'likesgram 0.21.0');
  assert.match(words(idle).note, /newest/);
  assert.equal(words({ ...idle, newest: false }).note, '');
  assert.equal(words({ ...idle, checking: true }).note, 'Checking…');
  assert.equal(words({ ...idle, checking: true }).busy, true);
  const failed = words({ ...idle, error: 'No connection.' });
  assert.equal(failed.error, 'No connection.');
  assert.equal(failed.note, '');
});

test('offers an update with both versions and its size', () => {
  const w = words(offer);
  assert.match(w.title, /0\.22\.0/);
  assert.match(w.note, /0\.21\.0/);
  assert.equal(w.button, 'Update · 6.5 MB');
  assert.equal(w.press, 'update');
  assert.equal(words({ ...offer, error: 'It broke.' }).button, 'Try again · 6.5 MB');
});

test('every step says what is going on and has the right way out', () => {
  assert.equal(words({ ...offer, phase: 'permission' }).press, 'openPermission');
  assert.equal(words({ ...offer, phase: 'permission' }).otherPress, 'cancel');
  assert.equal(words({ ...offer, phase: 'downloading', percent: 40 }).note, '40% of 6.5 MB');
  assert.equal(words({ ...offer, phase: 'downloading', percent: 40 }).otherPress, 'cancel');
  assert.equal(words({ ...offer, phase: 'installing' }).button, undefined);
  assert.equal(words({ ...offer, phase: 'confirming' }).press, 'update');
});

async function open(first) {
  const html = readFileSync(join(root, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const w = new JSDOM(html, { url: 'https://likesgram.instagram.com/', runScripts: 'outside-only' }).window;
  const pressed = [];
  let send;
  const native = { addListener: (name, fn) => { assert.equal(name, 'state'); send = fn; }, state: async () => first };
  for (const name of ['check', 'update', 'cancel', 'openPermission']) native[name] = () => pressed.push(name);
  w.Capacitor = { Plugins: { AppUpdate: native } };
  w.eval(script);
  await new Promise((r) => setTimeout(r));
  const $ = (s) => w.document.querySelector(s);
  return { w, $, pressed, send, panel: $('#update-panel'), brand: $('.brand'), button: (text) => [...w.document.querySelectorAll('#update-panel button')].find((b) => b.textContent.startsWith(text)) };
}

test('a new version is a dot, not a pop-up', { skip }, async () => {
  const p = await open(offer);
  assert.equal(p.$('.update-dot').hidden, false);
  assert.equal(p.panel.hidden, true);
  assert.match(p.brand.getAttribute('aria-label'), /update available/);
  assert.equal((await open(idle)).$('.update-dot').hidden, true);
});

test('the wordmark opens and closes the panel instead of reloading', { skip }, async () => {
  const p = await open(offer);
  const click = new p.w.MouseEvent('click', { bubbles: true, cancelable: true });
  p.brand.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
  assert.equal(p.panel.hidden, false);
  assert.equal(p.brand.getAttribute('aria-expanded'), 'true');
  p.brand.click();
  assert.equal(p.panel.hidden, true);
  p.brand.click();
  p.$('#grid').click();
  assert.equal(p.panel.hidden, true, 'a tap elsewhere closes it');
});

test('the buttons do what they say', { skip }, async () => {
  const p = await open(offer);
  p.brand.click();
  p.button('Update').click();
  p.send({ ...offer, phase: 'permission' });
  p.button('Open the setting').click();
  p.button('Not now').click();
  p.send({ ...offer, phase: 'downloading', percent: 1 });
  p.button('Cancel').click();
  p.send(idle);
  p.button('Check for updates').click();
  assert.deepEqual(p.pressed, ['update', 'openPermission', 'cancel', 'cancel', 'check']);
  assert.equal(p.panel.hidden, false, 'pressing a button keeps the panel open');
});

test('the download moves the bar without redrawing Cancel', { skip }, async () => {
  const p = await open(offer);
  p.brand.click();
  p.send({ ...offer, phase: 'downloading', percent: 10 });
  const cancel = p.button('Cancel');
  p.send({ ...offer, phase: 'downloading', percent: 55 });
  assert.equal(p.button('Cancel'), cancel);
  assert.equal(p.$('.update-bar').style.width, '55%');
  assert.match(p.$('.update-note').textContent, /^55%/);
  p.send({ ...offer, error: 'It broke.' });
  assert.equal(p.$('.update-error').textContent, 'It broke.');
  assert.ok(p.button('Try again'));
});

test('a panel closed during the download stays closed until something goes wrong', { skip }, async () => {
  const p = await open(offer);
  p.brand.click();
  p.send({ ...offer, phase: 'downloading', percent: 10 });
  p.brand.click();
  p.send({ ...offer, phase: 'downloading', percent: 11 });
  assert.equal(p.panel.hidden, true);
  const broke = { ...offer, error: 'It broke.' };
  p.send(broke);
  assert.equal(p.panel.hidden, false);
  p.brand.click();
  p.send({ ...broke, checking: true });
  assert.equal(p.panel.hidden, true, 'the same failure is not shown twice');
});

test('the extension has none of this', () => {
  assert.doesNotMatch(readFileSync(join(root, 'index.html'), 'utf8'), /update/i);
  assert.doesNotMatch(readFileSync(join(root, 'manifest.json'), 'utf8'), /github/i);
});
