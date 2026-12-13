'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const from = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = ['src/engine.js', 'src/export.js', 'app.js'].map(from).join('\n');

test('submission runs without browser, file system, network or external modules', () => {
  const lines = [];
  const isolated = { console: { log: line => lines.push(line) } };
  vm.runInNewContext(code, isolated, {timeout: 4000});
  assert.match(lines.join(''), /180 -> 90 min/);
  assert.equal(typeof isolated.FairhourExport.ics, 'function');
});

test('independent enumeration of feasible cost vectors in the browser example', () => {
  const request = {
    start: '2027-03-09', weeks: 6, duration: 30, guard: { start:'07:00', end:'21:00' },
    people: ['America/Los_Angeles', 'Europe/London', 'Europe/Warsaw'].map(zone =>
      ({name: zone, zone, start:'09:00', end:'17:00'}))
  };
  const planner = require('../src/engine.js');
  const result = planner.plan(request);
  assert.deepEqual(result.fixed.totals, [180, 0, 90]);
  assert.deepEqual(result.rotation.totals, [90, 30, 90]);
  const byWeek = result.dates.map((_, week) => {
    const allowed = planner.week(request,week).filter(s => s.allowed);
    return [...new Set(allowed.map(s => JSON.stringify(s.costs)))].map(s => JSON.parse(s));
  });
  // Exhaust the Cartesian product after merging indistinguishable weekly costs.
  let minimum = Infinity;
  function visit(i, a, b, c) {
    if (i === byWeek.length) minimum = Math.min(minimum, Math.max(a,b,c));
    else for (const [x,y,z] of byWeek[i]) visit(i+1,a+x,b+y,c+z);
  }
  visit(0,0,0,0);
  assert.equal(result.lowerBound, minimum);
  assert.equal(result.rotation.max, minimum);
  assert.equal(result.rotation.total, 210);
  assert.equal(result.gap, 0);
});
