'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import {
  Activity, BarChart3, Brain, BookOpen, Bot, BrainCircuit, CalendarClock, CalendarRange, FileSearch, FileText, FlaskConical, Globe, GraduationCap, House, PanelsTopLeft, KeyRound, Lightbulb,
  CircleDollarSign, LogOut, MessageSquareQuote, RefreshCcw, RefreshCw, Search, Settings, Share2, ShieldCheck, Sparkles, Users, MousePointerClick,
} from 'lucide-react';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarInput, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from '@/components/ui/sidebar';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { ThemeToggle } from '@/components/theme-toggle';
import { JobProgress } from '@/components/shared/job-progress';
import { PeekingOctopus } from '@/components/shared/peeking-octopus';
import { StatusLight } from '@/components/shared/status-light';
import { PageJump } from '@/components/shared/page-jump';

import dynamic from 'next/dynamic';
import { useRole } from '@/hooks/use-role';
import { useTimeTracker } from '@/hooks/use-time-tracker';
import { defaultAccess } from '@/lib/permissions';
import { TabBoundary } from '@/components/shared/tab-boundary';
import { ConsentGate } from '@/components/consent-gate';
import { ZohoConnect } from '@/components/zoho-connect';

// Each page's code loads the first time the page is opened, not all at start-up, so the dashboard
// starts fast on low-end devices. The pages work exactly as before once loaded.
const loading = () => <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
const HomeTab = dynamic(() => import('@/components/tabs/home-tab'), { loading });
const TopicsTab = dynamic(() => import('@/components/tabs/topics-tab'), { loading });
const AssistantTab = dynamic(() => import('@/components/tabs/assistant-tab'), { loading });
const KeywordsTab = dynamic(() => import('@/components/tabs/keywords-tab'), { loading });
const DraftsTab = dynamic(() => import('@/components/tabs/drafts-tab'), { loading });
const AuditTab = dynamic(() => import('@/components/tabs/audit-tab'), { loading });
const RenewalTab = dynamic(() => import('@/components/tabs/renewal-tab'), { loading });
const PerformanceTab = dynamic(() => import('@/components/tabs/performance-tab'), { loading });
const TrainingTab = dynamic(() => import('@/components/tabs/training-tab'), { loading });
const AssociateTrainingTab = dynamic(() => import('@/components/tabs/associate-training-tab'), { loading });
const LearningTab = dynamic(() => import('@/components/tabs/learning-tab'), { loading });
const WebsiteContentTab = dynamic(() => import('@/components/tabs/website-content-tab'), { loading });
const MeetingsTab = dynamic(() => import('@/components/tabs/meetings-tab'), { loading });
const RevenueTab = dynamic(() => import('@/components/tabs/revenue-tab'), { loading });
const ActivityTab = dynamic(() => import('@/components/tabs/activity-tab'), { loading });
const SettingsTab = dynamic(() => import('@/components/tabs/settings-tab'), { loading });
const TeamTab = dynamic(() => import('@/components/tabs/team-tab'), { loading });
const UsageTab = dynamic(() => import('@/components/tabs/usage-tab'), { loading });
const SeoLabTab = dynamic(() => import('@/components/tabs/seolab-tab'), { loading });
const GuideTab = dynamic(() => import('@/components/tabs/guide-tab'), { loading });
const StrategyTab = dynamic(() => import('@/components/tabs/strategy-tab'), { loading });
const MonthRunning = dynamic(() => import('@/components/tabs/strategy-tab').then((m) => m.MonthRunning), { loading });


// The pages, grouped by the job they do, in the order the work happens. Keys are unchanged, so old
// links (/?tab=drafts) still work.
const TABS = [
  { key: 'home', label: 'Home', icon: House, group: 'Start', hint: 'What waits for you today and what publishes next' },
  { key: 'assistant', label: 'Assistant', icon: Bot, group: 'Start', hint: 'Ask about your data, edit drafts, make Word files' },
  { key: 'guide', label: 'Guide & map', icon: BookOpen, group: 'Start', hint: 'Every page on one map, and a step-by-step guide for each role' },

  { key: 'strategy', label: 'Monthly Strategy', icon: CalendarRange, group: 'Plan', hint: 'The 30-day plan: keywords, blogs, fixes; approve it here' },
  { key: 'calendar', label: 'Blog Calendar', icon: CalendarClock, group: 'Plan', hint: 'Automatic blogs: approve, reject, pause, reschedule' },
  { key: 'topics', label: 'Topics & News', icon: Lightbulb, group: 'Plan', hint: 'Last 24 hours news and evergreen topics, every morning at 10:00 IST' },

  { key: 'keywords', label: 'Write a blog', icon: KeyRound, group: 'Write', hint: 'Research keywords and write a blog for one' },
  { key: 'drafts', label: 'Drafts & Review', icon: FileText, group: 'Write', hint: 'Read, edit, add images, approve, download as Word' },
  { key: 'audit', label: 'Check a blog', icon: FileSearch, group: 'Write', hint: 'Audit and rewrite a blog from a file or a link' },
  { key: 'renewal', label: 'Refresh a live blog', icon: RefreshCcw, group: 'Write', hint: 'Rewrite an old post on the website' },
  { key: 'training', label: 'Writing rules', icon: BrainCircuit, group: 'Write', hint: 'The guidelines every blog follows' },
  { key: 'seolab', label: 'SEO Lab', icon: FlaskConical, group: 'Write', hint: 'Run a keyword list through the in-house SERPHouse and Surfer clones, then build blog prompts' },

  { key: 'sitecontent', label: 'Website Content', icon: PanelsTopLeft, group: 'Website', hint: 'Pages and blog posts of the new website' },

  { key: 'revenue', label: 'Website Revenue', icon: CircleDollarSign, group: 'Reports', hint: 'Revenue from the website: Calendly, calls, email, WhatsApp, forms; SEO; Zoho CRM' },
  { key: 'overall', label: 'Overall Report', icon: BarChart3, group: 'Reports', hint: 'All channels, month on month' },
  { key: 'seo', label: 'SEO', icon: Search, group: 'Reports', hint: 'Google rankings and clicks' },
  { key: 'aeo', label: 'AEO', icon: MessageSquareQuote, group: 'Reports', hint: 'Answer engines' },
  { key: 'geo', label: 'GEO', icon: Globe, group: 'Reports', hint: 'AI search visibility' },
  { key: 'sxo', label: 'SXO', icon: MousePointerClick, group: 'Reports', hint: 'Search experience: what happens after the click' },
  { key: 'meetings', label: 'Meeting insights', icon: Users, group: 'Reports', hint: 'What clients said in meetings' },

  { key: 'associates', label: 'Team Training', icon: GraduationCap, group: 'Team', hint: 'Daily lesson, next-day test, levels' },
  { key: 'team', label: 'Team & Roles', icon: ShieldCheck, group: 'Team', hint: 'Who can sign in and what they can do' },
  { key: 'activity', label: 'Activity Log', icon: Activity, group: 'Team', hint: 'Everything the dashboard did, with errors' },
  { key: 'learning', label: 'Learning', icon: Brain, group: 'Team', hint: 'What the team changed in blogs, what the writer learned, what people ask for' },

  { key: 'settings', label: 'Settings', icon: Settings, group: 'Admin', hint: 'Connections, blog rules, SE Ranking, AI credits' },
] as const;

type TabKey = (typeof TABS)[number]['key'];
const GROUPS = ['Start', 'Plan', 'Write', 'Website', 'Reports', 'Team', 'Admin'] as const;
const GROUP_LABEL: Record<(typeof GROUPS)[number], string> = {
  Start: 'Start',
  Plan: 'Plan & publish',
  Write: 'Write & edit',
  Website: 'Website',
  Reports: 'Reports',
  Team: 'Team & training',
  Admin: 'Admin',
};
const PERFORMANCE_VIEWS: string[] = ['overall', 'seo', 'aeo', 'geo', 'sxo'];
const isTab = (v: string | null): v is TabKey => !!v && TABS.some((t) => t.key === v);
const PAGE_LABELS: Record<string, string> = Object.fromEntries(TABS.map((t) => [t.key, t.label]));

// Where the sidebar list was scrolled to. Kept outside the component, so it survives anything that
// mounts the list again (the phone sidebar is a sheet that is made afresh every time it opens, and
// the list is rebuilt while the session loads), which used to put it back at the top.
let sidebarScroll = 0;

// Keeps the sidebar's scroll position across page switches and keeps the open page's item in view.
function useSidebarScroll(shown: string) {
  const el = useRef<HTMLDivElement | null>(null);
  const restore = useCallback(() => {
    const box = el.current;
    if (!box) return;
    if (Math.abs(box.scrollTop - sidebarScroll) > 1) box.scrollTop = sidebarScroll;
    const active = box.querySelector<HTMLElement>('[data-active]');
    if (active) {
      const a = active.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      // Only when the item is out of view, and only as far as needed (like normal tabs).
      if (a.top < b.top || a.bottom > b.bottom) active.scrollIntoView({ block: 'nearest' });
    }
  }, []);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      el.current = node;
      if (node) requestAnimationFrame(restore);
    },
    [restore],
  );
  useEffect(() => {
    const id = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(id);
  }, [shown, restore]);
  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    sidebarScroll = e.currentTarget.scrollTop;
  }, []);
  return [attach, onScroll] as const;
}

// On a phone the sidebar is a sheet over the page: it closes when a page is picked.
function useCloseOnPick() {
  const { isMobile, setOpenMobile } = useSidebar();
  return useCallback(() => {
    if (isMobile) setOpenMobile(false);
  }, [isMobile, setOpenMobile]);
}

function SidebarPages({ children, shown }: { children: React.ReactNode; shown: string }) {
  const [attach, onScroll] = useSidebarScroll(shown);
  return (
    <SidebarContent ref={attach} onScroll={onScroll}>
      {children}
    </SidebarContent>
  );
}

function PageButton({ onPick, ...props }: React.ComponentProps<typeof SidebarMenuButton> & { onPick: () => void }) {
  const close = useCloseOnPick();
  return (
    <SidebarMenuButton
      {...props}
      onClick={() => {
        onPick();
        close();
      }}
    />
  );
}

export default function Dashboard() {
  const params = useSearchParams();
  const { data: session } = useSession();
  const initial = params.get('tab');
  const [tab, setTabState] = useState<TabKey>(isTab(initial) ? initial : 'home');
  const [find, setFind] = useState('');
  const [askText, setAskText] = useState('');
  // Bumped by the Refresh button: the open tab is mounted again, so it loads fresh data.
  const [reloadKey, setReloadKey] = useState(0);
  const [assistantSeed, setAssistantSeed] = useState<{ text: string; nonce: number } | null>(null);
  // A page mounts on first visit and then stays mounted (hidden), so coming back is instant and a
  // running generation keeps its progress and Stop button while you look at another page.
  const [visited, setVisited] = useState<Set<string>>(() => new Set([isTab(initial) ? initial : 'home']));
  const [socialLink, setSocialLink] = useState<{ social: string | null; socialLabel: string } | null>(null);
  useEffect(() => { fetch('/api/links').then((r) => r.json()).then(setSocialLink).catch(() => {}); }, []);

  // Links such as /?tab=drafts from inside a page switch the open page too, and so does Back/Forward
  // (a URL with no tab is Home).
  const paramTab = params.get('tab');
  useEffect(() => {
    const want: TabKey = isTab(paramTab) ? paramTab : 'home';
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (want !== tab) setTabState(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramTab]);


  function setTab(next: string) {
    if (!isTab(next)) return;
    setTabState(next);
    // A plain history entry: no server round trip for a sidebar click (useSearchParams stays in sync),
    // and Back returns to the previous page.
    if (params.get('tab') !== next) window.history.pushState(null, '', `/?tab=${next}`);
  }

  function askAssistant(e: FormEvent) {
    e.preventDefault();
    const text = askText.trim();
    if (!text) return;
    setAskText('');
    setTab('assistant');
    setAssistantSeed({ text, nonce: Date.now() });
  }

  const who = useRole();
  // The daily training gate (lib/trainingGate.ts): until today's lessons are read and today's tests
  // submitted, only Team Training (and sign out) opens. Fails open: no answer means not locked.
  const [gate, setGate] = useState<{ locked: boolean; unread: any[]; openTests: any[]; notice: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    const check = () =>
      fetch('/api/associate-training?gate=1')
        .then((r) => (r.ok ? r.json() : null))
        .then((g) => alive && setGate(g))
        .catch(() => {});
    check();
    const t = setInterval(check, 60000);
    window.addEventListener('training-updated', check);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener('training-updated', check);
    };
  }, []);
  const locked = Boolean(gate?.locked);
  // Read once when the page loads (the clock is not read during render).
  // Before the session loads, the role's default pages (lib/permissions.ts, the one list).
  // While the training gate is on, Team Training opens even for a role whose page access leaves it
  // out: it is the only way to unlock the dashboard.
  const visible = (key: string) => (locked && key === 'associates') || (who.loaded ? who.sees(key) : defaultAccess(who.role).pages.includes(key));
  // A page the role cannot see (for example from an old link) falls back to Home.
  const shown: TabKey = locked ? 'associates' : who.loaded && !visible(tab) ? 'home' : tab;
  const current = TABS.find((t) => t.key === shown)!;
  // The page shown (also when the training gate forces Team Training) mounts on first visit.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisited((v) => (v.has(shown) ? v : new Set(v).add(shown)));
  }, [shown]);
  // Active time on the dashboard, by page, for the admin's Time on dashboard page.
  useTimeTracker(shown, !!session?.user?.email);

  return (
    <SidebarProvider>
      <ConsentGate />
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <div className="flex items-center gap-2 px-1 py-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-icon-512.png" alt="USAIndiaCFO" className="size-8 shrink-0 rounded-md" />
            <div className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate font-semibold">Growth Center</span>
              <span className="truncate text-xs text-[#E8B04B]">SEO &amp; Content Automation</span>
            </div>
          </div>
        </SidebarHeader>
        <SidebarPages shown={shown}>
          <div className="px-2 pt-1 group-data-[collapsible=icon]:hidden">
            <SidebarInput placeholder="Find a page…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a page" />
          </div>
          {GROUPS.map((g) => {
            const q = find.trim().toLowerCase();
            const items = TABS.filter((t) => t.group === g && visible(t.key) && (!q || `${t.label} ${t.hint} ${GROUP_LABEL[g]}`.toLowerCase().includes(q)));
            if (!items.length) return null;
            return (
              <SidebarGroup key={g}>
                <SidebarGroupLabel>{GROUP_LABEL[g]}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {items.map((t) => (
                      <SidebarMenuItem key={t.key}>
                        <PageButton
                          isActive={shown === t.key}
                          tooltip={`${t.label}: ${t.hint}`}
                          title={locked && t.key !== 'associates' ? "Finish today's training to open the dashboard" : t.hint}
                          aria-disabled={locked && t.key !== 'associates'}
                          className={locked && t.key !== 'associates' ? 'opacity-50' : undefined}
                          onPick={() => setTab(t.key)}
                        >
                          <t.icon />
                          <span>{t.label}</span>
                        </PageButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          })}
        </SidebarPages>
        <SidebarFooter>
          {socialLink?.social && (
            <a
              href={socialLink.social}
              className="flex items-center gap-2 rounded-md px-2 py-2 text-xs text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
              title={`Open the ${socialLink.socialLabel} dashboard in this tab`}
            >
              <Share2 className="size-4 shrink-0" />
              <span className="truncate group-data-[collapsible=icon]:hidden">{socialLink.socialLabel}</span>
            </a>
          )}
          <div className="flex items-center gap-2 px-1 group-data-[collapsible=icon]:hidden">
            <div className="min-w-0 flex-1 text-xs">
              <div className="truncate font-medium">{session?.user?.name}</div>
              <div className="truncate text-sidebar-foreground/60">{session?.user?.email}</div>
              {process.env.NEXT_PUBLIC_BUILD_TIME && (
                <div className="truncate text-sidebar-foreground/60" title="When this version of the dashboard was built">
                  Version: {new Date(process.env.NEXT_PUBLIC_BUILD_TIME).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST
                </div>
              )}
            </div>
            <Button variant="ghost" size="icon" aria-label="Sign out" className="text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => signOut({ callbackUrl: '/login' })}>
              <LogOut className="size-4" />
            </Button>
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-5" />
          <h1 className="hidden shrink-0 text-sm font-semibold sm:block">{current.label}</h1>
          <form onSubmit={askAssistant} className="ml-auto flex w-full max-w-xl items-center gap-2 sm:ml-4">
            <div className="relative w-full">
              <Sparkles className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                placeholder="Ask anything, or ask for a Word file of your blog with SEO and links added"
                aria-label="Ask the assistant"
                className="pl-8"
              />
            </div>
          </form>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            aria-label="Refresh this page"
            title="Load the latest data on this page"
            onClick={() => (tab === 'assistant' ? window.location.reload() : setReloadKey((k) => k + 1))}
          >
            <RefreshCw className="size-4" />
            <span className="hidden md:inline">Refresh</span>
          </Button>
          <StatusLight />
          <ThemeToggle />
        </header>
        {/* Strategy and blog progress, visible from every tab. */}
        {/* Stays under the header while you scroll, so running work is always in view. */}
        <div className="sticky top-14 z-10">
          <JobProgress key={`jobs-${reloadKey}`} onOpen={(kind) => setTab(kind === 'settings' ? 'settings' : kind === 'blog' ? 'keywords' : kind === 'audit' || kind === 'rewrite' ? 'audit' : kind === 'activity' ? 'activity' : 'strategy')} />
        </div>

        <main className="min-w-0 flex-1 p-3 sm:p-6">
          <ZohoConnect />
          {who.blocked && (
            <div className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm font-medium">
              Your account is blocked from taking actions. You can still look around. Ask an admin or your manager to unblock you.
            </div>
          )}
          {locked && (
            <div className="mb-4 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
              <div className="font-semibold">Finish today&apos;s training to open the dashboard</div>
              <div className="text-muted-foreground">
                {[gate?.unread?.length ? `Read ${gate.unread.length} lesson(s): ${gate.unread.map((l: any) => l.track).join(', ')}` : '', gate?.openTests?.length ? `submit ${gate.openTests.length} test(s)` : ''].filter(Boolean).join(', then ')}. The other pages open as soon as you are done. You can still sign out.
              </div>
            </div>
          )}
          {!locked && shown !== tab && (
            <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {TABS.find((t) => t.key === tab)?.label || 'That page'} is not open to your role, so Home is shown instead. Ask an admin if you need it.
            </div>
          )}
          {/* Kept mounted (just hidden) so a running conversation keeps streaming while you look at other tabs. */}
          {shown !== 'assistant' && <PageJump key={`jump-${shown}-${reloadKey}`} rootId={`tab-${shown}`} />}
          <div className={shown === 'assistant' ? 'block' : 'hidden'}>
            <TabBoundary name="assistant"><AssistantTab seed={assistantSeed} /></TabBoundary>
          </div>
          {/* Everything except the Assistant reloads when Refresh is pressed. Visited pages stay
              mounted but hidden, so switching back shows them at once. */}
          <div key={`tabs-${reloadKey}`} className="contents">
          {[...visited].filter((k) => k !== 'assistant' && visible(k)).map((k) => (
            <div key={k} id={`tab-${k}`} className={shown === k ? 'block' : 'hidden'}>
              <TabBoundary name={k}>
              {k === 'home' && <HomeTab />}
              {k === 'topics' && <TopicsTab />}
              {k === 'calendar' && <MonthRunning standalone />}
              {k === 'associates' && <AssociateTrainingTab />}
              {k === 'learning' && <LearningTab />}
              {k === 'sitecontent' && <WebsiteContentTab />}
              {k === 'keywords' && <KeywordsTab />}
              {k === 'drafts' && <DraftsTab />}
              {k === 'audit' && <AuditTab />}
              {k === 'renewal' && <RenewalTab />}
              {k === 'strategy' && <StrategyTab active={shown === 'strategy'} />}
              {PERFORMANCE_VIEWS.includes(k) && <PerformanceTab view={k as 'overall' | 'seo' | 'aeo' | 'geo' | 'sxo'} onOpen={setTab} />}
              {k === 'training' && <TrainingTab />}
              {k === 'meetings' && <MeetingsTab />}
              {k === 'revenue' && <RevenueTab />}
              {k === 'activity' && (
                <>
                  {/* Time on dashboard: above the Activity Log, for the admin only (others who see the log do not). */}
                  {who.loaded && who.role === 'admin' && (
                    <div className="mb-6">
                      <UsageTab labels={PAGE_LABELS} />
                    </div>
                  )}
                  <ActivityTab />
                </>
              )}
              {k === 'settings' && <SettingsTab />}
              {k === 'seolab' && <SeoLabTab />}
              {k === 'team' && <TeamTab />}
              {k === 'guide' && <GuideTab tabs={TABS} groups={GROUP_LABEL} onOpen={setTab} />}
              </TabBoundary>
            </div>
          ))}
          </div>
        </main>
      </SidebarInset>
      {/* The assistant's octopus peeks in from a screen edge now and then, on every page. */}
      <PeekingOctopus onClick={() => setTab('assistant')} />
    </SidebarProvider>
  );
}
