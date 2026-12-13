'use strict';

// Run with node --test tests/export.test.cjs. No package installation needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { plan, example } = require('../src/engine.js');
const { ics, csv } = require('../src/export.js');

const sample = plan(example());

function calendar(text) {
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(text.replaceAll('\r\n', ''), /[\r\n]/);
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.match(text, /^VERSION:2\.0$/m);
  assert.match(text, /^PRODID:.+$/m);
  assert.doesNotMatch(text, /^(?:RRULE|ATTENDEE|ORGANIZER|METHOD|TZID)[:;]/m);
  return Array.from(text.matchAll(/BEGIN:VEVENT\r\n(.*?)\r\nEND:VEVENT/gs), ([, body]) => {
    const event = {};
    for (const line of body.split('\r\n')) {
      const [, name, value] = /^([A-Z]+):(.+)$/.exec(line);
      assert.equal(event[name], undefined, 'duplicate property ' + name);
      event[name] = value;
    }
    assert.ok(event.UID && event.SUMMARY);
    for (const name of ['DTSTART', 'DTEND', 'DTSTAMP']) {
      assert.match(event[name], /^\d{8}T\d{6}Z$/);
    }
    return event;
  });
}

function rows(text) {
  assert.equal(Buffer.from(text).subarray(0, 3).toString('hex'), 'efbbbf');
  assert.ok(text.endsWith('\r\n'));
  const [first, ...lines] = text.slice(1, -2).split('\r\n');
  const keys = first.split(',');
  return lines.map(line => {
    const fields = Array.from(line.matchAll(/"((?:[^"]|"")*)"(?=,|$)/g));
    assert.equal(fields.length, keys.length);
    assert.equal(fields.map(([quoted]) => quoted).join(','), line);
    return Object.fromEntries(keys.map((key, i) => [key, fields[i][1].replaceAll('""', '"')]));
  });
}

test('browser global and CommonJS produce the same downloads without any DOM or network', () => {
  const context = { Date: class extends Date {
    constructor(value) { super(value ?? '2028-03-01T00:00:00.999Z'); }
  } };
  vm.runInNewContext(readFileSync(require.resolve('../src/export.js'), 'utf8'), context);
  const expected = calendar(ics(sample)).map(event => ({ ...event, DTSTAMP: '20280301T000000Z' }));
  assert.deepEqual(calendar(context.FairhourExport.ics(sample)), expected);
  assert.equal(context.FairhourExport.csv(sample), csv(sample, 'rotation'));
});

test('each mode exports the selected UTC slots, stable identifiers and exact per-person totals', () => {
  const before = structuredClone(sample);
  const ids = new Set();
  for (const mode of ['fixed', 'rotation']) {
    const events = calendar(ics(sample, mode));
    const again = calendar(ics(structuredClone(sample), mode));
    assert.equal(events.length, sample.input.weeks);
    events.forEach((event, i) => {
      assert.equal(event.UID, again[i].UID);
      assert.ok(!ids.has(event.UID));
      ids.add(event.UID);
      const slot = sample[mode].slots[i];
      assert.equal(event.DTSTART, slot.date.replaceAll('-', '') + 'T' + slot.utc.replace(':', '') + '00Z');
    });
    const records = rows(csv(sample, mode));
    assert.equal(records.length, events.length * sample.input.people.length);
    const totals = sample.input.people.map(() => 0);
    for (const row of records) {
      const i = +row.person_id - 1;
      const event = events[+row.week - 1];
      assert.equal(row.mode, mode);
      assert.equal(row.name, sample.input.people[i].name);
      assert.equal(row.time_zone, sample.input.people[i].zone);
      assert.equal(row.start_utc.replace(/[:-]/g, ''), event.DTSTART);
      assert.equal(row.end_utc.replace(/[:-]/g, ''), event.DTEND);
      assert.equal(Date.parse(row.start_local), Date.parse(row.start_utc));
      assert.equal(Date.parse(row.end_local), Date.parse(row.end_utc));
      assert.equal(Date.parse(row.end_utc) - Date.parse(row.start_utc), sample.input.duration * 60000);
      assert.equal(+row.duration_minutes, sample.input.duration);
      totals[i] += +row.after_hours_minutes;
    }
    assert.deepEqual(totals, sample[mode].totals);
  }
  assert.deepEqual(sample, before);
});

test('a 75-minute call crosses New Year in UTC and starts on the next day in Nepal', () => {
  const result = plan({
    start: '2026-12-31', duration: 75, weeks: 1,
    people: [{ name: '袁', zone: 'Asia/Kathmandu', start: '05:15', end: '06:30' }]
  });
  const [event] = calendar(ics(result));
  assert.equal(event.DTSTART, '20261231T233000Z');
  assert.equal(event.DTEND, '20270101T004500Z');
  const [row] = rows(csv(result));
  assert.equal(row.start_local, '2027-01-01T05:15:00+05:45');
  assert.equal(row.end_local, '2027-01-01T06:30:00+05:45');
});

test('the repeated hour in New York has different start and end offsets', () => {
  const result = plan({
    start: '2026-11-01', weeks: 1, duration: 60,
    people: [
      { name: 'Anchor', zone: 'UTC', start: '05:30', end: '06:30' },
      { name: 'Night', zone: 'America/New_York', start: '00:00', end: '24:00' }
    ]
  });
  const [, night] = rows(csv(result));
  assert.equal(night.start_local, '2026-11-01T01:30:00-04:00');
  assert.equal(night.end_local, '2026-11-01T01:30:00-05:00');
  assert.equal(Date.parse(night.end_local) - Date.parse(night.start_local), 3600000);
});

test('CSV quotes Unicode labels and guards formula-like names. Calendar stays private.', () => {
  const names = ['小林,"设计"', '=1+2', '+1', '-2', '@abc', '＝1', '＋9', '－9', '＠x', '\u200b=2', 'x","=3'];
  const result = plan({
    start: '2026-12-31', duration: 180, weeks: 1,
    people: names.map(name => ({ name, zone: 'Asia/Shanghai', start: '00:00', end: '24:00' }))
  });
  const labels = rows(csv(result)).map(row => row.name);
  assert.deepEqual(labels, [names[0], ...names.slice(1, -1).map(name => "'" + name), names.at(-1)]);
  const text = ics(result);
  assert.doesNotMatch(text, /小林|Asia\/Shanghai|@abc|after_hours/i);
  const [event] = calendar(text);
  const copy = structuredClone(result);
  copy.input.people.reverse();
  assert.equal(calendar(ics(copy))[0].UID, event.UID);
  copy.input.people[0].name = 'Other team';
  assert.notEqual(calendar(ics(copy))[0].UID, event.UID);
});

test('unknown mode or missing plan fails explicitly', () => {
  for (const download of [ics, csv]) {
    assert.throws(() => download(sample, 'constructor'), /rotation or fixed/);
    assert.throws(() => download(null), /Fairhour\.plan/);
  }
});
