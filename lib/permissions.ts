// Who may do what. Four roles only. Pure functions (no database), so proxy.ts can check every
// request on the server before it reaches a route, and the UI can hide what a role cannot use.
//
//  admin    everything: settings, AI credits, team and roles, blocking anyone. Cannot be blocked.
//  manager  sees reports (no download), approves and edits strategy, does content work, assigns
//           manual tasks, blocks users and analysts.
//  analyst  sees and downloads all reports, does all content work.
//           Cannot approve strategy, change settings or manage the team.
//  user     sees the strategy, asks the assistant, and does the manual tasks assigned to them.
//  tester   for 48 hours: everything an admin can do except managing the team (roles, blocking)
//           and seeing AI credits. Costs and paid tool names are for admins only (lib/costsView.ts).
//           Then the person becomes a user again, unless the admin gives the role again.
//
// A blocked person can still look at the dashboard but cannot take any action.
export const ROLES = ['admin', 'manager', 'analyst', 'user', 'tester'] as const;
export const TESTER_HOURS = 48;
export type Role = (typeof ROLES)[number];

// Teams group the training report: a manager sees only their own team; the admin sees everyone.
// A person with no team set is seen by the admin only. These match the two Zoho projects.
export const TEAMS = ['marketing', 'automation'] as const;
export type Team = (typeof TEAMS)[number];
export const isTeam = (t: unknown): t is Team => TEAMS.includes(t as Team);

// The owner always stays admin. OWNER_EMAIL or ADMIN_EMAIL (either name) sets it; a test or dev server
// should set one, or the production owner is the owner there too.
export const OWNER_EMAIL = (process.env.OWNER_EMAIL || process.env.ADMIN_EMAIL || 'abhuday@usaindiacfo.com').trim().toLowerCase();
export const isRole = (r: unknown): r is Role => ROLES.includes(r as Role);

export type Action =
  | 'settings.change'
  | 'credits.view'
  | 'credits.change'
  | 'team.view'
  | 'team.roles'
  | 'reports.view'
  | 'reports.download'
  | 'strategy.approve'
  | 'strategy.edit'
  | 'content.work'
  | 'website.change'
  | 'manual.assign'
  | 'manual.do'
  | 'assistant.ask'
  | 'blog.publish_now'
  | 'seolab.full';

const CAN: Record<Role, Action[]> = {
  admin: ['settings.change', 'credits.view', 'credits.change', 'team.view', 'team.roles', 'reports.view', 'reports.download', 'strategy.approve', 'strategy.edit', 'content.work', 'website.change', 'manual.assign', 'manual.do', 'assistant.ask', 'blog.publish_now', 'seolab.full'],
  manager: ['team.view', 'reports.view', 'strategy.approve', 'strategy.edit', 'content.work', 'website.change', 'manual.assign', 'manual.do', 'assistant.ask', 'blog.publish_now'],
  analyst: ['reports.view', 'reports.download', 'content.work', 'website.change', 'manual.do', 'assistant.ask'],
  user: ['manual.do', 'assistant.ask'],
  tester: ['settings.change', 'reports.view', 'reports.download', 'strategy.approve', 'strategy.edit', 'content.work', 'website.change', 'manual.assign', 'manual.do', 'assistant.ask', 'blog.publish_now'],
};

export const ACTIONS = Object.keys({
  'settings.change': 1, 'credits.view': 1, 'credits.change': 1, 'team.view': 1, 'team.roles': 1, 'reports.view': 1, 'reports.download': 1, 'strategy.approve': 1,
  'strategy.edit': 1, 'content.work': 1, 'website.change': 1, 'manual.assign': 1, 'manual.do': 1, 'assistant.ask': 1, 'blog.publish_now': 1,
  'seolab.full': 1,
} satisfies Record<Action, 1>) as Action[];

// What each action means, for the access screens.
export const ACTION_LABEL: Record<Action, string> = {
  'settings.change': 'Change settings and connections',
  'credits.view': 'See AI credits, costs and paid tools (admin only)',
  'credits.change': 'Change AI credits (balance, pause)',
  'team.view': 'Open Team & Roles, block users and analysts',
  'team.roles': 'Change roles and give access',
  'reports.view': 'See reports',
  'reports.download': 'Download reports',
  'strategy.approve': 'Approve the monthly strategy',
  'strategy.edit': 'Edit the strategy',
  'content.work': 'Write, edit, audit and refresh blogs',
  'website.change': 'Approve changes to the website',
  'manual.assign': 'Assign manual tasks',
  'manual.do': 'Do tasks; approve, pause and reschedule calendar blogs',
  'assistant.ask': 'Use the assistant',
  'blog.publish_now': 'Publish a blog now (skip its slot)',
  'seolab.full': 'SEO Lab: full access (Get keyword data, SERP data, build the lab strategy; the strategy uses AI credits)',
};

// The dashboard's pages (sidebar keys), for page access.
export const PAGES: { key: string; label: string }[] = [
  { key: 'home', label: 'Home' }, { key: 'assistant', label: 'Assistant' },
  { key: 'strategy', label: 'Monthly Strategy' }, { key: 'calendar', label: 'Blog Calendar' }, { key: 'topics', label: 'Topics & News' },
  { key: 'keywords', label: 'Write a blog' }, { key: 'drafts', label: 'Drafts & Review' }, { key: 'audit', label: 'Check a blog' }, { key: 'renewal', label: 'Refresh a live blog' }, { key: 'training', label: 'Writing rules' },
  { key: 'sitecontent', label: 'Website Content' },
  { key: 'revenue', label: 'Website Revenue' }, { key: 'overall', label: 'Overall Report' }, { key: 'seo', label: 'SEO' }, { key: 'aeo', label: 'AEO' }, { key: 'geo', label: 'GEO' }, { key: 'sxo', label: 'SXO' }, { key: 'meetings', label: 'Meeting insights' },
  { key: 'associates', label: 'Team Training' }, { key: 'team', label: 'Team & Roles' }, { key: 'activity', label: 'Activity Log' }, { key: 'learning', label: 'Learning' },
  { key: 'guide', label: 'Guide & map' },
  { key: 'settings', label: 'Settings' },
  { key: 'seolab', label: 'SEO Lab' },
];
const ALL_PAGES = PAGES.map((p) => p.key);
const HIDDEN_PAGES: Record<Role, string[]> = {
  admin: [],
  manager: ['settings'],
  analyst: ['team', 'settings'],
  tester: ['team', 'seolab'],
  user: ['sitecontent', 'keywords', 'topics', 'drafts', 'audit', 'renewal', 'revenue', 'overall', 'seo', 'aeo', 'geo', 'sxo', 'training', 'meetings', 'activity', 'learning', 'team', 'settings', 'seolab'],
};

// What a person can see and do: their role's access (the admin can change it per role), plus extra
// access given to them alone, for good or until a time. The admin always has everything.
export type Access = { actions: Action[]; pages: string[] };
export type Grant = { key: string; exp: number | null }; // key: an action, or 'page:<key>'; exp: ms
export type RoleAccess = Partial<Record<Role, Access>>;

// Costs (AI credits, spend, the cost of a strategy) and the paid tools the dashboard uses (Settings
// connections) are for the admin alone: not open to any other role, by custom role access or by a
// grant to one person.
export const ADMIN_ONLY: Action[] = ['credits.view', 'credits.change'];

export function defaultAccess(role: Role): Access {
  return { actions: [...CAN[role]], pages: ALL_PAGES.filter((p) => !HIDDEN_PAGES[role].includes(p)) };
}

export function roleAccess(role: Role, custom?: RoleAccess | null): Access {
  if (role === 'admin') return defaultAccess('admin');
  const c = custom?.[role];
  if (!c) return defaultAccess(role);
  return { actions: (c.actions || []).filter((a) => ACTIONS.includes(a) && !ADMIN_ONLY.includes(a)), pages: (c.pages || []).filter((p) => ALL_PAGES.includes(p)) };
}

const live = (g: Grant, now: number) => g.exp === null || g.exp > now;
export function allows(access: Access | null | undefined, grants: Grant[] | null | undefined, key: string, now = Date.now()): boolean {
  const own = key.startsWith('page:') ? access?.pages.includes(key.slice(5)) : access?.actions.includes(key as Action);
  if (ADMIN_ONLY.includes(key as Action)) return !!own;
  return !!own || !!grants?.some((g) => g.key === key && live(g, now));
}

// The server's check for one request: the route's action, or, on any SEO Lab route, SEO Lab full access
// (a person given it may use the whole lab, the writers' part included, without content work elsewhere).
export function allowsRoute(access: Access | null | undefined, grants: Grant[] | null | undefined, action: Action, path: string, now = Date.now()): boolean {
  return allows(access, grants, action, now) || (/^\/api\/seolab\//.test(path) && allows(access, grants, 'seolab.full', now));
}

export function can(role: Role | undefined | null, action: Action): boolean {
  return !!role && CAN[role]?.includes(action);
}

// Who may block whom: the admin blocks anyone else; a manager blocks users and analysts.
export function canBlock(actor: Role, target: Role, targetEmail: string): boolean {
  if (targetEmail.toLowerCase() === OWNER_EMAIL || target === 'admin') return false;
  if (actor === 'admin') return true;
  return actor === 'manager' && (target === 'user' || target === 'analyst');
  // Testers cannot block anyone; only the admin can block a tester.
}

// The permission an API request needs, from its method and path. null = anyone signed in.
export function actionFor(method: string, path: string): Action | null {
  const m = method.toUpperCase();
  const p = path.replace(/\/+$/, '');
  const write = m !== 'GET' && m !== 'HEAD';

  // Reading
  if (!write) {
    // The connection tests from Settings make live third-party calls and show account details
    // (before the reports rule, which would let /api/gsc/test and /api/seranking/test through).
    // Admin only: they show which paid tools are connected and the account behind each.
    if (/^\/api\/(serphouse|surfer|bing|site|zoho|gbp|seranking|gsc)\/test(\/|$)/.test(p)) return 'credits.view';
    // The Meeting insights page checks its Fireflies connection (shows the connected name).
    if (/^\/api\/fireflies\/test(\/|$)/.test(p)) return 'reports.view';
    if (/^\/api\/performance\/download|^\/api\/audit\/[^/]+\/download/.test(p)) return 'reports.download';
    // Keyword research (Write a blog) is a paid SE Ranking lookup: content work, like the tab it serves.
    if (/^\/api\/seranking\/research$/.test(p)) return 'content.work';
    if (/^\/api\/(performance|ga4|gsc|seranking|clarity|blog-analytics|zoho\/leads|zoho\/pipeline|zoho\/business|zoho\/website-revenue|zoho\/status)/.test(p)) return 'reports.view';
    if (/^\/api\/(ai-credits|agent)/.test(p)) return 'credits.view';
    if (/^\/api\/training\/admin/.test(p)) return 'team.view';
    if (/^\/api\/team/.test(p)) return 'team.view';
    // Client meeting notes (Meeting insights page).
    if (/^\/api\/client-insights/.test(p)) return 'reports.view';
    // The Learning page shows the team's blog edits, lessons and requests.
    if (/^\/api\/learning$/.test(p)) return 'content.work';
    // Connecting an account (OAuth), raw Fireflies transcripts and paid live lookups from Settings.
    if (/^\/api\/(gbp|zoho)\/(auth-url|oauth-callback)|^\/api\/fireflies\/transcripts|^\/api\/(serphouse|pagespeed)\/check/.test(p)) return 'settings.change';
    // SEO Lab, the writers' part: this month's keywords, a keyword's blog prompt, its Retry (rank and terms for that
    // keyword, within the guard's daily cap) and the lab strategy's plan: content work, like Write a blog.
    if (/^\/api\/seolab\/(keywords|prompt|rank|terms|strategy)$/.test(p)) return 'content.work';
    // The rest of SEO Lab (raw SERP data, the brief): the admin, or a person given SEO Lab full access.
    if (/^\/api\/seolab\//.test(p)) return 'seolab.full';
    return null;
  }

  // Writing
  // Accepting the monitoring terms: anyone signed in, even a role without content.work.
  if (/^\/api\/consent/.test(p)) return null;
  // The dashboard's time heartbeat (Time on dashboard): anyone signed in; see isPassiveWrite.
  if (isPassiveWrite(m, p)) return null;
  // Choosing who is tracked on the Time on dashboard page: the admin (checked again in the route).
  if (/^\/api\/time-tracking\/people/.test(p)) return 'team.roles';
  // Worklog (own current task, activity report): the route does its own checks and scoping.
  if (/^\/api\/worklog/.test(p)) return null;
  // Zoho connect / status / callback (anyone signed in), and sync (admin-only, checked in the route).
  if (/^\/api\/zoho-projects/.test(p)) return null;
  // Zoho People connect (anyone signed in; the route checks).
  if (/^\/api\/zoho-people/.test(p)) return null;
  // Google Calendar connect / status / callback (anyone signed in, for their own calendar only).
  if (/^\/api\/google-calendar/.test(p)) return null;
  // SEB pilot: handoff mint needs a signed-in session but no special permission; the other SEB routes
  // authenticate with the SEB session cookie and are allowed through the proxy separately.
  if (/^\/api\/seb\//.test(p)) return null;
  if (/^\/api\/seranking\/topup/.test(p)) return 'settings.change';
  // SEO Lab: building or stopping the lab strategy (a paid Claude call): the admin, or a person given SEO Lab full access.
  if (/^\/api\/seolab\//.test(p)) return 'seolab.full';
  // Post my blog: saving to Drafts is content work; posting live also needs blog.publish_now (checked
  // in lib/myBlog.ts, which knows whether the person asked to post or to save).
  if (/^\/api\/my-blog(\/banner)?$/.test(p)) return 'content.work';
  // Replacing a live post with an audit's rewrite (Check a blog / Refresh a live blog) changes the
  // website at once: the same permission as publishing a calendar blog straight away.
  if (/^\/api\/audit\/[^/]+\/publish$/.test(p)) return 'blog.publish_now';
  // Publishing a Drafts & Review blog (or updating its live post) changes the website: the same
  // permission as the assistant's draft_publish tool (which also needs content.work).
  if (/^\/api\/drafts\/[^/]+\/publish$/.test(p)) return 'website.change';
  // The publish checklist: ticked by whoever approves or publishes (calendar approvals are manual.do).
  if (/^\/api\/drafts\/[^/]+\/checklist$/.test(p)) return 'manual.do';
  // Changing the author on a live post changes the website at once: as publishing straight away.
  if (/^\/api\/drafts\/[^/]+\/live-author$/.test(p)) return 'blog.publish_now';
  // Website Content: saving or deleting a page or post changes the live website.
  if (/^\/api\/site-content$/.test(p)) return 'website.change';
  // Approving the assistant's cards: each tool checks its own permission for the person who approves
  // it (WRITE_NEEDS in lib/assistant/tools.ts, at the card and again when it runs), so a user may
  // approve, say, a manual task they are allowed to do, and nothing their role cannot do.
  if (/^\/api\/assistant\/(chat|upload|decide)/.test(p)) return 'assistant.ask';
  if (/^\/api\/assistant\/undo/.test(p)) return 'website.change';
  // Everyone takes the training, whatever their role's actions; the admin-only actions are checked in
  // the route. (manual.do here locked out a role without it, with no way to finish the training.)
  if (/^\/api\/associate-training/.test(p)) return null;
  if (/^\/api\/strategy\/manual|^\/api\/strategy\/backlinks\//.test(p)) return 'manual.do';
  // Everyone on the team (managers and associates too) can approve, reject, pause and reschedule calendar blogs.
  if (/^\/api\/strategy\/schedule\/[^/]+$/.test(p)) return 'manual.do';
  if (/^\/api\/strategy\/[^/]+\/approve/.test(p)) return 'strategy.approve';
  if (/^\/api\/strategy/.test(p)) return 'strategy.edit';
  if (/^\/api\/(ai-credits|agent)/.test(p)) return 'credits.change';
  if (/^\/api\/team\/access/.test(p)) return 'team.roles';
  if (/^\/api\/team/.test(p)) return 'team.view'; // finer checks (roles, who can be blocked) in the route
  // Training enrollment (admin and managers); the route enforces the finer rules (who may add/role/block).
  if (/^\/api\/training\/admin/.test(p)) return 'team.view';
  // The connection tests are admin only (see the GET rule above).
  if (/^\/api\/(serphouse|surfer|bing|site|zoho|gbp|seranking|gsc)\/test(\/|$)/.test(p)) return 'credits.change';
  if (/^\/api\/(settings|gsc|ga4|gbp|zoho|site\/test|fireflies|bing|surfer\/test|serphouse\/test|seranking\/test)/.test(p)) return 'settings.change';
  return 'content.work';
}

// Writes the browser makes by itself, not actions a person takes: the time tracker's heartbeat
// (hooks/use-time-tracker.ts). proxy.ts still needs a signed-in team member for them, but does not
// treat them as actions: a blocked person, or one whose training today is not finished, can still
// look at the dashboard, and that time is counted too.
export function isPassiveWrite(method: string, path: string): boolean {
  return method.toUpperCase() === 'POST' && path.replace(/\/+$/, '') === '/api/time-tracking/beat';
}

// GET requests that spend on a paid lookup (SE Ranking, a fresh AI explanation). proxy.ts treats
// them as actions, so a blocked person cannot run them (reads otherwise stay open to the blocked).
export function isPaidRead(method: string, path: string, search: URLSearchParams | string = ''): boolean {
  const m = method.toUpperCase();
  if (m !== 'GET' && m !== 'HEAD') return false;
  const p = path.replace(/\/+$/, '');
  if (/^\/api\/seranking\/(ai-visibility|research)$/.test(p)) return true;
  // SEO Lab: a blog prompt (SE Ranking research) and a keyword's rank / terms (Google searches through Webshare).
  if (/^\/api\/seolab\/(prompt|rank|terms|brief)$/.test(p)) return true;
  const sp = typeof search === 'string' ? new URLSearchParams(search) : search;
  return /^\/api\/performance\/explain$/.test(p) && sp.get('fresh') === '1';
}

export function deniedMessage(action: Action): string {
  const what: Record<Action, string> = {
    'settings.change': 'Only an admin can change settings.',
    'credits.view': 'Only the admin can see costs, AI credits and the paid tools.',
    'credits.change': 'Only an admin can change AI credits.',
    'team.view': 'Only an admin or a manager can manage the team.',
    'team.roles': 'Only an admin can change roles.',
    'reports.view': 'Your role cannot see reports.',
    'reports.download': 'Your role cannot download reports.',
    'strategy.approve': 'Only an admin or a manager can approve the strategy.',
    'strategy.edit': 'Your role cannot change the strategy.',
    'content.work': 'Your role cannot do this. Ask a manager or analyst.',
    'website.change': 'Your role cannot approve changes to the website.',
    'manual.assign': 'Only an admin or a manager can assign tasks.',
    'manual.do': 'Your role cannot do this task.',
    'assistant.ask': 'Your role cannot use the assistant.',
    'blog.publish_now': 'Only an admin or a manager can publish a blog straight away.',
    'seolab.full': 'Only the admin, or a person given SEO Lab full access, can do this in SEO Lab.',
  };
  return what[action];
}

// Settings a person may read and change through /api/settings (Writing rules, Blog rules and the
// keys typed in Settings). Everything else in the settings table belongs to its own route or job:
// role_access (Team & Roles, team.roles), ai_mode / ai_paused / credit_* (AI credits, admin only),
// run guards, caches and learned lessons. Writing those here would skip their checks.
export const EDITABLE_SETTINGS = [
  'max_words', 'voice_guidelines', 'byline_author', 'byline_reviewer', 'cta_text', 'cta_url', 'service_ctas',
  'tracked_keyword_target', 'seranking_keyword_limit', 'seranking_keyword_buffer', 'seranking_reserve_units',
  'focus_services', 'posting_days', 'posting_time_ist', 'blog_authors', 'competitor_domains',
];
export const isEditableSetting = (key: string) => EDITABLE_SETTINGS.includes(key);
