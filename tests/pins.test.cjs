'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RotationSession, example } = require('../src/engine.js');
const { ics, csv } = require('../src/export.js');

function make() {
  const q = example();
  q.start = '2027-03-09';
  q.people[0] = { ...q.people[0], name: 'San Francisco', zone: 'America/Los_Angeles' };
  q.people[2] = { ...q.people[2], name: 'Warsaw', zone: 'Europe/Warsaw' };
  return new RotationSession(q);
}

test('a 15:00 promise on March 16 can be offset on March 30', () => {
  const s = make();
  const first = s.current();
  assert.equal(s.preview(1, 30).max, 120);
  assert.deepEqual(s.current(), first);
  const r = s.pin(1, 30);
  assert.equal(r.rotation.max, 90);
  assert.equal(r.rotation.total, 240);
  assert.equal(r.rotation.slots[1].utc, '15:00');
  assert.equal(r.rotation.slots[3].utc, '16:00');
  assert.equal(r.gap, 0);
  assert.deepEqual(r.fixed, first.fixed);
  assert.deepEqual(s.release(1), first);
});

test('pinning a dominated time is binding even when every colleague is worse off', () => {
  const q = example();
  q.people = [{name:'A', zone:'UTC', start:'08:00',end:'16:00'}];
  const s = new RotationSession(q);
  assert.equal(s.current().rotation.max, 0);
  const r = s.pin(1, 40);
  assert.equal(r.rotation.slots[1].utc,'20:00');
  assert.equal(r.rotation.max,30);
  assert.equal(r.lowerBound,30);
  assert.equal(r.fixed.max,0);
});

test('out-of-bounds, protected and malformed pins do not discard existing promises', () => {
  const s = make();
  const ok = s.pin(1, 30);
  for (const [w, i] of [[1,0],[2,48],[6,31],[-1,32],[1,3.5],[1,null]]) {
    assert.throws(() => s.pin(w, i), RangeError);
    assert.deepEqual(s.current(), ok);
  }
  assert.throws(() => s.release(7), RangeError);
});

test('pins survive additional edits and both export formats reflect the selected plan', () => {
  const s = make();
  const original = s.current();
  s.pin(1, 28);
  s.pin(3, 30);
  const p = s.pin(1, 29);
  assert.equal(p.pins[3],30);
  assert.equal(p.rotation.slots[3].index,30);
  assert.match(ics(p), /DTSTART:20270316T143000Z/);
  assert.match(csv(p), /2027-03-16T14:30:00Z/);
  assert.equal(csv(p, 'fixed'),csv(original, 'fixed'));
  assert.equal(s.release(1).rotation.slots[3].index,30);
  assert.deepEqual(s.clear(), original);
});

test('every protected start in the first three weeks agrees with exhaustive constrained search', () => {
  const q = example();
  q.weeks = 3;
  q.start = '2027-03-09';
  q.duration = 45;
  q.people[1].end = '12:15';
  const s = new RotationSession(q);
  const possible = [0,1,2].map(w => s.day(w).filter(x => x.allowed));
  for (let week = 0; week < 3; ++week) for (const slot of possible[week]) {
    s.clear();
    const got = s.pin(week,slot.index);
    const options = possible.map((v,i) => week === i ? [slot] : v);
    let best = [Infinity,Infinity,Infinity];
    for (const a of options[0]) for (const b of options[1]) for (const c of options[2]) {
      const totals = a.costs.map((x,i) => x + b.costs[i] + c.costs[i]);
      const trial = [Math.max(...totals),totals.reduce((v,x)=>v+x,0),totals.reduce((v,x)=>v+x*x,0)];
      if ((trial[0]-best[0] || trial[1]-best[1] || trial[2]-best[2]) < 0) best = trial;
    }
    assert.deepEqual([got.rotation.max,got.rotation.total,got.rotation.squares], best);
    assert.equal(got.lowerBound,best[0]);
    assert.equal(got.rotation.slots[week].index,slot.index);
  }
});
