/*
 * The app's own updates. Tapping the likesgram wordmark opens a small panel under it with the
 * version, and the update when there is one. A dot on the heart is the only sign of a new
 * version: nothing pops up, and nothing is downloaded until Update is pressed.
 *
 * All the work (asking GitHub, downloading, checking, handing the file to Android) is native, in
 * android/.../update/. This shows its state and passes the presses on.
 */
(function () {
  'use strict';

  function size(bytes) {
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  // What the panel says for a state from UpdatePlugin.java.
  function words(s) {
    var offer = 'likesgram ' + s.available;
    switch (s.phase) {
      case 'permission':
        return { title: 'Android needs your OK', note: 'Allow likesgram to install apps, then come back. It’s only asked once.',
          button: 'Open the setting', press: 'openPermission', other: 'Not now', otherPress: 'cancel' };
      case 'downloading':
        return { title: 'Getting ' + offer, note: s.percent + '% of ' + size(s.bytes), percent: s.percent, other: 'Cancel', otherPress: 'cancel' };
      case 'installing':
        return { title: 'Installing ' + offer, note: 'likesgram closes when it’s done. Open it again after that.' };
      case 'confirming':
        return { title: 'Android is asking', note: 'Say yes in its window and likesgram closes to update. If the window is gone, ask again.',
          button: 'Ask again', press: 'update' };
    }
    if (s.available) {
      return { title: offer + ' is out', error: s.error,
        note: s.error ? '' : 'You have ' + s.installed + '. Your login and saved list stay.',
        button: (s.error ? 'Try again' : 'Update') + ' · ' + size(s.bytes), press: 'update' };
    }
    return { title: 'likesgram ' + s.installed, note: s.checking ? 'Checking…' : s.newest && !s.error ? 'That’s the newest version.' : '', error: s.error,
      other: 'Check for updates', otherPress: 'check', busy: s.checking };
  }

  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
  }

  function start(Native) {
    var brand = document.querySelector('.brand');
    var row = document.querySelector('.title-row');
    var state = null;

    var dot = el('span', 'update-dot');
    dot.hidden = true;
    brand.insertBefore(dot, brand.querySelector('.brand-name'));
    var panel = el('div', 'update-panel');
    panel.id = 'update-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'App version');
    row.appendChild(panel);
    brand.setAttribute('role', 'button');
    brand.setAttribute('aria-controls', 'update-panel');

    function button(className, text, press) {
      var b = el('button', className, text);
      b.type = 'button';
      b.addEventListener('click', function () { Native[press](); });
      return b;
    }

    var bar = null;
    function draw() {
      dot.hidden = !state || !state.available;
      brand.setAttribute('aria-label', state && state.available ? 'likesgram, update available' : 'likesgram');
      brand.setAttribute('aria-expanded', String(!panel.hidden));
      if (panel.hidden || !state) return;
      var w = words(state);
      // While the download runs only its numbers change, so Cancel stays put under the finger.
      if (bar && w.percent != null) {
        bar.parentNode.previousSibling.textContent = w.note;
        bar.style.width = w.percent + '%';
        return;
      }
      panel.textContent = '';
      bar = null;
      panel.appendChild(el('p', 'update-title', w.title));
      if (w.error) panel.appendChild(el('p', 'update-error', w.error)).setAttribute('role', 'alert');
      if (w.note) panel.appendChild(el('p', 'update-note', w.note));
      if (w.percent != null) {
        var track = panel.appendChild(el('div', 'update-track'));
        bar = track.appendChild(el('div', 'update-bar'));
        bar.style.width = w.percent + '%';
      }
      if (!w.button && !w.other) return;
      var foot = panel.appendChild(el('div', 'update-foot'));
      if (w.other) foot.appendChild(button('update-plain', w.other, w.otherPress)).disabled = !!w.busy;
      if (w.button) foot.appendChild(button('button', w.button, w.press));
    }

    function show(open) {
      panel.hidden = !open;
      bar = null;
      draw();
    }

    // The wordmark is a link that reloads the page in the extension. Here it opens the panel.
    brand.addEventListener('click', function (e) {
      e.preventDefault();
      show(panel.hidden);
    });
    document.addEventListener('click', function (e) {
      // A press on a button redraws the panel, so by now that button may be out of the page.
      if (panel.hidden || !e.target.isConnected || panel.contains(e.target) || brand.contains(e.target)) return;
      show(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) show(false);
    });

    function set(next) {
      // A step the person is waiting for, or a failure, belongs in view. Once: a panel they closed stays closed.
      var news = !state || state.phase !== next.phase || state.error !== next.error;
      state = next;
      if (panel.hidden && news && (state.phase !== 'idle' || state.error)) panel.hidden = false;
      draw();
    }
    Native.addListener('state', set);
    Native.state().then(set);
  }

  window.LikesUpdate = { words: words, start: start };
  var Native = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppUpdate;
  if (Native) start(Native);
})();
