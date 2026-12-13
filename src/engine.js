/**
 * Fairhour | A meeting rotation with a checkable fairness bound.
 *
 * A recurring call at a convenient time for headquarters can place every
 * late night on the same colleague. Compare the best fixed UTC start with
 * a rotation, measured in actual meeting minutes outside each local window.
 *
 * All inputs and outputs are plain data. Dates identify UTC start days.
 * Local work hours repeat every calendar day, weekends included. Optional
 * guard hours are a hard limit for everyone, in their own local time. A
 * meeting may cross midnight or a clock change. No location or calendar
 * leaves this process. Time-zone rules come from the host's Intl database.
 *
 * @example
 * const request = Fairhour.example();
 * const result = Fairhour.plan(request);
 * console.log(result.fixed.max, result.rotation.max, result.lowerBound);
 * console.log(Fairhour.week(request, 1)[28].locals); // Week 2, 14:00 UTC
 */
(function () {
  'use strict';

  const DAY = 86400000;
  const MINUTE = 60000;
  const STEP = 30;
  const COUNT = 48;
  const LAST_START = (COUNT - 1) * STEP;
  const pad = value => String(value).padStart(2, '0');
  const clock = minutes => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
  const sum = numbers => numbers.reduce((a, b) => a + b, 0);

  /** A six-week example spanning the US and UK spring clock changes. */
  function example() {
    return {
      start: '2026-03-03', weeks: 6, duration: 30,
      guard: { start: '07:00', end: '21:00' },
      people: [
        { name: 'New York', zone: 'America/New_York', start: '09:00', end: '17:00' },
        { name: 'London', zone: 'Europe/London', start: '09:00', end: '17:00' },
        { name: 'Bengaluru', zone: 'Asia/Kolkata', start: '09:00', end: '17:00' }
      ]
    };
  }

  function integer(value, label, low, high) {
    if (!Number.isInteger(value) || value < low || value > high) {
      throw new RangeError(label + ' must be an integer from ' + low + ' to ' + high + '.');
    }
    return value;
  }

  function parseClock(value, label, allowMidnight) {
    if (allowMidnight && value === '24:00') return 1440;
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new RangeError(label + ' must use 24-hour HH:mm.');
    }
    return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  }

  function makeFormatter(zone, label) {
    if (typeof zone !== 'string' || !/^[a-z][a-z0-9_+./-]{0,99}$/i.test(zone)) {
      throw new RangeError(label + ' needs a named IANA time zone, e.g. Asia/Tokyo.');
    }
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    } catch (error) {
      throw new RangeError(label + ' has an unsupported time zone: ' + zone + '.');
    }
  }

  /** Validate eagerly. Never coerce an empty field to zero or silently roll a date. */
  function prepare(request) {
    if (!request || typeof request !== 'object') throw new TypeError('A meeting request is required.');
    const { start, people } = request;
    const weeks = integer(request.weeks, 'Weeks', 1, 12);
    const duration = integer(request.duration, 'Duration in minutes', 1, 180);
    if (typeof start !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(start)) {
      throw new RangeError('Choose a UTC date from 2000 to 2099 in YYYY-MM-DD format.');
    }
    const epoch = Date.parse(start + 'T00:00:00Z');
    if (!Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 10) !== start) {
      throw new RangeError('The UTC start date does not exist.');
    }
    if (!Array.isArray(people) || people.length < 1 || people.length > 12) {
      throw new RangeError('Provide 1 to 12 people.');
    }
    const members = Array.from(people, (person, i) => {
      const label = 'Person ' + (i + 1);
      if (!person || typeof person.name !== 'string' || !person.name.trim() ||
          person.name.trim().length > 64 || /[\u0000-\u001f\u007f]/.test(person.name)) {
        throw new TypeError(label + ' needs a name of 1 to 64 characters.');
      }
      const open = parseClock(person.start, label + ' start', false);
      const close = parseClock(person.end, label + ' end', true);
      if (open >= close) throw new RangeError(label + ' must end work after starting on the same day.');
      const profile = {
        name: person.name.trim(), zone: person.zone, start: person.start, end: person.end
      };
      return { profile, open, close, formatter: makeFormatter(person.zone, label) };
    });
    const input = { start, weeks, duration, people: members.map(member => member.profile) };
    let guard = null;
    if (request.guard != null) {
      const { start, end } = request.guard;
      const open = parseClock(start, 'Guard start', false);
      const close = parseClock(end, 'Guard end', true);
      if (open >= close) throw new RangeError('Guard hours must end after starting on the same day.');
      guard = { open, close };
      input.guard = { start, end };
    }
    return { input, members, epoch, guard };
  }

  /**
   * Project one UTC instant into a civil day and an offset, including date
   * changes on either side of the international date line. The local clock
   * is never parsed back as a zone-less instant, which would lose DST folds.
   */
  function localInstant(formatter, ms) {
    const fields = {};
    for (const part of formatter.formatToParts(ms)) {
      if (part.type !== 'literal') fields[part.type] = Number(part.value);
    }
    const { year, month, day, minute } = fields;
    const hour = fields.hour % 24;
    const civil = Date.UTC(year, month - 1, day, hour, minute);
    const shift = (civil - ms) / MINUTE;
    return {
      date: year + '-' + pad(month) + '-' + pad(day),
      time: pad(hour) + ':' + pad(minute),
      offset: (shift < 0 ? '-' : '+') + clock(Math.abs(shift))
    };
  }

  /**
   * Build a prefix count for the actual UTC minute grid. Looking at both
   * endpoints alone fails when local times repeat or a clock skips an hour.
   * Each query [start, end) is then one subtraction, even at a DST change.
   */
  function minuteCounts(member, midnight, duration, guard) {
    const { open, close, profile } = member;
    const counts = new Uint16Array(LAST_START + duration + 1);
    const blocked = new Uint16Array(counts.length);
    if (open === 0 && close === 1440 && !guard) return { counts, blocked };
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: profile.zone, hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23', numberingSystem: 'latn'
    });
    for (let minute = 0; minute < counts.length - 1; minute++) {
      const parts = formatter.formatToParts(midnight + minute * MINUTE);
      let value = 0;
      for (const part of parts) {
        if (part.type === 'hour') value += (Number(part.value) % 24) * 60;
        if (part.type === 'minute') value += Number(part.value);
      }
      counts[minute + 1] = counts[minute] + (value < open || value >= close ? 1 : 0);
      if (guard) {
        const outside = value < guard.open || value >= guard.close;
        blocked[minute + 1] = blocked[minute] + (outside ? 1 : 0);
      }
    }
    return { counts, blocked };
  }

  function buildDay(model, weekIndex) {
    const midnight = model.epoch + weekIndex * 7 * DAY;
    const date = new Date(midnight).toISOString().slice(0, 10);
    const duration = model.input.duration;
    const day = Array.from({ length: COUNT }, (_, index) => ({
      date, utc: clock(index * STEP), index, allowed: true, costs: [], locals: []
    }));
    for (const member of model.members) {
      const { counts, blocked } = minuteCounts(member, midnight, duration, model.guard);
      const labels = new Map();
      function label(minute) {
        if (!labels.has(minute)) {
          labels.set(minute, localInstant(member.formatter, midnight + minute * MINUTE));
        }
        return labels.get(minute);
      }
      for (const slot of day) {
        const from = slot.index * STEP;
        const to = from + duration;
        const a = label(from), b = label(to);
        slot.costs.push(counts[to] - counts[from]);
        if (blocked[to] !== blocked[from]) slot.allowed = false;
        slot.locals.push({
          date: a.date, time: a.time, offset: a.offset,
          endDate: b.date, endTime: b.time, endOffset: b.offset
        });
      }
    }
    return day;
  }

  /**
   * Enumerate every candidate on one UTC date, in half-hour order.
   * allowed is true if every minute is inside each person's guard hours.
   * Disallowed slots are still available for inspection here.
   * locals[i] and costs[i] describe input.people[i]. Costs are minutes.
   * @param {object} request See plan().
   * @param {number} [weekIndex=0] Zero-based week in this request.
   * @returns {Array<object>} 48 slots with local start and end labels.
   * @example Fairhour.week(Fairhour.example())[47].utc // '23:30'
   */
  function week(request, weekIndex = 0) {
    const model = prepare(request);
    integer(weekIndex, 'Week index', 0, model.input.weeks - 1);
    return buildDay(model, weekIndex);
  }

  function measure(slots) {
    const totals = slots[0].costs.map(() => 0);
    for (const slot of slots) {
      for (let i = 0; i < totals.length; i++) totals[i] += slot.costs[i];
    }
    return { slots, totals, max: Math.max(...totals), total: sum(totals),
      squares: totals.reduce((s, v) => s + v * v, 0) };
  }

  // Lexicographic: protect the most burdened person, then reduce total
  // after-hours time, then prefer a more even split at the same total.
  function compare(a, b) {
    return a.max - b.max || a.total - b.total || a.squares - b.squares;
  }

  function fixedSchedule(days) {
    let best;
    for (let index = 0; index < COUNT; index++) {
      if (!days.every(day => day[index].allowed)) continue;
      const candidate = measure(days.map(day => day[index]));
      if (!best || compare(candidate, best) < 0) best = candidate;
    }
    if (!best) {
      throw new RangeError('Each week has options, but no fixed UTC start fits every week. ' +
        'Widen the local guard hours, shorten the meeting or choose fewer weeks.');
    }
    return best;
  }

  // A weekly vector that is no cheaper for anyone can always be replaced.
  // Equal vectors keep the earliest UTC start. This reduction is only valid
  // for the rotation: the fixed baseline above evaluates all 48 starts.
  function frontier(day) {
    return day.filter(slot => !day.some(other =>
      other !== slot && other.costs.every((cost, i) => cost <= slot.costs[i]) &&
      (other.index < slot.index || other.costs.some((cost, i) => cost < slot.costs[i]))
    ));
  }

  function gcd(a, b) {
    while (b) [a, b] = [b, a % b];
    return a;
  }

  /**
   * Lower-bound certificate. For each non-empty subset of people, sum
   * the least possible group cost on each remaining date. Someone in the
   * subset must carry at least the average. Because totals lie on a minute
   * lattice, round that average up to the next attainable multiple.
   * With at most 12 people there are at most 4095 subsets.
   */
  function bounds(choices, n) {
    const size = 1 << n;
    const suffix = Array.from({ length: choices.length + 1 }, () => new Int32Array(size));
    const count = new Uint8Array(size);
    const index = new Uint8Array(size);
    const costs = new Int32Array(size);
    let unit = 0;
    for (let mask = 1; mask < size; mask++) {
      count[mask] = count[mask & (mask - 1)] + 1;
      index[mask] = 31 - Math.clz32(mask & -mask);
    }
    for (let w = choices.length - 1; w >= 0; w--) {
      const row = suffix[w];
      row.fill(1e8, 1);
      for (const slot of choices[w]) {
        for (const cost of slot.costs) unit = gcd(unit, cost);
        for (let mask = 1; mask < size; mask++) {
          costs[mask] = costs[mask & (mask - 1)] + slot.costs[index[mask]];
          if (costs[mask] < row[mask]) row[mask] = costs[mask];
        }
      }
      for (let mask = 1; mask < size; mask++) row[mask] += suffix[w + 1][mask];
    }
    const step = unit || 1;
    let lower = 0;
    for (let mask = 1; mask < size; mask++) {
      lower = Math.max(lower, step * Math.ceil(suffix[0][mask] / (count[mask] * step)));
    }
    return { lower, suffix, step };
  }

  /** Retain a feasible upper bound, using a patched schedule if any weeks are pinned. */
  function seed(choices, fixed) {
    let slots = [];
    for (const day of choices) {
      let next;
      for (const option of day) {
        const candidate = measure(slots.concat(option));
        if (!next || compare(candidate, next) < 0) next = candidate;
      }
      slots = next.slots;
    }
    let best = measure(slots);
    if (compare(fixed, best) <= 0) best = fixed;
    // Exchange one week at a time to sharpen the pruning threshold.
    for (let pass = 0; pass < 3; pass++) {
      const before = best;
      for (let w = 0; w < choices.length; w++) {
        for (const option of choices[w]) {
          const trial = best.slots.slice();
          trial[w] = option;
          const candidate = measure(trial);
          if (compare(candidate, best) < 0) best = candidate;
        }
      }
      if (best === before) break;
    }
    return best;
  }

  /**
   * Dynamic programming over cumulative person-minute vectors. Two prefixes
   * with identical totals have identical possible futures. A discarded state
   * cannot improve the incumbent if even its optimistic maximum is higher.
   *
   * High-dimensional inputs can grow exponentially. Cap the active frontier
   * and retain the smallest lower bound of every evicted branch. A zero
   * primary gap certifies optimal maximum burden even if trimming occurred.
   * Secondary tie-breaks are guaranteed only without trimming.
   */
  function rotate(days, fixed) {
    const choices = days.map(day => frontier(day.filter(slot => slot.allowed)));
    const n = fixed.totals.length;
    const { lower, suffix, step } = bounds(choices, n);
    let best = seed(choices, fixed);
    let states = [{ totals: Array(n).fill(0), slots: [] }];
    let omitted = Infinity;
    for (let w = 0; w < choices.length; w++) {
      const next = new Map();
      const last = w === choices.length - 1;
      const rest = suffix[w + 1];
      const teamMin = rest[rest.length - 1];
      for (const state of states) {
        for (const option of choices[w]) {
          const totals = new Array(n);
          let max = 0, total = 0, squares = 0, floor = lower;
          for (let i = 0; i < n; i++) {
            const value = state.totals[i] + option.costs[i];
            totals[i] = value;
            total += value;
            squares += value * value;
            max = Math.max(max, value);
            floor = Math.max(floor, value + rest[1 << i]);
          }
          floor = Math.max(floor, step * Math.ceil((total + teamMin) / (n * step)));
          if (floor > best.max || (floor === best.max && total + teamMin > best.total)) continue;
          if (last) {
            const score = { max, total, squares };
            if (compare(score, best) < 0) {
              best = { ...score, totals, slots: state.slots.concat(option) };
            }
          } else {
            const key = totals.join(',');
            if (!next.has(key)) next.set(key, {
              totals, slots: state.slots.concat(option), max, total, squares, floor
            });
          }
        }
      }
      if (last) break;
      states = Array.from(next.values());
      const limit = Math.min(2400, Math.floor(24000 / choices[w + 1].length));
      if (states.length > limit) {
        states.sort((a, b) => a.floor - b.floor || compare(a, b));
        omitted = Math.min(omitted, states[limit].floor);
        states.length = limit;
      }
    }
    const lowerBound = Math.min(best.max, omitted);
    const gap = best.max - lowerBound;
    return { rotation: best, lowerBound, gap, exact: gap === 0,
      method: omitted === Infinity ? 'dynamic-programming' : 'bounded-search' };
  }

  /**
   * Compare a fixed UTC recurrence to a weekly rotation on the same dates.
   * @param {object} request A plain object. The input is never mutated.
   * @param {string} request.start First UTC day (YYYY-MM-DD, 2000-2099).
   * @param {number} request.weeks 1 to 12 meetings, seven UTC days apart.
   * @param {number} request.duration Elapsed minutes per meeting, 1 to 180.
   * @param {Array<object>} request.people 1 to 12 entries, each with name,
   *   IANA zone, local start and end in HH:mm. End may also be 24:00.
   * @param {object} [request.guard] Optional hard local window {start, end}
   *   in the same format. Every elapsed minute must lie in [start, end)
   *   for every member. Omit it to permit all UTC starts.
   * @throws {RangeError} If there is no common fixed UTC time to compare.
   * @returns {object} input, dates, fixed, rotation, lowerBound, gap, exact,
   *   method. Each plan has slots, per-person totals, max, total and squares.
   *   The optimum worst burden lies in [lowerBound, rotation.max] minutes.
   *   exact applies to that objective. Fixed UTC search is always exhaustive.
   * @example
   * const r = Fairhour.plan(Fairhour.example());
   * console.log(r.rotation.slots.map(slot => [slot.date, slot.utc]));
   */
  function plan(request) {
    const model = prepare(request);
    const days = Array.from({ length: model.input.weeks }, (_, w) => buildDay(model, w));
    return solveDays(model.input, days);
  }

  function solveDays(input, days) {
    for (const day of days) {
      if (!day.some(slot => slot.allowed)) {
        throw new RangeError('No 30-minute-grid start fits all local guard hours on ' +
          day[0].date + ' UTC. Widen the guard hours or shorten the meeting.');
      }
    }
    const fixed = fixedSchedule(days);
    return { input, pins: Array(days.length).fill(null), dates: days.map(day => day[0].date),
      fixed, ...rotate(days, fixed) };
  }

  /**
   * Replan a series after one or more dates become commitments.
   * Cache the 48 local start options on each date. The fixed reference stays
   * unpinned so an organizer can see the cost of keeping a promised start.
   * A failed edit leaves the previous set of pins intact.
   *
   * @example
   * const session = new Fairhour.RotationSession(Fairhour.example());
   * const initial = session.current();
   * const time = initial.fixed.slots[1].index;
   * const changed = session.pin(1, time);
   * const restored = session.release(1);
   */
  class RotationSession {
    #days;
    #initial;
    #plan;

    constructor(request) {
      const model = prepare(request);
      this.#days = Array.from({ length: model.input.weeks }, (_, w) => buildDay(model, w));
      this.#initial = solveDays(model.input, this.#days);
      this.#plan = this.#initial;
    }

    /** Current report and day arrays are read-only views. */
    current() { return this.#plan; }

    day(w) {
      integer(w, 'Week index', 0, this.#days.length - 1);
      return this.#days[w];
    }

    #slot(w, index) {
      integer(index, 'Half-hour index', 0, COUNT - 1);
      const slot = this.day(w)[index];
      if (!slot.allowed) throw new RangeError('That start is outside the team’s personal time limits.');
      return slot;
    }

    /** Cost if only this week moves. Other dates are held exactly as planned. */
    preview(w, index) {
      const replacement = this.#slot(w, index);
      const trial = this.#plan.rotation.slots.slice();
      trial[w] = replacement;
      return measure(trial);
    }

    /** Confirm a UTC half-hour start and optimize the remaining weeks. */
    pin(w, index) {
      this.#slot(w, index);
      const pins = this.#plan.pins.slice();
      pins[w] = index;
      return this.#replan(pins);
    }

    release(w) {
      this.day(w);
      const pins = this.#plan.pins.slice();
      pins[w] = null;
      return this.#replan(pins);
    }

    clear() {
      this.#plan = this.#initial;
      return this.current();
    }

    #replan(pins) {
      if (pins.every(x => x == null)) return this.clear();
      const { input, dates, fixed } = this.#initial;
      const days = this.#days.map((day, w) => pins[w] == null ? day : [day[pins[w]]]);
      // A fixed baseline may violate a promise. Seed only with valid slots.
      const patched = slots => measure(slots.map((slot, w) =>
        pins[w] == null ? slot : this.#days[w][pins[w]]));
      const references = [fixed, this.#plan.rotation, this.#initial.rotation];
      const valid = references.map(plan => patched(plan.slots)).sort(compare)[0];
      this.#plan = { input, dates, fixed, pins, ...rotate(days, valid) };
      return this.current();
    }
  }

  /** Text rendering of the same comparison for a console or captured sandbox log. */
  function demo() {
    const result = plan(example());
    const { input, fixed, rotation, lowerBound, gap } = result;
    const lines = [
      'FAIRHOUR | Outside local working hours, in minutes',
      'Each # = 30 minutes. Best fixed UTC start: ' + fixed.slots[0].utc,
      'Person          Fixed         Rotation'
    ];
    const bar = value => ('#'.repeat(value / 30).padEnd(6) + ' ' + String(value).padStart(3));
    input.people.forEach((p, i) => {
      lines.push(p.name.padEnd(16) + bar(fixed.totals[i]) + '    ' + bar(rotation.totals[i]));
    });
    lines.push('Worst burden: ' + fixed.max + ' -> ' + rotation.max +
      ' min | lower bound ' + lowerBound + ' | gap ' + gap);
    lines.push('UTC date    UTC    ' + input.people.map(p => p.name.padEnd(15)).join(''));
    for (const slot of rotation.slots) {
      const times = slot.locals.map(t => (t.time + ' ' + t.offset).padEnd(15)).join('');
      lines.push(slot.date + '  ' + slot.utc + '  ' + times);
    }
    console.log(lines.join('\n'));
  }

  const Fairhour = Object.freeze({ plan, week, example, demo, RotationSession });
  if (typeof module !== 'undefined' && module) module.exports = Fairhour;
  if (typeof globalThis !== 'undefined') globalThis.Fairhour = Fairhour;
  if (typeof document === 'undefined') demo();
})();
