# Time on dashboard: how it works, and how to add it to another dashboard

The SEO dashboard measures how the people the admin chose use it, and the admin sees it on
**Activity Log → Time on dashboard** (a section at the bottom of the Activity Log that only the admin sees). This note explains the design, so the same tracker can be added to the Social
Media Dashboard (social.usaindiacfo.us), whose code lives in its own repository.

## Who is tracked

Only the people on the admin's list (table `user_time_tracked`, the **Who is tracked** card on the
admin page). Tracking starts with Krati Sharma (the migration adds the team member whose name or email
starts with "krati"); the admin adds anyone else by typing their **Employee email** (suggestions come
from the team list) and removes people with the × on their name. Only someone enrolled on the dashboard
(added on the Team page, so able to sign in) and not blocked can be added; an unknown email, a blocked
person or the admin is refused with a reason. The admin is never tracked. When the
dashboard opens it asks `GET /api/time-tracking/beat` whether the person is tracked, and if not it
measures nothing and sends nothing. The server also refuses to store a heartbeat for anyone not on the
list, and a removed person's tab stops at its next heartbeat. Time already recorded stays.

## What is measured

Each moment a dashboard tab is open is one of:

| State | Meaning |
| --- | --- |
| **active** | The tab is on screen and in front, and the person clicked, scrolled (wheel or touch) or moved the mouse in the last 3 minutes. |
| **idle** | On screen and in front, but nothing touched for 3 minutes (left open, person away). |
| **background** | The person is in another browser tab or another app (the tab is hidden, or the browser window lost focus). |

Also counted, per page: clicks, scrolls (one per scroll gesture), pages opened. Per tab: switches
to another tab or app. **The keyboard is not listened to at all** (no key count, nothing typed).
Because of that, someone only typing for more than 3 minutes without touching the mouse shows as idle
for that stretch.

The timeline records: dashboard opened, page opened, switched to another tab/app and for how long,
no activity on screen and for how long, tab closed.

Rules that keep the numbers honest:

- **Two open tabs are not counted twice.** The server credits active time (and, separately, open
  time) only for wall-clock time not already credited to that person (`creditFor`).
- A gap of more than 5 minutes between the browser's ticks (the computer slept, the browser froze
  the tab) is not counted at all.
- A heartbeat carries at most 5 minutes of active time and 15 minutes of open time; counts are capped.
- Days are India time (IST). A visit (session) is one browser tab, from opening until it closes or
  sends nothing for 30 minutes, and it is split at IST midnight.
- The page's own automatic scrolling (the assistant as it writes) is not activity: only wheel, touch,
  clicks and mouse moves are.

The admin sees, for each tracked person: time spent today, this week and this month, and for any
dates the time spent, open time, time open but not in use, switches, clicks, scrolls, pages opened,
first and last activity; then, per person, the same figures for **each month, each week (Monday to
Sunday) and each day**, by page, each visit, and the timeline of a day.

## The pieces (SEO dashboard)

| File | What it does |
| --- | --- |
| `lib/timeTracking.ts` | Pure logic, no database or framework: `ActivityMeter` (browser), `parseBeat`, `creditFor`, `scaleActive`, `serverTime`, `continuesSession` (server), `summarize`, `rollUp` (weeks and months), `periods`, `rangeOf`, `fmtDuration`, `describeEvent` (report). |
| `lib/timeTrackingStore.ts` | `isTracked`, `trackingList`, `addTracked`, `removeTracked`, `recordBeat`, `timeReport`, `personTime`, `personTimeline`. The Prisma client is passed in. |
| `hooks/use-time-tracker.ts` | React hook: asks whether the person is tracked, then listens to clicks, scrolls, mouse moves, visibility and focus, sends a heartbeat every 30 s and with `sendBeacon` when the tab is hidden or closed. |
| `app/api/time-tracking/beat/route.ts` | `GET`: is the signed-in person tracked? `POST`: one heartbeat (stored only for a tracked person). |
| `app/api/time-tracking/people/route.ts` | `GET` / `POST` / `DELETE`: who is tracked (admin only). |
| `app/api/time-tracking/route.ts` | `GET`: the admin's report (admin only). |
| `components/tabs/usage-tab.tsx` | The admin page. |
| `prisma/migrations/20261208000100_user_time_tracking` | Tables `user_time_days`, `user_time_sessions`, `user_time_pages`, `user_time_events`, `user_time_tracked`. |
| `tests/time-tracking.test.ts` | Meter, heartbeat, credit, store (in-memory database) and report tests. |

SEO-dashboard-specific wiring, which the other dashboard does differently:
`lib/permissions.ts` (`isPassiveWrite`: the heartbeat is not an "action", so blocked people and
people mid-training are still counted), `proxy.ts`, `scripts/pool-route.mjs` (heartbeats go to any
worker process), `components/dashboard.tsx` (the hook gets the open sidebar page as the page key;
the page is shown to the admin only). The monitoring terms in `lib/consent.ts` were not changed.

## The API shape (keep it the same in both dashboards)

Heartbeat, `POST /api/time-tracking/beat`, body sent as text (sendBeacon) holding JSON:

```json
{
  "key": "random-tab-id-8-to-64-chars",
  "now": 1765169400000,
  "switches": 1,
  "pages": { "drafts": { "a": 25000, "i": 0, "b": 5000, "c": 4, "s": 2, "v": 1 } },
  "events": [
    { "t": "open", "at": 1765169370000, "page": "drafts" },
    { "t": "away", "at": 1765169390000, "page": "drafts", "ms": 5000, "via": "tab" }
  ]
}
```

`a` active ms, `i` idle ms, `b` background ms, `c` clicks, `s` scrolls, `v` pages opened (anything
else, such as an old `k`, is dropped). Event kinds: `open`, `page`, `away` (with `ms`, `via`: `tab` or `app`), `idle` (with `ms`),
`close`. `at` is the browser's clock; the server moves it onto its own clock using `now`.
Answer: `{ "ok": true, "tracked": true, "credited": <active ms>, "open": <open ms> }`, or
`{ "ok": true, "tracked": false, ... }` (nothing stored; the tab stops). `GET` answers `{ "tracked": true|false }`.

Who is tracked, `/api/time-tracking/people` (admin only): `GET` → `{ people: [{ email, name, role,
added_by, added_at }], others: [{ email, name, role }] }` (others: enrolled, unblocked, not admin, not yet tracked);
`POST { email }` adds an enrolled employee (400 with a reason otherwise; `already: true` if they were
tracked before); `DELETE ?email=` removes one. Each answers with the new lists.

Report, `GET /api/time-tracking` (admin only):

- `?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ today, weekStart, monthStart, from, to, people: [{ email, name, role, tracked, today_ms, week_ms, month_ms, range_ms, open_ms, away_ms, switches, clicks, scrolls, views, days_active, first_at, last_at }] }`
- `?email=...&from=...&to=...` → `{ email, from, to, days: [...], weeks: [...], months: [...], pages: [...], sessions: [...] }`; each week and month row is `{ key, label, active_ms, open_ms, away_ms, days_active, sessions, clicks, scrolls, views, switches, first_at, last_at }`
- `?email=...&day=YYYY-MM-DD&timeline=1` → `{ email, day, events: [{ kind, page, via, at, ms, session_id }] }`

Timestamps are UTC text `YYYY-MM-DD HH:MM:SS`, as everywhere in this repository.

Because both dashboards answer the same shape, the SEO dashboard's admin page could later show both
side by side: its server would call the Social dashboard's report with a shared secret and add a
"Dashboard" column. That is not built yet.

## Porting to the Social Media Dashboard

1. Copy `lib/timeTracking.ts` and `lib/timeTrackingStore.ts` unchanged (no imports beyond each other).
2. Add the five models from `prisma/schema.prisma` (`user_time_*`) and the migration (change its
   first tracked person to suit that app). If that app
   does not use Prisma, the store's calls are plain `findUnique / findFirst / findMany / create /
   createMany / update / updateMany / upsert`; port those to its database layer, keeping the
   conditional update on `last_beat_ms` and `last_open_ms` (it is what stops double counting).
3. Add the three routes. The heartbeat needs the signed-in person's email; it must not be blocked by
   any "blocked user" or "action" checks that app has, and it must accept a `text/plain` body.
   The report and the who-is-tracked routes must check that app's admin rule.
4. Mount `useTimeTracker(pageKey, signedIn)` once at the top of the signed-in layout, with a short
   stable key for each page or section (the app's route or tab name).
5. Copy `components/tabs/usage-tab.tsx` (it uses shadcn `Card`, `Table`, `Button`, `Input`), pass
   it a `labels` map from page keys to names, and show it to the admin only.
6. Copy `tests/time-tracking.test.ts` (the store tests use an in-memory database, no live one).
7. Decide with that app's owner whether its monitoring/consent text should mention the tracker.
