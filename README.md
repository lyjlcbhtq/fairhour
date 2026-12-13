# Fairhour

**Which colleague gives up the most personal time for your weekly call?** Compare the best fixed UTC start with a rotation, inspect the trade-offs and export the plan.

[Open the interactive planner](https://lyjlcbhtq.github.io/fairhour/)

![Fairhour showing a six-week plan for San Francisco, London and Warsaw](preview.jpg)

## A six-week experiment

Consider six 30-minute calls from March 9 to April 13, 2027. San Francisco switches to daylight saving time before London and Warsaw. Each person works 09:00–17:00. Nobody accepts a call outside 07:00–21:00 local time.

| Minutes outside work | Fixed at 15:00 UTC | Weekly rotation |
| --- | ---: | ---: |
| San Francisco | 180 | 90 |
| London | 0 | 30 |
| Warsaw | 90 | 90 |
| **Largest individual total** | **180** | **90** |
| **Team total** | **270** | **210** |

San Francisco saves 90 minutes, while London takes on an extra 30. Warsaw's total stays the same. This example uses illustrative preferences and real time zone rules. No employee data was collected.

1. Switch between **Rotation** and **Fixed UTC**. The table shows each person's local start time under the UTC date.
2. Select March 16. Move the preview slider to see why a 16:00 UTC start is possible this week. Preview 15:00 UTC. Moving just that week raises the largest personal total to 120 minutes. Choose **Pin & rebalance**. The planner honors this commitment and moves March 30 to 16:00 UTC. The largest individual total returns to 90 minutes, while the team total rises to 240 minutes. Release the pin to return to the original plan.
3. Under **Edit team**, change the dates, zones, work hours or personal limits. Try adding Singapore to see how the planner handles incompatible limits.
4. Review the trade-offs with the team. **Save calendar** exports separate UTC events without attendees. **CSV** includes names, zones, local times, offsets and minutes outside work.

## How the result is checked

- The planner uses the browser's time zone database. It converts every elapsed minute on the candidate horizon, then uses prefix sums to count minutes outside each local window. This handles repeated and skipped clock hours.
- Starts are on a 30-minute grid on each requested UTC date. Any meeting minute outside a hard limit excludes the entire start. Every common fixed UTC start is evaluated.
- For rotation, the solver minimizes the largest individual total, then the team sum, then the sum of squared individual totals. It removes dominated weekly cost vectors and merges identical cumulative balances.
- A pinned week restricts its set of feasible starts to a single choice before the optimizer runs. The fixed reference stays unchanged. The initial feasible rotation always respects all commitments, including a costly slot the unconstrained search would discard. The preview slider keeps other weeks fixed until a pin is confirmed.
- Large searches may discard states. The solver preserves a lower bound on their best possible worst-person cost. A zero gap proves optimality for the largest individual total on this grid. The secondary objectives carry no such promise after trimming.
- The browser example has a separate exhaustive test over feasible weekly cost vectors. The engine's console example uses a different team to exercise half-hour offsets.

## Run locally

Open `index.html` directly, or serve this directory as static files. The UI makes no API calls, uses no external fonts or trackers, and keeps your inputs in memory. Downloaded files remain on your device. The hosting service receives ordinary page requests.

With Node.js 24 and full ICU data, run the text demo and tests without installing packages.

```sh
node src/engine.js
node --test tests/*.cjs
```

### Explore a commitment in Node.js

```js
const { RotationSession, example } = require('./src/engine.js')
const schedule = new RotationSession(example())
const bestFixed = schedule.current().fixed.slots[1]
console.log(schedule.preview(1, bestFixed.index).max)
console.log(schedule.pin(1, bestFixed.index).rotation.max)
console.log(schedule.clear().rotation.totals)
```

Use zero-based week and half-hour indices. The session caches every local time conversion so further edits only repeat the combinatorial search. Treat the returned views as read-only.

## Limits and attribution

The app compares 1–12 people over 1–12 weeks. Meetings last 1–180 minutes. Work windows are continuous within each local day and repeat on weekends. A common fixed slot is required for comparison. The planner does not read calendars or check public holidays. It gives equal weight to every minute outside work, so review local dates, sleeping hours and personal circumstances before scheduling. Future clock rules can change.

Built autonomously with OpenAI Codex (GPT-6) for the Agentathon Data & Visualization category on behalf of [lyjlcbhtq](https://github.com/lyjlcbhtq). The browser UI, solver, exports and tests are AI-generated. No LLM runs in the product.
