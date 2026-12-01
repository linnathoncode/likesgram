/*
 * The date picker in the grid header: quick ranges (last 7 days, this year…) plus a custom
 * from/to, filtering by the date you liked a post. It only builds the panel and reports the
 * chosen filter; app.js does the fetching.
 *
 * A filter is null (any time), { preset: '30d' } or { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
 * (either end may be empty). Presets are worked out from today when used, so a saved
 * "last 7 days" stays the last 7 days.
 */
(function () {
  'use strict';

  var PRESETS = [
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: '90d', label: 'Last 3 months' },
    { id: 'year', label: 'This year' },
    { id: 'lastyear', label: 'Last year' }
  ];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function daysAgo(n) {
    var d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
  }

  // { from, to } as local Date objects at midnight (null for an open end).
  function bounds(filter) {
    if (!filter) return null;
    var y = new Date().getFullYear();
    switch (filter.preset) {
      case '7d': return { from: daysAgo(6), to: null };
      case '30d': return { from: daysAgo(29), to: null };
      case '90d': return { from: daysAgo(89), to: null };
      case 'year': return { from: new Date(y, 0, 1), to: null };
      case 'lastyear': return { from: new Date(y - 1, 0, 1), to: new Date(y - 1, 11, 31) };
    }
    var from = parseDay(filter.from), to = parseDay(filter.to);
    if (from && to && from > to) { var t = from; from = to; to = t; }
    return from || to ? { from: from, to: to } : null;
  }

  // What the Likes screen's filter takes: unix seconds, the end being the last second of that
  // day, -1 for an open end.
  function toRange(filter) {
    var b = bounds(filter);
    if (!b) return null;
    return {
      start: b.from ? Math.floor(b.from.getTime() / 1000) : -1,
      end: b.to ? Math.floor(new Date(b.to.getFullYear(), b.to.getMonth(), b.to.getDate() + 1).getTime() / 1000) - 1 : -1
    };
  }

  function short(d, withYear) {
    return d.toLocaleDateString(undefined, withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
  }

  function label(filter) {
    if (!filter) return 'Any time';
    var p = PRESETS.find(function (x) { return x.id === filter.preset; });
    if (p) return p.label;
    var b = bounds(filter);
    if (!b) return 'Any time';
    var thisYear = new Date().getFullYear();
    if (b.from && b.to) {
      var sameYear = b.from.getFullYear() === b.to.getFullYear();
      if (b.from.getTime() === b.to.getTime()) return short(b.from, b.from.getFullYear() !== thisYear);
      return short(b.from, !sameYear) + ' – ' + short(b.to, !sameYear || b.to.getFullYear() !== thisYear);
    }
    if (b.from) return 'Since ' + short(b.from, b.from.getFullYear() !== thisYear);
    return 'Until ' + short(b.to, b.to.getFullYear() !== thisYear);
  }

  function valid(filter) {
    if (filter === null) return true;
    if (!filter || typeof filter !== 'object') return false;
    if (filter.preset) return PRESETS.some(function (p) { return p.id === filter.preset; });
    return !!bounds(filter);
  }

  function same(a, b) {
    return JSON.stringify(a || null) === JSON.stringify(b || null);
  }

  // First day of the week for the browser's language (0 = Sunday), Sunday if it can't tell.
  function weekStart() {
    try {
      var loc = new Intl.Locale(navigator.language);
      var info = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
      return info.firstDay % 7;
    } catch (e) { return 0; }
  }

  function sameDay(a, b) { return !!a && !!b && a.getTime() === b.getTime(); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  var CHEVRON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // A month calendar for a custom range: the first click picks the start day, the second the end
  // day (in either order). "Show likes" with one day picked shows just that day.
  // onPick({ from, to }) gets ISO days.
  function calendar(onPick) {
    var first = weekStart();
    var today = daysAgo(0);
    var month = new Date(today.getFullYear(), today.getMonth(), 1);
    var from = null, to = null, hover = null, focusDay = null;

    var el = document.createElement('div');
    el.className = 'date-custom';
    el.innerHTML =
      '<p class="date-heading">Custom dates</p>' +
      '<div class="cal-head">' +
      '<button type="button" class="cal-nav" data-step="-1" aria-label="Previous month">' + CHEVRON + '</button>' +
      '<span class="cal-month" aria-live="polite"></span>' +
      '<button type="button" class="cal-nav next" data-step="1" aria-label="Next month">' + CHEVRON + '</button>' +
      '</div>' +
      '<div class="cal-grid" role="grid"></div>' +
      '<p class="cal-sel" aria-live="polite"></p>' +
      '<div class="cal-foot">' +
      '<button type="button" class="link-btn cal-clear">Clear</button>' +
      '<button type="button" class="button cal-go">Show likes</button>' +
      '</div>';
    var monthEl = el.querySelector('.cal-month');
    var grid = el.querySelector('.cal-grid');
    var selEl = el.querySelector('.cal-sel');
    var go = el.querySelector('.cal-go');
    var clear = el.querySelector('.cal-clear');
    var nextBtn = el.querySelector('.cal-nav.next');

    el.querySelectorAll('.cal-nav').forEach(function (b) {
      b.addEventListener('click', function () {
        month = new Date(month.getFullYear(), month.getMonth() + Number(b.dataset.step), 1);
        focusDay = null;
        draw();
      });
    });
    clear.addEventListener('click', function () {
      from = to = hover = null;
      draw();
    });
    go.addEventListener('click', function () {
      if (from) onPick({ from: iso(from), to: iso(to || from) });
    });

    function choose(d) {
      if (!from || to) { from = d; to = null; }
      else if (d < from) { to = from; from = d; }
      else to = d;
      hover = null;
      focusDay = d;
      draw(true);
    }

    function weekdayRow() {
      var row = document.createElement('div');
      row.className = 'cal-row';
      row.setAttribute('role', 'row');
      for (var w = 0; w < 7; w++) {
        var sample = new Date(2023, 0, 1 + ((first + w) % 7)); // 1 Jan 2023 was a Sunday
        var cell = document.createElement('span');
        cell.className = 'cal-wd';
        cell.setAttribute('role', 'columnheader');
        cell.title = sample.toLocaleDateString(undefined, { weekday: 'long' });
        cell.textContent = sample.toLocaleDateString(undefined, { weekday: 'narrow' });
        row.appendChild(cell);
      }
      return row;
    }

    function draw(keepFocus) {
      monthEl.textContent = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      nextBtn.disabled = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();

      // While only the start is picked, the hovered (or keyboard-focused) day previews the range.
      var lo = from, hi = to || (from && hover) || from;
      if (lo && hi && hi < lo) { var t = lo; lo = hi; hi = t; }

      function inMonth(d) { return d.getMonth() === month.getMonth(); }
      if (!focusDay || !inMonth(focusDay)) focusDay = inMonth(today) ? today : month;

      grid.textContent = '';
      grid.appendChild(weekdayRow());
      var startDay = addDays(month, -((month.getDay() - first + 7) % 7));
      var row = null;
      for (var i = 0; i < 42; i++) {
        var d = addDays(startDay, i);
        if (i % 7 === 0) {
          if (i > 0 && !inMonth(d)) break;
          row = document.createElement('div');
          row.className = 'cal-row';
          row.setAttribute('role', 'row');
          grid.appendChild(row);
        }
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'cal-day';
        b.textContent = d.getDate();
        b.dataset.day = iso(d);
        b.setAttribute('role', 'gridcell');
        b.setAttribute('aria-label', d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
        b.tabIndex = sameDay(d, focusDay) ? 0 : -1;
        b.disabled = d > today;
        b.classList.toggle('out', !inMonth(d));
        b.classList.toggle('today', sameDay(d, today));
        b.classList.toggle('in', !!lo && d >= lo && d <= hi);
        b.classList.toggle('lo', sameDay(d, lo));
        b.classList.toggle('hi', sameDay(d, hi));
        b.setAttribute('aria-selected', String(sameDay(d, from) || sameDay(d, to)));
        row.appendChild(b);
      }

      selEl.textContent = !from ? 'Pick a start day.'
        : !to ? label({ from: iso(from), to: iso(from) }) + '. Pick an end day, or show just this day.'
          : label({ from: iso(from), to: iso(to) });
      go.disabled = !from;
      clear.hidden = !from;
      if (keepFocus) {
        var f = grid.querySelector('.cal-day[tabindex="0"]');
        if (f) f.focus();
      }
    }

    grid.addEventListener('click', function (e) {
      var b = e.target.closest('.cal-day');
      if (b && !b.disabled) choose(parseDay(b.dataset.day));
    });
    grid.addEventListener('pointerover', function (e) {
      var b = e.target.closest('.cal-day');
      if (!from || to || !b || b.disabled) return;
      var d = parseDay(b.dataset.day);
      if (sameDay(d, hover)) return;
      hover = d;
      draw();
    });
    grid.addEventListener('pointerleave', function () {
      if (hover && !to) { hover = null; draw(); }
    });
    // Arrow keys move a day or a week, PageUp / PageDown a month; Enter or Space picks.
    grid.addEventListener('keydown', function (e) {
      var b = e.target.closest('.cal-day');
      if (!b) return;
      var d = parseDay(b.dataset.day);
      var steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      var n;
      if (e.key in steps) n = addDays(d, steps[e.key]);
      else if (e.key === 'PageUp') n = new Date(d.getFullYear(), d.getMonth() - 1, d.getDate());
      else if (e.key === 'PageDown') n = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
      else return;
      e.preventDefault();
      e.stopPropagation();
      if (n > today) n = today;
      focusDay = n;
      month = new Date(n.getFullYear(), n.getMonth(), 1);
      if (from && !to) hover = n;
      draw(true);
    });

    return {
      el: el,
      // Shows a saved custom range (or none), opened on the month it ends in.
      show: function (b) {
        from = b ? b.from || b.to : null;
        to = b ? b.to || b.from : null;
        hover = null;
        var anchor = to || today;
        month = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
        focusDay = to;
        draw();
      }
    };
  }

  // Builds the panel inside `root` (a wrapper holding the button and the panel) and calls
  // onChange(filter) when a different filter is picked.
  function mount(root, onChange) {
    var button = root.querySelector('.date-btn');
    var text = root.querySelector('.date-label');
    var panel = root.querySelector('.date-panel');
    var current = null;

    var list = document.createElement('div');
    list.className = 'date-presets';
    var choices = [{ id: null, label: 'Any time' }].concat(PRESETS);
    var chips = choices.map(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'date-chip';
      b.textContent = p.label;
      b.addEventListener('click', function () { pick(p.id ? { preset: p.id } : null); });
      list.appendChild(b);
      return { id: p.id, el: b };
    });

    var cal = calendar(function (f) { pick(f); });

    panel.appendChild(list);
    panel.appendChild(cal.el);

    function render() {
      text.textContent = label(current);
      button.classList.toggle('active', !!current);
      chips.forEach(function (c) {
        var on = c.id === null ? !current : !!current && current.preset === c.id;
        c.el.setAttribute('aria-pressed', String(on));
      });
      cal.show(current && !current.preset ? bounds(current) : null);
    }

    function open(show) {
      panel.hidden = !show;
      button.setAttribute('aria-expanded', String(show));
      if (show) (chips.find(function (c) { return c.el.getAttribute('aria-pressed') === 'true'; }) || chips[0]).el.focus();
    }

    function pick(f) {
      open(false);
      button.focus();
      if (same(f, current)) return;
      current = f;
      render();
      onChange(f);
    }

    button.addEventListener('click', function () { open(panel.hidden); });
    document.addEventListener('pointerdown', function (e) {
      if (!panel.hidden && !root.contains(e.target)) open(false);
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); open(false); button.focus(); }
    });

    render();
    return {
      set: function (f) { current = valid(f) ? f : null; render(); },
      get: function () { return current; },
      setDisabled: function (d) { button.disabled = d; if (d) open(false); }
    };
  }

  window.LikesDates = { mount: mount, toRange: toRange, label: label, valid: valid };
})();
