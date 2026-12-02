// Team Training as its page shows it. Everyone but the admin gets their own training (three
// lessons a day, tests, games, the Watch area). The admin and managers also get the team report:
// per person marks, trend, level history, strengths and weak topics per track, streaks, surprise
// tests (sortable on the page, downloadable as CSV). Shared by GET /api/associate-training and the
// assistant's training_status. Taking a test stays on the page.
import { sanitizeHtml } from './htmlSanitize';
import { TRAINING_FRESH_START } from './trainingSchedule';
import prismaClient from '@/lib/prisma';
import * as settings from '@/lib/settings';
import { istDay } from '@/lib/topics';
import { DOWN_AVG, LEVELS, PASS_PERCENT, UP_AVG, WINDOW, gameStreak, isTrainee, lessonIdsOf, testQuestions, weekStart, type Question } from '@/lib/associateTraining';
import { TRACKS, TRACK_LABEL, audienceFor, badgeFor, buildGames, buildSlides, type Track } from '@/lib/trainingContent';
import { trainingGate } from '@/lib/trainingGate';
import { getSchedule, testDatesForWeek } from '@/lib/trainingSchedule';

// Untyped on purpose: the Prisma query types of these many queries push the build's type check past
// its memory limit (see lib/assistant/tabTools.ts). The tests cover the queries.
const prisma: any = prismaClient;

export const pct = (t: { score: number | null; total: number }) => Math.round(((t.score || 0) / Math.max(1, t.total)) * 100);
// Questions as the page may see them before the test is done: no answers, no explanations.
// The kind is kept (not secret): without it a typed question shows as an option question with no
// options, and there is nowhere to write the answer (SEB and the dashboard both read q.kind).
const hidden = (qs: Question[]) => qs.map((q) => ({ id: q.id, q: q.q, options: q.options, kind: q.kind === 'written' ? 'written' : 'choice', repeat: Boolean(q.repeat), track: q.track || null }));
const json = (s: string | null | undefined, fallback: any) => {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};

// The admin and managers see the team report. Only the admin does not take the training.
export const isViewer = (role: string) => role === 'admin' || role === 'manager';

// The trainees a viewer may see in the report. The admin sees everyone (null = no limit); a manager
// sees only their own team. A manager with no team set, or whose team no one shares, sees no one.
export async function visibleEmails(me: { email: string; role: string }): Promise<Set<string> | null> {
  if (me.role === 'admin') return null;
  const self = await prisma.team_members.findUnique({ where: { email: me.email }, select: { team: true } });
  if (!self?.team) return new Set<string>();
  const rows = await prisma.team_members.findMany({ where: { team: self.team }, select: { email: true } });
  // A manager sees their team but not their own training; the manager's own goes to the admin only.
  const mine = me.email.toLowerCase();
  return new Set<string>(rows.map((r: any) => r.email.toLowerCase()).filter((e: string) => e !== mine));
}

// UTC 'YYYY-MM-DD HH:MM:SS' to millis; null when empty or unparseable.
const parseUtc = (s?: string | null) => {
  const ms = Date.parse(String(s || '').replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? ms : null;
};
// How long between two stamps, in ms (null when either is missing or they are out of order).
export const tookMs = (a?: string | null, b?: string | null) => {
  const x = parseUtc(a);
  const y = parseUtc(b);
  return x !== null && y !== null && y >= x ? y - x : null;
};

// Questions left unanswered in a submitted test (no option picked, or nothing typed).
export function notAttempted(t: { questions: string; answers?: string | null; written?: string | null }): number {
  const qs: any[] = json(t.questions, []) || [];
  const a: Record<string, any> = json(t.answers || '{}', {}) || {};
  const w: Record<string, any> = json(t.written || '{}', {}) || {};
  return qs.filter((q) => (q.kind === 'written' ? !String(w[q.id]?.text || '').trim() : a[q.id] === undefined || a[q.id] === null)).length;
}

function lessonOut(l: any, read?: string | null, openedAt?: string | null) {
  const extras = json(l.extras, {});
  return {
    id: l.id,
    day: l.day,
    level: l.level,
    track: l.track,
    trackLabel: TRACK_LABEL[l.track as Track] || l.track,
    audience: l.audience,
    topic: l.topic,
    title: l.title,
    // AI-written HTML (partly from web search): only safe tags reach the page (also older lessons).
    content_html: sanitizeHtml(l.content_html || ''),
    sources: json(l.sources, []),
    slides: buildSlides({ title: l.title, content_html: l.content_html, extras }),
    videos: extras.videos || [],
    service: extras.service || null,
    games: buildGames({ id: l.id, extras, questions: l.questions }),
    // A short notes summary for quick revision (the lesson's key terms), built from the lesson itself.
    terms: Array.isArray(extras.terms) ? extras.terms.slice(0, 8) : [],
    readAt: read ?? null,
    // For a viewer (admin or manager) only: when they opened it and how long it took to read.
    openedAt: openedAt ?? null,
    readMs: openedAt && read ? tookMs(openedAt, read) : null,
  };
}

// One person's training as their page shows it. forViewer: the admin or a manager is looking, so the
// timing, AI-use signals and open times are included (a person does not see these about themselves).
async function personView(email: string, role: string, forViewer = false) {
  const profile = await prisma.training_profiles.findUnique({ where: { email } });
  if (!profile) return null;
  const ids = Object.values(lessonIdsOf(profile)).filter((x): x is number => Boolean(x));
  const lessons = ids.length ? await prisma.training_lessons.findMany({ where: { id: { in: ids } } }) : [];
  const reads = await prisma.training_reads.findMany({ where: { email, lesson_id: { in: ids } } });
  const opens = forViewer && ids.length ? await prisma.training_lesson_opens.findMany({ where: { email, lesson_id: { in: ids } } }) : [];
  const open = await prisma.training_tests.findMany({ where: { email, status: 'open' }, orderBy: [{ day: 'desc' }, { kind: 'asc' }] });
  const results = await prisma.training_tests.findMany({ where: { email, status: { notIn: ['open', 'marking'] }, kind: { not: 'qa' } }, orderBy: [{ day: 'desc' }, { id: 'desc' }], take: 30, select: { id: true, day: true, level: true, score: true, total: true, status: true, kind: true, opened_at: true, submitted_at: true, signals: true, questions: true, answers: true, written: true } });
  const past = await prisma.training_lessons.findMany({ where: { audience: audienceFor(role), level: { lte: profile.level }, id: { notIn: ids } }, orderBy: [{ day: 'desc' }, { level: 'desc' }], take: 15 });
  const games = await prisma.training_games.findMany({ where: { email }, select: { day: true, lesson_id: true, points: true, max_points: true } });
  const streak = gameStreak(games.map((x) => x.day), istDay());
  return {
    email,
    name: profile.name,
    profile: { level: profile.level, streak: profile.streak, active: profile.active, points: profile.points, gameStreak: streak, badge: badgeFor(profile.points, streak), audience: audienceFor(role) },
    lessons: TRACKS.map((t) => lessons.find((l) => l.track === t)).filter(Boolean).map((l) => ({ ...lessonOut(l, reads.find((r) => r.lesson_id === l!.id)?.read_at, opens.find((o) => o.lesson_id === l!.id)?.opened_at), played: games.find((x) => x.lesson_id === l!.id) || null })),
    // The first lesson (technical) for older pages and the assistant.
    lesson: lessons.length ? lessonOut(lessons.find((l) => l.track === 'technical') || lessons[0]) : null,
    tests: open.map((t) => ({ id: t.id, day: t.day, kind: t.kind, total: t.total, questions: hidden(testQuestions(t)) })),
    test: open[0] ? { id: open[0].id, day: open[0].day, kind: open[0].kind, total: open[0].total, questions: hidden(testQuestions(open[0])) } : null,
    // A person does not see their own results; only the admin and managers do.
    results: forViewer ? results.map((r) => ({ id: r.id, day: r.day, level: r.level, score: r.score, total: r.total, status: r.status, kind: r.kind, percent: pct(r), tookMs: tookMs(r.opened_at, r.submitted_at), signals: json(r.signals, null), notAttempted: r.status === 'done' ? notAttempted(r) : 0, practice: r.day < TRAINING_FRESH_START })) : [],
    pastLessons: past.map((l) => ({ id: l.id, day: l.day, level: l.level, track: l.track, trackLabel: TRACK_LABEL[l.track as Track] || l.track, title: l.title, content_html: l.content_html, sources: json(l.sources, []) })),
    dueAgain: await prisma.training_misses.count({ where: { email, cleared: false } }),
    levelHistory: forViewer ? await prisma.training_level_history.findMany({ where: { email }, orderBy: { id: 'desc' }, take: 20 }) : [],
    remarks: forViewer ? await getRemarks(email) : [],
    gate: await trainingGate(email, role),
  };
}

// The one item assigned to this person today (for the SEB page): the open test if there is one, else the
// first unread lesson, else null. Answers are already stripped (reuses the trainee personView). The
// caller decides the lock/status via lib/worklog gateForEmail.
export async function sebTodayItem(email: string, role: string): Promise<any | null> {
  const v: any = await personView(email, role);
  if (!v) return null;
  const g = v.gate || {};
  if ((g.openTests?.length || 0) > 0 && v.test) return { kind: 'test', ...v.test };
  const unread: number[] = (g.unread || []).map((u: any) => u.id);
  const lesson = (v.lessons || []).find((l: any) => unread.includes(l.id)) || null;
  if (lesson) return { kind: 'lesson', ...lesson };
  return null;
}

// ---------- Remarks ----------

// The remarks on one person (newest first). Shown to viewers only (in personView).
async function getRemarks(email: string) {
  const rows = await prisma.training_remarks.findMany({ where: { email }, orderBy: { id: 'desc' }, take: 50 });
  return rows.map((r: any) => ({ id: r.id, author: r.author, authorName: r.author_name, week: r.week, level: r.level, percent: r.percent, levelUp: r.level_up, text: r.text, at: r.created_at }));
}

// Add a remark on a person's training. The admin may remark on anyone; a manager only on their own
// team. The person's current level, recent average and whether they moved up this week are snapshotted
// so the remark stays a record of that moment.
export async function addRemark(me: { email: string; role: string; name?: string }, email: string, text: string) {
  const who = String(email || '').toLowerCase();
  const body = String(text || '').trim().slice(0, 2000);
  if (!isViewer(me.role)) throw Object.assign(new Error('Only the admin or a manager can add a remark.'), { status: 403 });
  if (!body) throw Object.assign(new Error('Write the remark first.'), { status: 400 });
  const only = await visibleEmails(me);
  if (only && !only.has(who)) throw Object.assign(new Error('That person is not on your team.'), { status: 403 });
  const profile = await prisma.training_profiles.findUnique({ where: { email: who } });
  if (!profile) throw Object.assign(new Error('Person not found.'), { status: 404 });
  const tests = await prisma.training_tests.findMany({ where: { email: who, status: { notIn: ['open', 'marking'] }, kind: { not: 'qa' }, day: { gte: TRAINING_FRESH_START } }, orderBy: [{ day: 'desc' }, { id: 'desc' }], take: 5, select: { score: true, total: true } });
  const percent = tests.length ? Math.round(tests.reduce((a: number, t: any) => a + ((t.score || 0) / Math.max(1, t.total)) * 100, 0) / tests.length) : null;
  const since = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  const hist = await prisma.training_level_history.findMany({ where: { email: who }, orderBy: { id: 'desc' }, take: 10, select: { from_level: true, to_level: true, created_at: true } });
  const levelUp = hist.some((h: any) => h.to_level > h.from_level && String(h.created_at) >= since);
  const row = await prisma.training_remarks.create({ data: { email: who, author: me.email, author_name: me.name || null, week: weekStart(istDay()), level: profile.level, percent, level_up: levelUp, text: body } });
  return { ok: true, remark: { id: row.id, author: row.author, authorName: row.author_name, week: row.week, level: row.level, percent: row.percent, levelUp: row.level_up, text: row.text, at: row.created_at } };
}

// ---------- Live test view ----------

// Tests being taken right now, in the viewer's scope: the questions with the option picked so far
// (the correct answer is not included). The person does not see this; it is for the admin/manager.
export async function liveTests(me: { email: string; role: string }) {
  if (!isViewer(me.role)) return [];
  const only = await visibleEmails(me);
  const rows = await prisma.training_tests.findMany({ where: { status: 'open', opened_at: { not: null } }, orderBy: { live_at: 'desc' }, take: 50 });
  const team = await prisma.team_members.findMany({ select: { email: true, name: true } });
  const nameOf = new Map<string, string | null>(team.map((t: any) => [t.email.toLowerCase(), t.name]));
  return rows
    .filter((t: any) => !only || only.has(String(t.email).toLowerCase()))
    .map((t: any) => {
      const live = json(t.live, {});
      return {
        id: t.id,
        email: t.email,
        name: nameOf.get(String(t.email).toLowerCase()) || t.email,
        kind: t.kind,
        day: t.day,
        openedAt: t.opened_at,
        liveAt: t.live_at,
        total: t.total,
        answered: Object.keys(live).length,
        questions: testQuestions(t).map((q, i) => ({ q: q.q, options: q.options, picked: (live as any)[i] ?? (live as any)[String(i)] ?? null })),
      };
    });
}

// ---------- Team report ----------

export type ReportRow = {
  email: string;
  name: string | null;
  role: string;
  level: number;
  active: boolean;
  tests: number;
  average: number | null; // last 5
  trend: number | null; // last 5 average minus the 5 before
  streak: number;
  points: number;
  gameStreak: number;
  badge: string | null;
  tracks: Record<string, number | null>; // % right per track (last 30 tests)
  skills: Record<string, number | null>; // % right per skill: recall, apply, judge
  verdict: { at: string; text: string; improving: string; strong: string[]; weak: string[]; focus: string } | null;
  strengths: string[];
  weak: string[];
  surprise: { day: string; percent: number; status: string }[];
  series: { day: string; percent: number; kind: string; status: string }[]; // oldest first
  levels: { at: string; from: number; to: number; reason: string | null }[];
  last: { id: number; day: string; percent: number; status: string } | null;
  dueAgain: number;
  testDays: string[]; // this week's test dates for this person (admin/manager view only; never the employee)
  // Typed answers the AI-written check marked (admin/manager view only; never the employee).
  aiWritten: { likely: number; possible: number; checked: number };
};

// Per track and per topic: how many questions were answered right, from the stored tests.
export function topicStats(tests: { questions: string; answers: string | null; status: string; id: number; written_grades?: string | null }[]) {
  const track: Record<string, { right: number; all: number }> = {};
  const topic: Record<string, { right: number; all: number }> = {};
  const skill: Record<string, { right: number; all: number }> = {};
  for (const t of tests) {
    if (t.status !== 'done') continue;
    const answers = json(t.answers, {});
    const grades = json(t.written_grades, {}) || {};
    for (const q of testQuestions(t)) {
      // A typed answer counts as its AI grade (0, 0.5 or 1); it has no option to compare, so before it
      // always counted as wrong and lowered the topic, track and skill percentages.
      const right = q.kind === 'written' ? Math.max(0, Math.min(1, Number(grades[q.id]?.score ?? 0))) : answers[q.id] !== undefined && Number(answers[q.id]) === q.answer ? 1 : 0;
      const tr = q.track || 'technical';
      (track[tr] ||= { right: 0, all: 0 }).all++;
      track[tr].right += right;
      if (q.skill) {
        (skill[q.skill] ||= { right: 0, all: 0 }).all++;
        skill[q.skill].right += right;
      }
      if (q.topic) {
        (topic[q.topic] ||= { right: 0, all: 0 }).all++;
        topic[q.topic].right += right;
      }
    }
  }
  const tracks = Object.fromEntries(TRACKS.map((t) => [t, track[t] ? Math.round((track[t].right / track[t].all) * 100) : null]));
  const ranked = Object.entries(topic).filter(([, v]) => v.all >= 2).map(([k, v]) => ({ k, p: Math.round((v.right / v.all) * 100) }));
  return {
    tracks,
    skills: Object.fromEntries(['recall', 'apply', 'judge'].map((k) => [k, skill[k] ? Math.round((skill[k].right / skill[k].all) * 100) : null])),
    strengths: ranked.filter((r) => r.p >= 80).sort((a, b) => b.p - a.p).slice(0, 3).map((r) => `${r.k} (${r.p}%)`),
    weak: ranked.filter((r) => r.p < 60).sort((a, b) => a.p - b.p).slice(0, 3).map((r) => `${r.k} (${r.p}%)`),
  };
}

// only: the emails a viewer may see (from visibleEmails). null = everyone (the admin).
export async function teamReport(only?: Set<string> | null): Promise<ReportRow[]> {
  const team = await prisma.team_members.findMany({ select: { email: true, role: true } });
  const roleOf = new Map<string, string>(team.map((t: any) => [t.email.toLowerCase(), t.role]));
  const people = (await prisma.training_profiles.findMany({ orderBy: { email: 'asc' } })).filter((p) => isTrainee(roleOf.get(p.email) || 'user') && (!only || only.has(p.email.toLowerCase())));
  const sched = await getSchedule();
  const out: ReportRow[] = [];
  // Everyone's rows in a few queries (not five per person): tests, games, level history, open repeats
  // and the AI verdicts, then grouped by email.
  const emails = people.map((p) => p.email);
  const group = (rows: any[]) => { const m = new Map<string, any[]>(); for (const r of rows) m.set(r.email, [...(m.get(r.email) || []), r]); return m; };
  const [allTests, allGames, allLevels, missCounts, verdictRows] = await Promise.all([
    prisma.training_tests.findMany({ where: { email: { in: emails }, status: { notIn: ['open', 'marking'] }, kind: { not: 'qa' }, day: { gte: TRAINING_FRESH_START } }, orderBy: [{ day: 'desc' }, { id: 'desc' }] }),
    prisma.training_games.findMany({ where: { email: { in: emails } }, select: { email: true, day: true } }),
    prisma.training_level_history.findMany({ where: { email: { in: emails } }, orderBy: { id: 'asc' } }),
    prisma.training_misses.groupBy({ by: ['email'], where: { email: { in: emails }, cleared: false }, _count: { _all: true } }),
    prisma.settings.findMany({ where: { key: { in: emails.map((e) => `training_verdict:${e}`) } } }),
  ]);
  const testsBy = group(allTests);
  const gamesBy = group(allGames);
  const levelsBy = group(allLevels);
  const missesBy = new Map<string, number>(missCounts.map((m: any) => [m.email, m._count._all]));
  const verdictBy = new Map<string, any>(verdictRows.map((v: any) => [v.key.slice('training_verdict:'.length), json(v.value, null)]));
  for (const p of people) {
    const tests = (testsBy.get(p.email) || []).slice(0, 60);
    const pcts = tests.map((t) => pct(t));
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const a5 = avg(pcts.slice(0, 5));
    const b5 = avg(pcts.slice(5, 10));
    const stats = topicStats(tests.slice(0, 30));
    const aiWritten = { likely: 0, possible: 0, checked: 0 };
    for (const t of tests) for (const g of Object.values(json(t.written_grades, {}) || {}) as any[]) {
      if (!g?.ai) continue;
      aiWritten.checked++;
      if (g.ai.level === 'likely') aiWritten.likely++;
      else if (g.ai.level === 'possible') aiWritten.possible++;
    }
    const games = gamesBy.get(p.email) || [];
    const gs = gameStreak(games.map((x) => x.day), istDay());
    out.push({
      email: p.email,
      name: p.name,
      role: roleOf.get(p.email) || 'user',
      level: p.level,
      active: p.active,
      tests: tests.length,
      average: a5,
      trend: a5 !== null && b5 !== null ? a5 - b5 : null,
      streak: p.streak,
      points: p.points,
      gameStreak: gs,
      badge: badgeFor(p.points, gs),
      tracks: stats.tracks,
      skills: stats.skills,
      verdict: verdictBy.get(p.email) ?? null,
      strengths: stats.strengths,
      weak: stats.weak,
      surprise: tests.filter((t) => t.kind === 'surprise').map((t) => ({ day: t.day, percent: pct(t), status: t.status })),
      series: tests.slice(0, 30).reverse().map((t) => ({ day: t.day, percent: pct(t), kind: t.kind, status: t.status })),
      levels: (levelsBy.get(p.email) || []).map((h: any) => ({ at: h.created_at, from: h.from_level, to: h.to_level, reason: h.reason })),
      last: tests[0] ? { id: tests[0].id, day: tests[0].day, percent: pct(tests[0]), status: tests[0].status } : null,
      dueAgain: missesBy.get(p.email) || 0,
      testDays: testDatesForWeek(p.email, istDay(), sched),
      aiWritten,
    });
  }
  return out;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // A cell starting with = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function reportCsv(rows: ReportRow[]): string {
  const head = ['Name', 'Email', 'Role', 'Level', 'In training', 'Tests', 'Average last 5 (%)', 'Trend (points)', 'Test streak', 'Game points', 'Game streak', 'Badge', 'Technical (%)', 'Know UIC (%)', 'Marketing (%)', 'Strengths', 'Weak topics', 'AI-written typed answers (likely / possible / checked)', 'Surprise tests', 'Level changes', 'Scores (oldest first)'];
  const lines = rows.map((r) =>
    [r.name || '', r.email, r.role, r.level, r.active ? 'yes' : 'paused', r.tests, r.average ?? '', r.trend ?? '', r.streak, r.points, r.gameStreak, r.badge || '', r.tracks.technical ?? '', r.tracks.uic ?? '', r.tracks.marketing ?? '', r.strengths.join('; '), r.weak.join('; '), r.aiWritten ? `${r.aiWritten.likely} / ${r.aiWritten.possible} / ${r.aiWritten.checked}` : '', r.surprise.map((s) => `${s.day} ${s.status === 'missed' ? 'missed' : `${s.percent}%`}`).join('; '), r.levels.map((l) => `${l.at.slice(0, 10)} ${l.from}->${l.to}`).join('; '), r.series.map((s) => `${s.day} ${s.percent}%`).join('; ')]
      .map(csvCell)
      .join(','),
  );
  return [head.join(','), ...lines].join('\n') + '\n';
}

// The in-person review sheet (admin and managers): for each person, a summary row (capability, scores,
// strengths, weak topics, lessons read and not read) and one row per lesson they had (assigned in a
// test, read, or assigned now): read or not, their score on that lesson's questions, strong/OK/weak,
// still weak after reading, the answers they got wrong, questions to ask in person and what a good
// answer covers. Practice tests from before the fresh start are left out.
export async function reviewSheetCsv(only?: Set<string> | null): Promise<string> {
  const rows = await teamReport(only);
  const emails = rows.map((r) => r.email);
  const [tests, reads, profiles] = await Promise.all([
    prisma.training_tests.findMany({ where: { email: { in: emails }, status: 'done', kind: { not: 'qa' }, day: { gte: TRAINING_FRESH_START } }, orderBy: [{ day: 'asc' }, { id: 'asc' }] }),
    prisma.training_reads.findMany({ where: { email: { in: emails } }, select: { email: true, lesson_id: true, read_at: true } }),
    prisma.training_profiles.findMany({ where: { email: { in: emails } } }),
  ]);
  const lessonIds = new Set<number>();
  const testedBy = new Map<string, Set<number>>();
  for (const t of tests) {
    const ids = String(t.lesson_ids || '').split(',').map(Number).filter(Boolean);
    if (t.lesson_id) ids.push(t.lesson_id);
    const set = testedBy.get(t.email) || new Set<number>();
    for (const id of ids) { set.add(id); lessonIds.add(id); }
    testedBy.set(t.email, set);
  }
  const readBy = new Map<string, Map<number, string>>();
  for (const r of reads) {
    lessonIds.add(r.lesson_id);
    const m = readBy.get(r.email) || new Map<number, string>();
    m.set(r.lesson_id, r.read_at);
    readBy.set(r.email, m);
  }
  const assignedNow = new Map<string, number[]>();
  for (const p of profiles) {
    const ids = Object.values(lessonIdsOf(p)).filter((x): x is number => Boolean(x));
    assignedNow.set(p.email, ids);
    ids.forEach((id) => lessonIds.add(id));
  }
  const lessons = lessonIds.size ? await prisma.training_lessons.findMany({ where: { id: { in: [...lessonIds] }, day: { gte: TRAINING_FRESH_START } } }) : [];
  const lessonById = new Map<number, any>(lessons.map((l: any) => [l.id, l]));
  // Every question id (multiple-choice and typed) to its lesson, and the question itself.
  const qLesson = new Map<string, number>();
  const qById = new Map<string, Question>();
  for (const l of lessons) {
    const qs: Question[] = [...(json(l.questions, []) || []), ...((json(l.extras, {}) || {}).written || []).map((q: any) => ({ ...q, kind: 'written' }))];
    for (const q of qs) if (q?.id) { qLesson.set(q.id, l.id); qById.set(q.id, q); }
  }
  // Per person and lesson: how many questions they answered, how many right, and what they got wrong.
  type Res = { right: number; all: number; wrong: string[]; wrongIds: string[]; ai: string[] };
  const resBy = new Map<string, Map<number, Res>>();
  for (const t of tests) {
    const answers = json(t.answers, {}) || {};
    const grades = json(t.written_grades, {}) || {};
    const written = json(t.written, {}) || {};
    const m = resBy.get(t.email) || new Map<number, Res>();
    for (const q of testQuestions(t)) {
      // Surprise and grand tests prefix the lesson's question id (s-, g-).
      const baseId = qLesson.has(q.id) ? q.id : q.id.replace(/^[sg]-/, '');
      const lid = qLesson.get(baseId);
      if (!lid) continue;
      const r = m.get(lid) || { right: 0, all: 0, wrong: [], wrongIds: [], ai: [] };
      const aiCheck = grades[q.id]?.ai;
      if (q.kind === 'written' && aiCheck && aiCheck.level !== 'unlikely') r.ai.push(`${aiCheck.level === 'likely' ? 'LIKELY AI-written' : 'possibly AI-written'}: "${clip(q.q, 80)}"${aiCheck.why ? ` (${clip(aiCheck.why, 120)})` : ''}`);
      r.all++;
      if (q.kind === 'written') {
        const sc = Number(grades[q.id]?.score ?? 0);
        r.right += sc;
        if (sc < 1) { r.wrong.push(`"${clip(q.q, 120)}": typed answer scored ${sc} of 1${written[q.id]?.text ? ` ("${clip(written[q.id].text, 120)}")` : ' (not answered)'}`); r.wrongIds.push(baseId); }
      } else {
        const picked = answers[q.id];
        if (picked !== undefined && picked !== null && Number(picked) === q.answer) r.right++;
        else { r.wrong.push(`"${clip(q.q, 120)}": ${picked === undefined || picked === null ? 'not answered' : `chose "${clip(q.options?.[Number(picked)] || '', 80)}"`}; right: "${clip(q.options?.[q.answer] || '', 80)}"`); r.wrongIds.push(baseId); }
      }
      m.set(lid, r);
    }
    resBy.set(t.email, m);
  }
  const verdictOf = (p: number | null) => (p === null ? 'Not tested yet' : p >= 80 ? 'Strong' : p >= 60 ? 'OK' : 'Weak');
  const capability = (avg: number | null) => (avg === null ? 'Not enough tests yet' : avg >= 80 ? 'Strong: can handle this work with light review' : avg >= 60 ? 'Developing: needs review on weak topics' : 'Needs support: go through the weak topics in person');
  const goodAnswer = (q: Question) => (q.kind === 'written' ? `${clip(q.model || '', 300)}${q.points?.length ? ` Key points: ${q.points.join('; ')}` : ''}` : `${clip(q.options?.[q.answer] || '', 150)}${q.explain ? `. Why: ${clip(q.explain, 220)}` : ''}`);

  const head = ['Employee', 'Email', 'Row', 'Level', 'Capability', 'Average last 5 tests (%)', 'Trend (points)', 'Recall / Apply / Judge (%)', 'Strong topics', 'Weak topics', 'Lessons read', 'Lessons not read', 'AI verdict', 'Lesson date', 'Track', 'Topic', 'Lesson', 'Read', 'Questions answered on this lesson', 'Score on this lesson (%)', 'Result', 'Still weak after reading', 'Answers they got wrong', 'AI-written check (typed answers)', 'Questions to ask in person', 'What a good answer covers'];
  const out: string[][] = [];
  for (const r of rows) {
    const read = readBy.get(r.email) || new Map<number, string>();
    const mine = new Set<number>([...(testedBy.get(r.email) || []), ...read.keys(), ...(assignedNow.get(r.email) || [])]);
    const myLessons = [...mine].map((id) => lessonById.get(id)).filter(Boolean).sort((a: any, b: any) => (a.day === b.day ? a.track.localeCompare(b.track) : b.day.localeCompare(a.day)));
    const notRead = myLessons.filter((l: any) => !read.has(l.id));
    const sk = r.skills || {};
    out.push([
      r.name || r.email, r.email, 'SUMMARY', String(r.level), capability(r.average), r.average === null ? '' : String(r.average), r.trend === null ? '' : String(r.trend),
      `${sk.recall ?? '-'} / ${sk.apply ?? '-'} / ${sk.judge ?? '-'}`,
      r.strengths.join('; '), r.weak.join('; '),
      `${myLessons.length - notRead.length} of ${myLessons.length}`, notRead.map((l: any) => `${l.day} ${l.title}`).join('; '),
      r.verdict?.text ? clip(`${r.verdict.text}${r.verdict.focus ? ` Focus: ${r.verdict.focus}` : ''}`, 500) : '',
      '', '', '', '', '', '', '', '', '', '',
      r.aiWritten?.checked ? `${r.aiWritten.likely} likely, ${r.aiWritten.possible} possibly AI-written, of ${r.aiWritten.checked} typed answers checked` : 'No typed answers checked yet',
      '', '',
    ]);
    for (const l of myLessons) {
      const res = resBy.get(r.email)?.get(l.id);
      const p = res && res.all ? Math.round((res.right / res.all) * 100) : null;
      const verdict = verdictOf(p);
      const wasRead = read.has(l.id);
      // In-person questions: the ones they got wrong first, then the lesson's harder (apply, judge,
      // typed) questions, at most 3.
      const lessonQs: Question[] = [...(json(l.questions, []) || []), ...((json(l.extras, {}) || {}).written || []).map((q: any) => ({ ...q, kind: 'written' }))];
      const wrongQs = (res?.wrongIds || []).map((id) => qById.get(id)).filter((q): q is Question => Boolean(q));
      const harder = lessonQs.filter((q) => q.kind === 'written' || q.skill === 'judge' || q.skill === 'apply');
      const ask: Question[] = [];
      for (const q of [...wrongQs, ...harder, ...lessonQs]) if (ask.length < 3 && !ask.some((x) => x.id === q.id)) ask.push(q);
      out.push([
        r.name || r.email, r.email, 'LESSON', '', '', '', '', '', '', '', '', '', '',
        l.day, TRACK_LABEL[l.track as Track] || l.track, l.topic || '', l.title,
        wasRead ? `Yes (${String(read.get(l.id)).slice(0, 10)})` : 'Not read',
        res ? `${Math.round(res.right * 10) / 10} of ${res.all} right` : 'Not tested yet',
        p === null ? '' : String(p), verdict,
        wasRead && verdict === 'Weak' ? 'Yes' : '',
        (res?.wrong || []).join(' | '),
        (res?.ai || []).join(' | '),
        ask.map((q, i) => `${i + 1}) ${clip(q.q, 220)}`).join(' '),
        ask.map((q, i) => `${i + 1}) ${goodAnswer(q)}`).join(' '),
      ]);
    }
  }
  // A byte-order mark so Excel opens the file as UTF-8 (rupee signs and names show correctly).
  return '\ufeff' + [head.map(csvCell).join(','), ...out.map((row) => row.map(csvCell).join(','))].join('\n') + '\n';
}
const clip = (s: unknown, n: number) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// Every lesson's walkthrough and videos, by track and topic (newest first).
async function library(audience: string | null) {
  const rows = await prisma.training_lessons.findMany({ where: audience ? { audience } : {}, orderBy: [{ day: 'desc' }, { level: 'asc' }], take: 200, select: { id: true, day: true, level: true, track: true, audience: true, topic: true, title: true, content_html: true, extras: true } });
  return rows.map((l) => {
    const extras = json(l.extras, {});
    return { id: l.id, day: l.day, level: l.level, track: l.track, trackLabel: TRACK_LABEL[l.track as Track] || l.track, audience: l.audience, topic: l.topic || l.title, title: l.title, videos: extras.videos || [], slides: buildSlides({ title: l.title, content_html: l.content_html, extras }) };
  });
}

export async function trainingView(me: { email: string; name: string; role: string; blocked?: boolean }, { testId = 0, person = '' }: { testId?: number; person?: string } = {}): Promise<{ status: number; body: any }> {
  const viewer = isViewer(me.role);
  // A manager is limited to their own team; the admin sees everyone (only = null).
  const only = viewer ? await visibleEmails(me) : new Set<string>();
  if (testId) {
    const t = await prisma.training_tests.findUnique({ where: { id: testId } });
    // Only the admin or a manager (of that person's team) may open a finished test; a person does not
    // see their own results or answers.
    const canSee = t && viewer && (!only || only.has(String(t.email).toLowerCase()));
    if (!canSee) return { status: 404, body: { error: 'Test not found' } };
    // 'marking' is unfinished too (it can go back to 'open', or stay there after a restart until the
    // next day): its answer key is not shown yet.
    if (t.status === 'open' || t.status === 'marking') return { status: 409, body: { error: 'Finish the test first' } };
    const body: any = { ...t, questions: testQuestions(t), answers: json(t.answers, {}), percent: pct(t) };
    // The timing, answer trail and AI-use signals are for the admin or a manager, not the person
    // looking at their own test.
    if (!viewer) {
      delete body.answer_log;
      delete body.signals;
      delete body.opened_at;
    }
    return { status: 200, body: { test: body } };
  }
  const trainee = isTrainee(me.role);
  const catalogue = json(await settings.get('uic_catalogue'), null);
  const base = { today: istDay(), passPercent: PASS_PERCENT, thresholds: { up: UP_AVG, down: DOWN_AVG, window: WINDOW }, levels: LEVELS, viewer, trainee, canManage: me.role === 'admin', catalogue };

  let mine: Awaited<ReturnType<typeof personView>> = null;
  if (trainee) {
    // A blocked person gets no profile and no lessons (no AI spent for someone who cannot take part).
    if (!me.blocked && !(await prisma.training_profiles.findUnique({ where: { email: me.email } }))) {
      await prisma.training_profiles.create({ data: { email: me.email, name: me.name } }).catch(() => {});
      // First visit: make today's lessons now, in the background.
      const { prepareDay } = await import('@/lib/associateTraining');
      void prepareDay(me.email, istDay(), me.role).catch(() => {});
    }
    mine = await personView(me.email, me.role);
  }
  const lib = await library(me.role === 'admin' ? null : audienceFor(me.role));
  if (!viewer) return { status: 200, body: { ...base, me: mine, library: lib } };

  const report = await teamReport(only);
  const roleOf = new Map<string, string>(report.map((r) => [r.email, r.role]));
  const todayLessons = await prisma.training_lessons.findMany({ where: { day: istDay() }, orderBy: [{ audience: 'asc' }, { level: 'asc' }, { track: 'asc' }] });
  let lastRun: any = null;
  try {
    lastRun = JSON.parse((await settings.get('training_last_run')) || 'null');
  } catch {}
  return {
    status: 200,
    body: {
      ...base,
      me: mine,
      library: lib,
      report,
      // Older page shape.
      everyone: report.map((r) => ({ email: r.email, name: r.name, level: r.level, active: r.active, streak: r.streak, tests: r.tests, average: r.average, last: r.last, dueAgain: r.dueAgain })),
      todayLessons: todayLessons.map((l) => lessonOut(l)),
      person: person && roleOf.has(person) ? await personView(person, roleOf.get(person)!, true) : null,
      lastRun,
    },
  };
}
