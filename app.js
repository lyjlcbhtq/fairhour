/**
 * Fairhour · an interactive view of the cost of a recurring meeting.
 * This module only renders in a browser. Running the concatenated project in
 * a JS sandbox prints the independent engine's six-week text visualization.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  const el = id => document.getElementById(id);
  const put = (id, text) => { el(id).textContent = text; };
  const esc = value => String(value).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const date = (value, opts = { month: 'short', day: 'numeric' }) =>
    new Date(value + 'T00:00:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
  const pretty = value => date(value, { month: 'short', day: 'numeric', year: 'numeric' });
  const sum = costs => costs.reduce((a, b) => a + b, 0);
  const on = (id, handler) => { el(id).onclick = handler; };
  const pad = n => String(n).padStart(2, '0');

  function studio() {
    const example = Fairhour.example();
    example.start = '2027-03-09';
    example.people[0] = { name: 'San Francisco', zone: 'America/Los_Angeles', start: '09:00', end: '17:00' };
    example.people[2] = { name: 'Warsaw', zone: 'Europe/Warsaw', start: '09:00', end: '17:00' };
    return example;
  }

  let result, week, mode, starts, session;
  function selected() { return result[mode].slots[week]; }

  /** The open clock face has one tick for each possible half-hour start. */
  function dial() {
    let lines = '';
    for (let i = 0; i < 48; ++i) {
      const major = i % 4 === 0;
      lines += '<path d="M0 -162 v' + (major ? 25 : 11) + '" transform="rotate(' +
        i * 7.5 + ')" stroke="' + (major ? '#b5caba' : '#739286') + '" stroke-width="' + (major ? 2 : 1) + '"/>';
    }
    el('dial').innerHTML = '<g fill="none"><circle r="174" stroke="#54766a"/><circle r="124" stroke="#658777"/>' +
      '<circle r="105" stroke="#5c8879" stroke-dasharray="2,5"/>' + lines +
      '<circle r="114" stroke="#ff8357" stroke-width="7" stroke-dasharray="159 600" transform="rotate(144)"/>' +
      '<path d="M0 0 -86 -52 M0 0 -60 112" stroke="#eff2ab" stroke-width="3"/>' +
      '<circle r="10" fill="#ff8357"/></g>';
  }

  function overview() {
    const { input, fixed, rotation, gap, exact, lowerBound } = result;
    const { people, weeks, duration } = input;
    put('eyebrow', people.length + (people.length === 1 ? ' person' : ' people') +
      '  /  ' + weeks + (weeks === 1 ? ' week' : ' weeks') + '  /  ' + duration + ' min');
    el('metric').innerHTML = fixed.max + ' <span>→</span> ' + rotation.max + ' <small>min</small>';
    put('verdict', 'Most time any one person gives up');
    const max = Math.max(1, fixed.max, rotation.max);
    const track = (name, n) => '<div class="track"><div class="' + name + '" style="width:' + n / max * 100 + '%"></div></div>';
    el('bars').innerHTML = people.map((p, i) => {
      const f = fixed.totals[i], r = rotation.totals[i];
      return '<div class="person" role="img" aria-label="' + esc(p.name) + ', fixed ' + f +
        ', rotation ' + r + ' minutes"><span class="name">' + esc(p.name) + '</span><div class="pair">' +
        track('fixed', f) + track('rotation', r) + '</div><div class="values"><span>' + f +
        '</span><span>' + r + '</span></div></div>';
    }).join('');
    put('total', 'Team total  ' + fixed.total + ' → ' + rotation.total + ' min');
    const changes = people.map((p, i) => ({ name: p.name, amount: fixed.totals[i] - rotation.totals[i] }));
    const saved = changes.filter(c => c.amount > 0).sort((a, b) => b.amount - a.amount);
    const extra = changes.filter(c => c.amount < 0).sort((a, b) => a.amount - b.amount);
    const gain = saved.length ? saved[0].name + ' saves ' + saved[0].amount + ' min.' : '';
    const cost = extra.length ? ' ' + extra[0].name + ' takes on ' + (-extra[0].amount) + ' more.' : '';
    put('trade', saved.length ? gain + cost : extra.length ? cost.trim() + ' Check your pinned weeks.' : (fixed.max ? 'The two plans give each person the same total.' :
      'The fixed time already fits everyone’s work hours.'));
    put('certainty', exact ? 'Why ' + rotation.max + ' min? ↗' : 'Within ' + gap + ' min ↗');
    const bound = exact ? 'No allowed schedule on this grid can reduce the largest individual total below ' +
      lowerBound + ' minutes. Rotation meets that bound.' : 'The best possible largest individual total lies between ' +
      lowerBound + ' and ' + rotation.max + ' minutes. Rotation is within ' + gap + ' minutes of the best possible plan.';
    const pins = result.pins.filter(x => x !== null).length;
    put('proof', (pins ? 'With ' + pins + ' pinned ' + (pins === 1 ? 'week' : 'weeks') + ' held constant, this bound applies to the remaining choices. ' : '') + bound + ' We test every fixed start. For rotation we combine weeks, merging identical balances. ' +
      'When a large search must be trimmed, we retain a lower bound on the worst individual total of the discarded plans. ' +
      'The guarantee applies only to the largest individual total. Team minutes can increase to protect the busiest person.');
  }

  function dayShift(utc, local) {
    if (utc === local) return '';
    return utc < local ? '<sup>+1</sup>' : '<sup>−1</sup>';
  }

  function table() {
    const { input, dates } = result;
    const { people, guard, duration } = input;
    const slots = result[mode].slots;
    const dateRange = dates.length === 1 ? pretty(dates[0]) : pretty(dates[0]) + ' – ' + pretty(dates[dates.length - 1]);
    put('meta', dateRange + '  ·  ' + duration + ' min  ·  ' +
      (guard ? 'Protected outside ' + guard.start + '–' + guard.end + ' local time' : 'Personal time protection off'));
    ['rotation', 'fixed'].forEach(m => el(m).setAttribute('aria-pressed', String(m === mode)));
    const count = result.pins.filter(x => x !== null).length;
    el('committed').hidden = count === 0;
    put('pinCount', count + (count === 1 ? ' pinned week' : ' pinned weeks') +
      (mode === 'rotation' ? ' · Included in this export' : ' · Pins apply to rotation only'));
    const header = slots.map((slot, w) =>
      '<th scope="col"><button data-week="' + w + '">' + date(slot.date) + '<small>' +
      slot.utc + '</small>' + (mode === 'rotation' && result.pins[w] != null ? '<span class="pinMark">PIN</span>' : '') + '</button></th>').join('');
    const rows = people.map((p, i) => {
      const cells = slots.map((slot, w) => {
        const local = slot.locals[i], cost = slot.costs[i];
        const label = p.name + ', ' + pretty(local.date) + ' ' + local.time + ' to ' +
          (local.endDate === local.date ? '' : pretty(local.endDate) + ' ') + local.endTime +
          ' local, ' + cost + ' min outside work. Inspect week ' + (w + 1);
        return '<td><button data-week="' + w + '" class="' + (cost ? 'away' : '') +
          '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' + local.time +
          dayShift(slot.date, local.date) + '</button></td>';
      }).join('');
      return '<tr><th scope="row" title="' + esc(p.zone) + '">' + esc(p.name) + '<small>' +
        p.start + '–' + p.end + '</small></th>' + cells + '</tr>';
    }).join('');
    el('grid').innerHTML = '<table aria-label="' + mode + ' plan, dates and top times in UTC, rows in local time" ' +
      'style="min-width:' + (150 + slots.length * 91) + 'px"><thead><tr><th scope="col">Local time<small>Date / UTC →</small></th>' +
      header + '</tr></thead><tbody>' + rows + '</tbody></table>';
    put('exported', '');
    inspect(week);
  }

  function inspect(w, scroll = false) {
    week = w;
    const { input, dates } = result;
    starts = session.day(week);
    const head = el('grid').querySelectorAll('thead button');
    for (const row of el('grid').querySelectorAll('tr')) {
      Array.from(row.cells).forEach((cell, index) => cell.classList.toggle('chosen', index === week + 1));
    }
    head.forEach((button, i) => button.setAttribute('aria-pressed', String(i === week)));
    const container = el('grid');
    const box = container.getBoundingClientRect();
    const cellBox = head[week].getBoundingClientRect();
    const frozen = container.querySelector('th').getBoundingClientRect().width;
    if (cellBox.right > box.right || cellBox.left < box.left + frozen) {
      container.scrollLeft += cellBox.left - box.left - frozen;
    }
    put('weekTitle', 'Week ' + (week + 1) + ' · ' + date(dates[week]));
    el('previous').disabled = week === 0;
    el('next').disabled = week === input.weeks - 1;
    el('bands').innerHTML = input.people.map((p, i) => {
      const strip = starts.map(s => '<b data-index="' + s.index + '" class="' +
        (!s.allowed ? 'blocked' : s.costs[i] ? 'outside' : 'inside') +
        '" title="' + s.utc + ' UTC · ' + s.locals[i].time + ' local · ' + s.costs[i] + ' min outside work' +
        (s.allowed ? '' : ' · excluded') + '"></b>').join('');
      return '<div class="stripe"><span class="name">' + esc(p.name) +
        '</span><div class="cells" aria-hidden="true">' + strip + '</div></div>';
    }).join('');
    preview(selected().index);
    if (scroll) el('inspector').scrollIntoView({ block: 'start' });
  }

  /** Preview is deliberately separate from the schedule used by both exports. */
  function preview(index) {
    const slot = starts[index], planned = selected().index === index;
    put('pinNote', '');
    const pin = result.pins[week];
    el('pin').disabled = !slot.allowed || index === pin;
    el('unpin').hidden = pin == null;
    put('pin', pin == null ? 'Pin & rebalance' : index === pin ? 'Pinned' : 'Move pin');
    put('testTitle', pin == null ? 'What if this week moves?' : 'Pinned at ' + starts[pin].utc + ' UTC');
    const description = mode === 'fixed' ? 'Pinning switches to rotation. ' : '';
    if (slot.allowed) {
      const trial = session.preview(week, index);
      let summary = 'Moving only this week changes the highest personal total from ' +
        result.rotation.max + ' to ' + trial.max + ' min.';
      if (trial.max === result.rotation.max) summary = 'The largest personal total stays at ' + trial.max + ' min.';
      if (pin === index) summary = 'Other weeks will rebalance around this commitment.';
      if (pin === null && result.rotation.slots[week].index === index)
        summary = 'Pin this slot to protect it when you move other weeks.';
      put('beforePin', description + summary);
    } else {
      put('beforePin', 'Choose an unshaded start to pin this week.');
    }
    const delta = sum(slot.costs) - sum(selected().costs);
    el('time').value = index;
    el('time').setAttribute('aria-valuetext', slot.utc + ' UTC, ' + (slot.allowed ? 'allowed' : 'excluded'));
    el('resetTime').disabled = planned;
    put('trial', slot.utc + ' UTC · ' + (planned ? 'Planned' : 'Preview'));
    put('penalty', slot.allowed ? sum(slot.costs) + ' team min outside work' +
      (planned ? '' : ' (' + (delta > 0 ? '+' : '') + delta + ' vs plan)') : 'Excluded by personal time protection');
    for (const strip of el('bands').querySelectorAll('.cells')) {
      strip.querySelector('.active')?.classList.remove('active');
      strip.children[index].classList.add('active');
    }
    el('details').innerHTML = result.input.people.map((p, i) => {
      const t = slot.locals[i];
      const interval = date(t.date) + ' · ' + t.time + ' – ' +
        (t.endDate === t.date ? '' : date(t.endDate) + ' · ') + t.endTime;
      return '<article><strong>' + esc(p.name) + '</strong><span>' + interval + '</span><small>' +
        esc(p.zone) + ' · UTC' + t.offset + (t.offset === t.endOffset ? '' : ' → UTC' + t.endOffset) +
        '</small><small class="' + (slot.costs[i] ? 'warning' : '') + '">' +
        (slot.costs[i] ? slot.costs[i] + ' min outside work' : 'Within work hours') + '</small></article>';
    }).join('');
  }

  function adjust(operation) {
    const prior = result.rotation;
    const index = Number(el('time').value);
    const before = starts[index].allowed ? session.preview(week, index).max : null;
    try {
      result = operation();
      mode = 'rotation';
      overview();
      table();
      const moves = prior.slots.filter((s, i) => s.index !== result.rotation.slots[i].index).length;
      const worst = result.rotation.max;
      const comparison = result.pins[week] === index && before !== null && before > worst ?
        'Rebalancing reduced the largest total from ' + before + ' to ' + worst + ' min.' :
        'The largest individual total is ' + worst + ' min.';
      put('pinNote', moves + (moves === 1 ? ' start changed. ' : ' starts changed. ') +
        comparison + ' The rotation now costs ' + result.rotation.total + ' team minutes outside work.');
    } catch (error) {
      put('pinNote', error.message);
    }
  }

  function download(kind) {
    try {
      const content = FairhourExport[kind](result, mode);
      const type = kind === 'csv' ? 'text/csv' : 'text/calendar';
      const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fairhour-' + mode + '-' + result.input.start + '.' + kind;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      put('exported', (mode === 'fixed' ? 'Fixed UTC' : 'Rotation') +
        (kind === 'csv' ? ' · CSV includes names and local times.' : ' · Calendar contains events only. No invitations sent.'));
    } catch (error) {
      put('exported', 'Export failed. ' + error.message);
    }
  }

  function field(label, key, type, value, attrs = '') {
    return '<label>' + label + '<input required type="' + type + '" name="' + key +
      '" value="' + esc(value) + '" ' + attrs + '></label>';
  }

  function updateSize() {
    const rows = el('people').children;
    el('add').disabled = rows.length >= 12;
    Array.from(rows).forEach((row, i) => {
      const button = row.querySelector('button');
      button.disabled = rows.length <= 1;
      button.setAttribute('aria-label', 'Remove person ' + (i + 1));
    });
  }

  function member(p) {
    const row = document.createElement('div');
    row.className = 'member';
    row.innerHTML = field('Name or city', 'person', 'text', p.name, 'maxlength="64"') +
      field('Time zone', 'zone', 'text', p.zone, 'maxlength="100" list="zones" autocomplete="off"') +
      field('Work from', 'from', 'time', p.start) + field('Until', 'to', 'time', p.end) +
      '<button type="button">×</button>';
    row.querySelector('button').onclick = () => { row.remove(); updateSize(); };
    el('people').append(row);
    return row;
  }

  function guardChanged() {
    el('early').disabled = el('late').disabled = !el('guard').checked;
  }

  function draft(q) {
    const fields = el('form').elements;
    fields.date.value = q.start;
    fields.weeks.value = q.weeks;
    fields.duration.value = q.duration;
    el('guard').checked = !!q.guard;
    el('early').value = q.guard?.start || '07:00';
    el('late').value = q.guard?.end || '21:00';
    guardChanged();
    el('people').replaceChildren();
    q.people.forEach(member);
    updateSize();
    el('error').hidden = true;
  }

  function solve(q) {
    session = new Fairhour.RotationSession(q);
    result = session.current();
    week = 0;
    mode = 'rotation';
    overview();
    table();
    el('results').hidden = false;
    el('startup').hidden = true;
  }

  function apply(event) {
    event.preventDefault();
    const fields = el('form').elements;
    const request = {
      start: fields.date.value, weeks: Number(fields.weeks.value), duration: Number(fields.duration.value),
      people: Array.from(el('people').children, row => {
        const [name, zone, start, end] = Array.from(row.querySelectorAll('input'), field => field.value.trim());
        return { name, zone, start, end };
      })
    };
    if (el('guard').checked) request.guard = { start: el('early').value, end: el('late').value };
    el('apply').disabled = true;
    put('apply', 'Calculating…');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      try {
        solve(request);
        el('editor').close();
      } catch (error) {
        el('error').hidden = false;
        put('error', error.message);
        el('error').scrollIntoView({ block: 'nearest' });
      } finally {
        el('apply').disabled = false;
        put('apply', 'Calculate plan →');
      }
    }));
  }

  function initialize() {
    on('method', () => el('explain').showModal());
    on('certainty', () => el('explain').showModal());
    on('edit', () => { draft(result?.input || studio()); el('editor').showModal(); });
    for (const button of document.querySelectorAll('.close')) button.onclick = () => button.closest('dialog').close();
    on('add', () => {
      const row = member({ name: '', zone: Intl.DateTimeFormat().resolvedOptions().timeZone, start: '09:00', end: '17:00' });
      updateSize();
      row.querySelector('input').focus();
    });
    el('guard').onchange = guardChanged;
    on('example', () => draft(studio()));
    el('form').onsubmit = apply;
    for (const kind of ['ics', 'csv']) on(kind, () => download(kind));
    for (const m of ['rotation', 'fixed']) on(m, () => { mode = m; table(); });
    on('pin', () => adjust(() => session.pin(week, Number(el('time').value))));
    on('unpin', () => adjust(() => session.release(week)));
    on('clearPins', () => adjust(() => session.clear()));
    on('previous', () => inspect(week - 1));
    on('next', () => inspect(week + 1));
    on('resetTime', () => preview(selected().index));
    on('grid', e => {
      const button = e.target.closest('button');
      if (button) inspect(Number(button.dataset.week), true);
    });
    on('bands', e => {
      if (e.target.dataset.index != null) preview(Number(e.target.dataset.index));
    });
    el('time').oninput = e => preview(Number(e.target.value));
    el('ticks').innerHTML = [0, 6, 12, 18, 23].map(n => '<span>' + pad(n) + (n === 23 ? ':30' : ':00') + '</span>').join('');
    const zones = Intl.supportedValuesOf?.('timeZone') || [];
    el('zones').innerHTML = [...new Set(['UTC', 'Asia/Kolkata', ...zones])].map(z => '<option value="' + esc(z) + '"></option>').join('');
    dial();
    solve(studio());
  }
  try {
    initialize();
  } catch (error) {
    el('startup').hidden = false;
    put('startup', 'Could not load this example. Use a current browser with time zone support. ' + error.message);
  }
})();
