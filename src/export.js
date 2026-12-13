/**
 * Fairhour downloads. Both functions return text and use the exact slots
 * selected by Fairhour.plan(). No calendar permissions or network required.
 */
(function () {
  'use strict';

  const CRLF = '\r\n';
  const iso = date => date.toISOString().slice(0, 19) + 'Z';
  const compact = utc => utc.replace(/[-:]/g, '');

  function meetings(plan, mode) {
    if (mode !== 'rotation' && mode !== 'fixed') {
      throw new RangeError('Choose rotation or fixed.');
    }
    const input = plan?.input;
    const slots = plan?.[mode]?.slots;
    if (!Array.isArray(slots) || !slots.length || input?.weeks !== slots.length ||
        !Array.isArray(input.people) || !input.people.length ||
        !Number.isInteger(input.duration) || input.duration < 1 || input.duration > 180) {
      throw new TypeError('A result from Fairhour.plan() is required.');
    }
    return slots.map((slot, i) => {
      const start = Date.parse(slot.date + 'T' + slot.utc + ':00Z');
      return {
        week: i + 1, slot,
        from: iso(new Date(start)),
        to: iso(new Date(start + input.duration * 60000))
      };
    });
  }

  // Distinguish teams that meet at the same instant, even when their member
  // order changes. This short fingerprint is for identity, not encryption.
  function teamId(people) {
    const members = people.map(p => JSON.stringify([p.name, p.zone])).sort();
    const key = JSON.stringify(members);
    let hash = 14695981039346656037n;
    for (let i = 0; i < key.length; i++) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(key.charCodeAt(i))) * 1099511628211n);
    }
    return hash.toString(16).padStart(16, '0');
  }

  /**
   * Importable iCalendar file. Each meeting has its own UTC start and end.
   * No recurrence rule, invitations, names, working hours or burden scores.
   * All properties use bounded ASCII values, under 75 octets per line.
   */
  function ics(plan, mode = 'rotation') {
    const events = meetings(plan, mode);
    const { people, duration } = plan.input;
    const team = teamId(people);
    const stamp = compact(iso(new Date()));
    const title = mode === 'rotation' ? 'Rotation' : 'Fixed UTC';
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'PRODID:-//Fairhour//Meeting planner//EN', 'CALSCALE:GREGORIAN'
    ];
    for (const { week, from, to } of events) {
      const start = compact(from);
      lines.push(
        'BEGIN:VEVENT',
        'UID:fairhour-' + team + '-' + mode + '-' + start + '-' + duration,
        'DTSTAMP:' + stamp,
        'DTSTART:' + start,
        'DTEND:' + compact(to),
        'SUMMARY:Fairhour - ' + title + ' (week ' + week + ' of ' + events.length + ')',
        'END:VEVENT'
      );
    }
    return lines.concat('END:VCALENDAR', '').join(CRLF);
  }

  // CSV quoting protects embedded delimiters and quotes. Also mark formula-
  // like labels as text, including full-width prefixes and invisible padding.
  function cell(value) {
    const text = String(value);
    const prefix = /^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u.test(text) ? "'" : '';
    return '"' + prefix + text.replace(/"/g, '""') + '"';
  }

  /**
   * UTF-8 CSV with a BOM for spreadsheet import. One row per person per
   * meeting. Local timestamps carry both dates and their own UTC offsets,
   * including when a clock change happens during a call.
   */
  function csv(plan, mode = 'rotation') {
    const events = meetings(plan, mode);
    const { people, duration } = plan.input;
    const rows = [
      'mode,week,person_id,name,time_zone,start_utc,end_utc,start_local,end_local,duration_minutes,after_hours_minutes'
    ];
    for (const { week, from, to, slot } of events) {
      people.forEach((person, i) => {
        const local = slot.locals[i];
        rows.push([
          mode, week, i + 1, person.name, person.zone, from, to,
          local.date + 'T' + local.time + ':00' + local.offset,
          local.endDate + 'T' + local.endTime + ':00' + local.endOffset,
          duration, slot.costs[i]
        ].map(cell).join(','));
      });
    }
    return '\uFEFF' + rows.join(CRLF) + CRLF;
  }

  const FairhourExport = Object.freeze({ ics, csv });
  if (typeof module !== 'undefined' && module) module.exports = FairhourExport;
  if (typeof globalThis !== 'undefined') globalThis.FairhourExport = FairhourExport;
})();
