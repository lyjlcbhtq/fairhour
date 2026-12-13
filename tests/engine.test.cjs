'use strict';

// Run with node --test tests/engine.test.cjs. No package installation needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const source = readFileSync(require.resolve('../src/engine.js'), 'utf8');
const Fairhour = require('../src/engine.js');
const { week, plan, example } = Fairhour;

function profile(zone = 'UTC', start = '09:00', end = '17:00') {
  return { name: zone, zone, start, end };
}

function request(start, duration, ...people) {
  return { start, weeks: 1, duration, people };
}

function score(schedule) {
  return [schedule.max, schedule.total, schedule.squares];
}

function checkSchedule(input, schedule) {
  assert.equal(schedule.slots.length, input.weeks);
  const totals = input.people.map(() => 0);
  schedule.slots.forEach((slot, w) => {
    assert.equal(slot.allowed, true);
    assert.equal(slot.index, Number(slot.utc.slice(0, 2)) * 2 + Number(slot.utc.slice(3)) / 30);
    assert.equal(Date.parse(slot.date) - Date.parse(input.start), w * 7 * 86400000);
    slot.costs.forEach((value, i) => {
      assert.ok(Number.isInteger(value) && value >= 0 && value <= input.duration);
      const local = slot.locals[i];
      const start = Date.parse(local.date + 'T' + local.time + local.offset);
      const end = Date.parse(local.endDate + 'T' + local.endTime + local.endOffset);
      assert.equal(start, Date.parse(slot.date + 'T' + slot.utc + 'Z'));
      assert.equal(end - start, input.duration * 60000);
      totals[i] += value;
    });
  });
  assert.deepEqual(schedule.totals, totals);
  assert.equal(schedule.max, Math.max(...totals));
  assert.equal(schedule.total, totals.reduce((a, b) => a + b, 0));
  assert.equal(schedule.squares, totals.reduce((a, b) => a + b * b, 0));
}

test('one portable source executes with only console, module and standard JS globals', () => {
  assert.ok(Buffer.byteLength(source) < 27000);
  const log = [];
  const sandbox = { console: { log: s => log.push(s) }, module: { exports: {} } };
  vm.runInNewContext(source, sandbox, { timeout: 5000, codeGeneration: { strings: false, wasm: false } });
  assert.equal(sandbox.module.exports, sandbox.Fairhour);
  assert.equal(typeof sandbox.Fairhour.plan, 'function');
  assert.equal(log.length, 1);
  assert.match(log[0], /180 -> 90 min/);
  assert.match(log[0], /2026-04-07/);
});

test('browser-like context exposes the API without console or DOM side effects', () => {
  const context = { document: Object.freeze({}), console: { log: assert.fail } };
  vm.runInNewContext(source, context);
  assert.equal(typeof context.Fairhour.week, 'function');
  assert.equal(context.Fairhour.example().people.length, 3);
});

test('the six-week reference case crosses two distinct spring transitions', () => {
  const input = example();
  const original = structuredClone(input);
  const result = plan(input);
  assert.deepEqual(input, original);
  assert.deepEqual(result.input, original);
  assert.notEqual(result.input.people[0], input.people[0]);
  assert.equal(result.method, 'dynamic-programming');
  assert.equal(result.exact, true);
  assert.equal(result.lowerBound, 90);
  assert.equal(result.gap, 0);
  assert.deepEqual(result.fixed.totals, [0, 0, 180]);
  assert.deepEqual(result.rotation.totals, [90, 0, 90]);
  assert.deepEqual(result.dates, [
    '2026-03-03', '2026-03-10', '2026-03-17', '2026-03-24', '2026-03-31', '2026-04-07'
  ]);
  assert.ok(result.fixed.slots.every(slot => slot.utc === '14:00'));
  assert.deepEqual(result.fixed.slots.map(s => s.locals[0].offset),
    ['-05:00', '-04:00', '-04:00', '-04:00', '-04:00', '-04:00']);
  assert.deepEqual(result.fixed.slots.map(s => s.locals[1].offset),
    ['+00:00', '+00:00', '+00:00', '+00:00', '+01:00', '+01:00']);
  checkSchedule(input, result.fixed);
  checkSchedule(input, result.rotation);
  assert.deepEqual(plan(original), result);
});

test('hard local hours limit every member but preserve all 48 starts for inspection', () => {
  const input = example();
  const slots = week(input);
  assert.equal(slots.length, 48);
  assert.deepEqual(slots.filter(s => s.allowed).map(s => s.utc),
    ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00']);
  assert.equal(slots[30].locals[2].endTime, '21:00');
  assert.equal(slots[30].allowed, true);
  assert.equal(slots[31].allowed, false);
  assert.equal(week(input, 1).find(s => s.allowed).utc, '11:00');
  const alternate = { ...input, people: [
    profile('America/Los_Angeles'), profile('Europe/London'), profile('Europe/Warsaw')
  ] };
  const result = plan(alternate);
  assert.deepEqual(result.fixed.totals, [180, 0, 60]);
  assert.deepEqual(result.rotation.totals, [90, 0, 90]);
  checkSchedule(alternate, result.fixed);
  checkSchedule(alternate, result.rotation);
});

test('guard validation distinguishes impossible dates from the absence of a fixed UTC recurrence', () => {
  const impossible = { ...example(), people: [
    profile('America/Los_Angeles'), profile('Europe/London'), profile('Asia/Singapore')
  ] };
  assert.ok(week(impossible).every(s => !s.allowed));
  assert.throws(() => plan(impossible), { name: 'RangeError', message: /2026-03-03 UTC/ });
  const differentStarts = {
    ...example(), weeks: 2, people: [profile('America/New_York')],
    guard: { start: '09:00', end: '09:30' }
  };
  assert.deepEqual(week(differentStarts, 0).filter(s => s.allowed).map(s => s.utc), ['14:00']);
  assert.deepEqual(week(differentStarts, 1).filter(s => s.allowed).map(s => s.utc), ['13:00']);
  assert.throws(() => plan(differentStarts), { name: 'RangeError', message: /no fixed UTC start/ });
  for (const guard of [{}, false, { start: '07:00', end: '07:00' },
    { start: '20:00', end: '06:00' }, { start: '7:00', end: '21:00' }]) {
    assert.throws(() => plan({ ...example(), guard }), /Guard/);
  }
});

test('guard checks the interior of a repeated hour even if both endpoints look safe', () => {
  const input = request('2026-11-01', 75, profile('America/New_York', '00:00', '24:00'));
  input.guard = { start: '01:30', end: '02:00' };
  const slot = week(input)[11];
  assert.equal(slot.locals[0].time, '01:30');
  assert.equal(slot.locals[0].endTime, '01:45');
  assert.equal(slot.allowed, false);
  assert.equal(slot.costs[0], 0);
});

test('omitting guard hours retains the unrestricted Pacific example', () => {
  const input = { ...example(), people: [
    profile('America/Los_Angeles'), profile('Europe/London'), profile('Asia/Singapore')
  ] };
  delete input.guard;
  assert.ok(week(input).every(s => s.allowed));
  const result = plan(input);
  assert.deepEqual(result.fixed.totals, [30, 60, 180]);
  assert.deepEqual(result.rotation.totals, [90, 30, 90]);
  assert.deepEqual(plan({ ...input, guard: null }), result);
  const wholeDay = plan({ ...input, guard: { start: '00:00', end: '24:00' } });
  assert.deepEqual(wholeDay.fixed, result.fixed);
  assert.deepEqual(wholeDay.rotation, result.rotation);
});

test('48 UTC starts include 23:30, and working intervals use an exclusive upper endpoint', () => {
  const slots = week(request('2024-02-29', 31, profile(), profile('UTC', '23:31', '24:00')));
  assert.equal(slots.length, 48);
  assert.equal(slots[0].utc, '00:00');
  assert.equal(slots[47].utc, '23:30');
  assert.equal(slots[17].costs[0], 30);
  assert.equal(slots[18].costs[0], 0);
  assert.equal(slots[33].costs[0], 1);
  assert.equal(slots[34].costs[0], 31);
  assert.equal(slots[47].costs[1], 2);
  assert.equal(slots[47].locals[1].endDate, '2024-03-01');
  assert.equal(slots[47].locals[1].endTime, '00:01');
});

test('quarter-hour offsets, local date boundaries and arbitrary work minutes', () => {
  const slots = week(request('2026-01-01', 60,
    profile('Asia/Kathmandu', '09:07', '09:46'), profile('Pacific/Kiritimati'),
    profile('Pacific/Honolulu')));
  assert.equal(slots[7].locals[0].offset, '+05:45');
  assert.equal(slots[7].locals[0].time, '09:15');
  assert.equal(slots[7].costs[0], 29);
  assert.equal(slots[47].locals[1].date, '2026-01-02');
  assert.equal(slots[0].locals[2].date, '2025-12-31');
});

test('spring skip counts actual elapsed minutes across a missing hour', () => {
  const slot = week(request('2026-03-08', 90, profile('America/New_York', '01:00', '03:00')))[13];
  assert.deepEqual(slot.locals[0], {
    date: '2026-03-08', time: '01:30', offset: '-05:00',
    endDate: '2026-03-08', endTime: '04:00', endOffset: '-04:00'
  });
  assert.equal(slot.costs[0], 60);
});

test('fall fold counts both occurrences of 01:15–01:45 in New York', () => {
  const slot = week(request('2026-11-01', 120, profile('America/New_York', '01:15', '01:45')))[10];
  assert.equal(slot.locals[0].time, '01:00');
  assert.equal(slot.locals[0].endTime, '02:00');
  assert.equal(slot.locals[0].offset, '-04:00');
  assert.equal(slot.locals[0].endOffset, '-05:00');
  assert.equal(slot.costs[0], 60);
});

test('a 30-minute DST fold in Lord Howe is counted twice', () => {
  const slot = week(request('2026-04-04', 90, profile('Australia/Lord_Howe', '01:30', '02:00')))[29];
  assert.equal(slot.locals[0].offset, '+11:00');
  assert.equal(slot.locals[0].endOffset, '+10:30');
  assert.equal(slot.costs[0], 30);
});

test('a full skipped calendar day in Apia does not add elapsed minutes', () => {
  const slot = week(request('2011-12-30', 60, profile('Pacific/Apia', '00:00', '01:00')))[19];
  assert.equal(slot.locals[0].date, '2011-12-29');
  assert.equal(slot.locals[0].endDate, '2011-12-31');
  assert.equal(slot.costs[0], 30);
});

test('an entirely open calendar has zero cost and deterministic fixed ties', () => {
  const input = request('2099-12-31', 180, profile('Pacific/Kiritimati', '00:00', '24:00'));
  input.weeks = 2;
  const result = plan(input);
  assert.deepEqual(score(result.rotation), [0, 0, 0]);
  assert.equal(result.exact, true);
  assert.equal(result.dates[1], '2100-01-07');
  assert.equal(result.fixed.slots[0].utc, '00:00');
  assert.deepEqual(result.rotation, result.fixed);
});

test('invalid dates, duration, time zones, sparse arrays and overnight intervals are rejected', () => {
  assert.throws(() => plan(null), /request/);
  for (const start of ['1999-12-31', '2100-01-01', '2026-02-29', '2026-04-31', '2026-3-04', '', null]) {
    assert.throws(() => plan({ ...example(), start }), /date/);
  }
  for (const weeks of [0, 1.5, 13, '3', NaN, null]) {
    assert.throws(() => plan({ ...example(), weeks }), /Weeks/);
  }
  for (const duration of [0, 181, -3, 2.5, '30', Infinity]) {
    assert.throws(() => plan({ ...example(), duration }), /Duration/);
  }
  for (const people of [null, [], Array(1), Array(13).fill(profile()), [null],
    [{ ...profile(), name: ' ' }], [{ ...profile(), name: 'a\nb' }],
    [profile('Not/APlace')], [profile('+01:00')], [profile('UTC', '24:00', '24:00')],
    [profile('UTC', '18:00', '04:00')], [profile('UTC', '10:00', '10:00')],
    [profile('UTC', '8:45')], [profile('UTC', '00:01', '24:01')]]) {
    assert.throws(() => plan({ ...example(), people }));
  }
  for (const i of [-1, 0.5, 6, '1']) assert.throws(() => week(example(), i), /Week index/);
});

// A deliberately simple reference solver. It enumerates every path, even
// repeated cost vectors and dominated starts. It shares no optimization code.
function bruteForce(input) {
  const days = Array.from({ length: input.weeks }, (_, w) => week(input, w));
  let fixed = [Infinity], rotation = [Infinity];
  const totals = input.people.map(() => 0);
  function better(a, b) {
    return a[0] < b[0] || (a[0] === b[0] &&
      (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])));
  }
  function visit(w, first, same) {
    if (w === days.length) {
      const score = [Math.max(...totals), totals.reduce((a, b) => a + b, 0),
        totals.reduce((a, b) => a + b ** 2, 0)];
      if (better(score, rotation)) rotation = score;
      if (same && better(score, fixed)) fixed = score;
      return;
    }
    for (const { index, costs, allowed } of days[w]) {
      if (!allowed) continue;
      for (let i = 0; i < costs.length; i++) totals[i] += costs[i];
      visit(w + 1, w === 0 ? index : first, same && (w === 0 || first === index));
      for (let i = 0; i < costs.length; i++) totals[i] -= costs[i];
    }
  }
  visit(0, -1, true);
  return { fixed, rotation };
}

function toClock(t) {
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

test('all three objectives match exhaustive 48^3 enumeration on eight generated requests', () => {
  let state = 38123;
  function roll(limit) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % limit;
  }
  const zones = ['Europe/London', 'America/New_York', 'Asia/Kathmandu',
    'Australia/Lord_Howe', 'Pacific/Honolulu', 'Asia/Shanghai'];
  const dates = ['2026-03-01', '2026-03-22', '2026-10-25', '2026-09-27'];
  for (let trial = 0; trial < 8; trial++) {
    const people = zones.slice(0, 3 + roll(4)).map(zone => {
      const open = 60 + roll(900);
      const close = Math.min(1440, open + 15 + roll(670));
      return profile(zone, toClock(open), toClock(close));
    });
    const input = { start: dates[trial % 4], weeks: 3, duration: 1 + roll(180), people };
    const expected = bruteForce(input);
    const result = plan(input);
    assert.deepEqual(score(result.fixed), expected.fixed);
    assert.deepEqual(score(result.rotation), expected.rotation);
    assert.equal(result.lowerBound, expected.rotation[0]);
    assert.equal(result.gap, 0);
    checkSchedule(input, result.fixed);
    checkSchedule(input, result.rotation);
  }
});

test('guard-constrained schedules match exhaustive legal-path enumeration', () => {
  for (const duration of [15, 30, 55, 90, 120]) {
    const input = { ...example(), weeks: 3, duration };
    const result = plan(input);
    const expected = bruteForce(input);
    assert.deepEqual(score(result.fixed), expected.fixed);
    assert.deepEqual(score(result.rotation), expected.rotation);
    assert.equal(result.lowerBound, expected.rotation[0]);
  }
});

function shifts(n) {
  return Array.from({ length: n }, (_, i) => ({
    ...profile('UTC', toClock(i * 120), toClock((i + 1) * 120)), name: 'Shift ' + i
  }));
}

test('a capped frontier can certify the primary optimum with a tight group bound', () => {
  // Exactly one person is on duty each minute. For 12 two-hour meetings,
  // someone must carry at least (12 * 120 * 11) / 12 = 1320 minutes.
  const input = { start: '2026-01-01', weeks: 12, duration: 120, people: shifts(12) };
  const result = plan(input);
  assert.equal(result.method, 'bounded-search');
  assert.equal(result.lowerBound, 1320);
  assert.equal(result.rotation.max, 1320);
  assert.equal(result.exact, true);
  checkSchedule(input, result.rotation);
});

test('a positive bound gap is disclosed instead of claiming a proven optimum', () => {
  const input = { start: '2026-01-01', weeks: 10, duration: 77, people: shifts(11) };
  const result = plan(input);
  assert.equal(result.method, 'bounded-search');
  assert.equal(result.exact, false);
  assert.ok(result.gap > 0);
  assert.ok(result.lowerBound >= 700); // 770 minutes x at least 10 people / 11
  assert.equal(result.gap, result.rotation.max - result.lowerBound);
  assert.ok(result.rotation.max <= result.fixed.max);
  checkSchedule(input, result.rotation);
});
