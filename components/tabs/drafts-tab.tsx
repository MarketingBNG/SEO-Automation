'use client';

import { PublishChecklist } from '@/components/shared/publish-checklist';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { BarChart3, CalendarClock, CheckCircle2, Download, ExternalLink, FileUp, FolderOpen, Loader2, Save, Send, ThumbsDown, ThumbsUp, Trash2, Upload, X } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { ArticleImages } from '@/components/shared/article-images';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { safeHref } from '@/components/shared/article';
import { EditableArticle } from '@/components/shared/editable-article';
import { BlogAnalytics, BlogTable, KeywordPanel } from '@/components/shared/blog-insights';
import { StatusBadge } from '@/components/shared/status-badge';
import { PeopleAlsoAskList } from '@/components/shared/people-also-ask';
import { DataTable, FieldLabel, NativeSelect, TD, TD_MUTED } from '@/components/shared/content-ui';
import { jobsChanged } from '@/components/shared/job-progress';
import { OriginLabel } from '@/components/shared/origin-details';
import { useRole } from '@/hooks/use-role';
import { useSiteStatus } from '@/hooks/use-site-status';
import DraftChanges from '@/components/shared/draft-changes';
import { PostMyBlog } from '@/components/shared/post-my-blog';
import { BannerEditor } from '@/components/shared/banner-editor';
import { BannerDesigner } from '@/components/shared/banner-designer';

export { PeopleAlsoAskList };

const PREVIEW_BOX = 'overflow-y-auto rounded-lg border bg-muted/30 p-3 text-sm';

export default function DraftsTab() {
  const params = useSearchParams();
  const router = useRouter();
  // A link such as /?tab=drafts&draft=12 (from Monthly Strategy or Home) opens that draft.
  const wanted = Number(params.get('draft')) || null;
  const [drafts, setDrafts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<any>(wanted);
  const [analyticsPost, setAnalyticsPost] = useState<any>(null);
  const [showPerf, setShowPerf] = useState(false);
  // Bumped when a list-row "Check and fix" finishes, so the open editor reads the fixed article.
  const [editorReload, setEditorReload] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wanted) setOpenId(wanted);
  }, [wanted]);

  const load = useCallback(async () => {
    const j = await fetch('/api/drafts/list').then((r) => r.json()).catch(() => null);
    setDrafts(Array.isArray(j) ? j : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- same effect as the old app
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <PostMyBlog onSaved={load} />
      <Card>
        <CardContent>
          <DataTable head={['Title / Keyword', 'Production', 'Status', 'Words', 'Updated', '']}>
            {drafts.map((d) => (
              <tr key={d.id}>
                <td className={TD}>
                  <div className="font-medium">{d.title || <span className="font-normal text-muted-foreground">(untitled)</span>}</div>
                  <div className="text-xs text-muted-foreground">{d.keyword}</div>
                  {d.origin && (
                    <OriginLabel
                      label="Created by dashboard"
                      lines={[
                        `Written by the dashboard from the ${d.origin.source}, ${d.origin.created}.`,
                        d.origin.rewrites ? `Rewritten ${d.origin.rewrites} time(s) after a reviewer's feedback${d.origin.rejectedBy ? ` (last rejected by ${d.origin.rejectedBy})` : ''}.` : 'Not rewritten after review.',
                        d.origin.autoRepairs ? `Fixed automatically ${d.origin.autoRepairs} time(s) before review.` : 'Passed the checks on the first try.',
                        d.status === 'approved' || d.origin.reviewedBy ? `Approved${d.origin.reviewedBy ? ` by ${d.origin.reviewedBy}` : ''}.` : d.status === 'published' ? 'Approved.' : `Review: ${d.status.replace('_', ' ')}.`,
                        d.origin.websiteDate,
                        ...(d.origin.onWebsite ? [`On the website: ${d.origin.onWebsite}`] : []),
                      ]}
                    />
                  )}
                </td>
                <td className={TD}>
                  {d.production_state && (
                    <StatusBadge status={d.production_state === 'READY_FOR_REVIEW' ? 'approved' : 'failed'}>
                      {d.production_state.replace(/_/g, ' ')}
                    </StatusBadge>
                  )}
                  {d.attention && (
                    <div className="mt-1 max-w-xs space-y-1 text-xs text-muted-foreground" title={d.attention.first.join('\n\n')}>
                      <div>{d.attention.summary} Open the draft to see each one.</div>
                      <RecheckIssues id={d.id} count={d.attention.count} onDone={() => { load(); if (d.id === openId) setEditorReload((n) => n + 1); }} compact />
                    </div>
                  )}
                </td>
                <td className={TD}>
                  <StatusBadge status={d.status}>{d.status.replace('_', ' ')}</StatusBadge>
                </td>
                <td className={`${TD_MUTED} tabular-nums`}>{d.word_count || '-'}</td>
                <td className={`${TD_MUTED} whitespace-nowrap`}>{d.updated_at}</td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1">
                    <Button variant="outline" size="sm" onClick={() => setOpenId(d.id)}>
                      <FolderOpen />
                      Open
                    </Button>
                    <a href={`/api/drafts/${d.id}/download`} download className={buttonVariants({ variant: 'outline', size: 'sm' })} title="The blog as a Word file, laid out as it will be published">
                      <Download />
                      Download Word
                    </a>
                  </div>
                </td>
              </tr>
            ))}
            {drafts.length === 0 && (
              <tr>
                <td colSpan={6} className={TD_MUTED}>{loading ? 'Loading…' : 'No drafts yet. Write one from the "Write a blog" page.'}</td>
              </tr>
            )}
          </DataTable>
        </CardContent>
      </Card>

      {openId && (
        <DraftEditor
          draftId={openId}
          onClose={() => {
            setOpenId(null);
            if (wanted) router.replace('/?tab=drafts', { scroll: false });
          }}
          onChange={load}
          reloadKey={editorReload}
        />
      )}

      {/* The all-blogs Google table asks Search Console and the website, so it loads only when wanted. */}
      {showPerf ? (
        <BlogTable onOpen={(r) => setAnalyticsPost(r)} />
      ) : (
        <Button variant="outline" onClick={() => setShowPerf(true)}>
          <BarChart3 />
          Show how each published blog performs
        </Button>
      )}
      {/* Per-blog analytics opens in a dialog on top of the page, so the click always shows it. */}
      <Dialog open={!!analyticsPost} onOpenChange={(open) => !open && setAnalyticsPost(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{analyticsPost?.title}</DialogTitle>
          </DialogHeader>
          {analyticsPost && <BlogAnalytics key={analyticsPost.url} url={analyticsPost.url} title="" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NoteList({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-sm text-muted-foreground">{heading}</div>
      <div className={PREVIEW_BOX} style={{ maxHeight: 150 }}>
        <ul className="m-0 list-disc pl-[18px]">{children}</ul>
      </div>
    </div>
  );
}

function DraftEditor({ draftId, onClose, onChange, reloadKey = 0 }: { draftId: any; onClose: () => void; onChange: () => void; reloadKey?: number }) {
  const [draft, setDraft] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [meta, setMeta] = useState('');
  const [content, setContent] = useState('');
  const canPublishNow = useRole().can('blog.publish_now');
  const canWork = useRole().can('content.work');
  // The saved version the Title / Meta / Content boxes started from. Save sends the hash of its words,
  // so a save never writes old text over a newer one (the issue fixer, Claude Code, another reviewer);
  // a new cover meanwhile is not a conflict.
  const baseRef = useRef<{ updated_at: any; text_hash?: string; title: string; meta: string; content: string } | null>(null);
  const boxesRef = useRef({ title, meta, content });
  useEffect(() => {
    boxesRef.current = { title, meta, content };
  }, [title, meta, content]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [coverAlt, setCoverAlt] = useState('');
  const [wordNote, setWordNote] = useState('');
  // The boxes hold a Word file not yet saved: the save is recorded as an upload, not an edit.
  const [fromWord, setFromWord] = useState(false);
  const wordInput = useRef<HTMLInputElement>(null);
  // Publishing takes a while (images, cover, the website): a bar with the step and the time, then
  // what the website really holds (live or not, the address, the FAQ format), read back from it.
  const [pub, setPub] = useState<{ state: 'running' | 'done' | 'error'; started: number; text: string; check?: any; url?: string } | null>(null);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (pub?.state !== 'running') return;
    const started = Date.now();
    const t = setInterval(() => setSecs(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, [pub?.state]);

  const [chosenWpStatus, setWpStatus] = useState('publish');
  // Admin and manager: publish without the CA/CPA reviewer name and the paid originality check.
  const [skipChecks, setSkipChecks] = useState(false);
  // A hidden website draft only while the website keeps drafts hidden (SITE_CONNECTOR_DRAFTS=on).
  const { draftsAllowed } = useSiteStatus();
  const wpStatus = draftsAllowed ? chosenWpStatus : 'publish';
  // The publish checklist (Author, Title, Blog text, Banner): Approve and Publish wait for it.
  const [checkReady, setCheckReady] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  // resetFields=false refreshes the draft's status, facts and image but keeps whatever is typed in
  // the Title / Meta / Content boxes, so marking a fact or uploading a creative never drops edits.
  // Boxes with nothing typed in them always take the saved text.
  const loadDraft = useCallback(async (resetFields = true) => {
    const res = await fetch(`/api/drafts/${draftId}`).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok || json.error) {
      const why = json.error || (res ? (res.status === 404 ? 'Draft not found' : `Could not load the draft (HTTP ${res.status}).`) : 'Could not reach the server.');
      setMessage(why);
      setLoadError(why);
      return null;
    }
    setLoadError('');
    setDraft(json);
    const saved = { updated_at: json.updated_at, text_hash: json.text_hash, title: json.title || '', meta: json.meta_description || '', content: json.content_html || '' };
    const base = baseRef.current;
    const boxes = boxesRef.current;
    const untouched = base && boxes.title === base.title && boxes.meta === base.meta && boxes.content === base.content;
    if (resetFields || untouched) {
      setTitle(saved.title);
      setMeta(saved.meta);
      setContent(saved.content);
      baseRef.current = saved;
    } else if (base && saved.title === base.title && saved.meta === base.meta && saved.content === base.content) {
      // Only something other than the words changed (cover, status): the boxes are still current.
      baseRef.current = saved;
    }
    if (resetFields) setCoverAlt(json.cover_alt || '');
    return json;
  }, [draftId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- same effect as the old app
    setMessage('');
    loadDraft();
  }, [loadDraft]);

  // Opened (Open in the list, or a link from another page): bring the editor into view once it has
  // loaded. It used to scroll at once, while only the "Loading" line was there, so nothing moved.
  const scrolledFor = useRef<any>(null);
  const loadedId = draft?.id;
  useEffect(() => {
    if (!loadedId || scrolledFor.current === draftId) return;
    scrolledFor.current = draftId;
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [loadedId, draftId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the draft again after a list-row fix
    if (reloadKey) loadDraft(false);
  }, [reloadKey, loadDraft]);

  async function verifyFact(factId: any, status: string) {
    setMessage('');
    const res = await fetch(`/api/facts/${factId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      // Reviewer is recorded server-side as the signed-in user (was hardcoded to one name).
      body: JSON.stringify({ status }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const j = res ? await res.json().catch(() => ({})) : {};
      setMessage(`Could not mark the fact: ${j.error || (res ? `HTTP ${res.status}` : 'the server could not be reached')}`);
    }
    loadDraft(false);
  }

  if (!draft && loadError) {
    return (
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-destructive">{loadError}</span>
          <Button variant="outline" size="sm" onClick={() => loadDraft()}>Try again</Button>
          <Button variant="outline" size="sm" onClick={onClose}>
            <X />
            Close
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!draft) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading…
        </CardContent>
      </Card>
    );
  }

  // Publishing sends the saved copy, so it waits until the boxes match what is saved.
  const dirty =
    title !== (draft.title || '') || meta !== (draft.meta_description || '') || content !== (draft.content_html || '');
  // Live before its calendar slot needs "Publish now" access, the same as on the calendar.
  const scheduledEarly = wpStatus === 'publish' && Boolean(draft.schedule) && draft.schedule.status !== 'published' && !draft.wp_post_url;

  async function save(status: string | null) {
    setSaving(true);
    setMessage('');
    setWordNote('');
    try {
      const sent = { title, meta, content };
      const res = await fetch(`/api/drafts/${draft.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, meta_description: meta, content_html: content, status, if_text_hash: baseRef.current?.text_hash, change_source: fromWord ? 'word' : undefined }),
      });
      const json = await res.json().catch(() => ({ error: `The server did not answer properly (HTTP ${res.status}).` }));
      if (res.status === 409) {
        if (window.confirm('This draft was changed after you opened it (by the issue fixer, Claude Code or another reviewer), so your copy was not saved.\n\nLoad the saved version into the boxes? Anything you typed here is replaced.')) {
          await loadDraft(true);
          setMessage('Loaded the saved version. Check it, then save or approve again.');
        } else {
          setMessage('Not saved: the draft was changed after you opened it. Copy what you typed, then reload the draft.');
        }
        return;
      }
      if (!res.ok) throw new Error(json.error);
      baseRef.current = { updated_at: json.updated_at, text_hash: json.text_hash, ...sent };
      setFromWord(false);
      onChange();
      // The server now holds what was sent, so keep the boxes (anything typed meanwhile stays).
      const fresh = await loadDraft(false);
      if (status === 'approved') {
        const plan = fresh?.schedule?.publish_plan;
        setMessage(
          json.calendar
            ? `Approved. ${json.calendar}`
            : plan
              ? `Approved. ${plan.headline}. ${plan.detail}`
              : 'Approved. This blog is not on the monthly calendar, so nothing publishes on its own: use "Publish to the website" below when you are ready.'
        );
      } else {
        setMessage(status ? `Marked as ${status}.` : 'Saved.');
      }
    } catch (err: any) {
      setMessage('Error: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  // A Word file (usually the downloaded one, edited) replaces the title, meta and article in the
  // boxes. Nothing is saved until Save changes or Approve, so the preview can be checked first.
  async function uploadWord(file: File) {
    if (dirty && !window.confirm('Replace your unsaved changes with the Word file?')) return;
    setSaving(true);
    setWordNote('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/drafts/${draft.id}/word`, { method: 'POST', body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Upload failed (${res.status})`);
      setTitle(json.title || '');
      setMeta(json.meta_description || '');
      setContent(json.content_html || '');
      setFromWord(true);
      if (json.cover_changed) {
        onChange();
        loadDraft(false);
      }
      setWordNote(['Loaded from the Word file. Check the preview, then press Save changes (or Approve). Nothing is saved until you do.', json.changes ? `Compared with the saved blog: ${json.changes}` : 'The words are the same as the saved blog.', ...(json.notes || [])].join(' '));
    } catch (err: any) {
      setWordNote('Error: ' + err.message);
    } finally {
      setSaving(false);
      if (wordInput.current) wordInput.current.value = '';
    }
  }

  async function saveCoverAlt() {
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch(`/api/drafts/${draft.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cover_alt: coverAlt }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setMessage('Cover alt text saved. It goes to the website with the image when the blog publishes.');
      loadDraft(false);
    } catch (err: any) {
      setMessage('Error: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteDraft() {
    const live = draft.wp_post_url ? '\n\nThis blog is already on the website. The website post will NOT be deleted; ask the website developer to remove it if you want it gone.' : '';
    if (!window.confirm(`Delete this draft?\n\n"${draft.title || 'Untitled'}"\n\nThe draft, its facts and image links are removed for good. ${draft.schedule ? 'The monthly calendar writes this blog again on its own.' : draft.kind === 'article' || draft.wp_post_url ? 'The keyword is not queued again.' : `The keyword "${draft.keyword || ''}" goes back to the pending queue so it can be written again (a blog started from Topics & News is started again there instead).`}${live}`)) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
      onChange();
      onClose();
    } catch (err: any) {
      setMessage('Could not delete: ' + err.message);
      setSaving(false);
    }
  }

  async function uploadImage() {
    if (!imageFile) return;
    setSaving(true);
    setMessage('');
    try {
      const fd = new FormData();
      fd.append('image', imageFile);
      fd.append('alt', coverAlt);
      const res = await fetch(`/api/drafts/${draft.id}/image`, { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setMessage('Cover uploaded.');
      setImageFile(null);
      onChange();
      loadDraft(false);
    } catch (err: any) {
      setMessage('Error: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    setSaving(true);
    setMessage('');
    setSecs(0);
    setPub({ state: 'running', started: 0, text: 'Sending to the website' });
    try {
      const res = await fetch(`/api/drafts/${draft.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wpStatus, ...(skipChecks && canPublishNow ? { skipChecks: true } : {}) }),
      });
      const json = await res.json().catch(() => ({ error: `The server did not answer properly (HTTP ${res.status}).` }));
      if (!res.ok) throw new Error(json.error);
      jobsChanged();
      setPub({ state: 'done', started: 0, text: wpStatus === 'publish' ? 'Done' : 'Sent to the website as a hidden draft', check: json.check, url: json.wpPostUrl });
      onChange();
      loadDraft(false);
    } catch (err: any) {
      setPub({ state: 'error', started: 0, text: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={topRef} className="scroll-mt-16">
    <Card className="ring-2 ring-primary/20">
      <CardHeader>
        <CardTitle>
          {draft.title || 'Untitled draft'}
          <div className="mt-0.5 text-sm font-normal text-muted-foreground">{draft.kind === 'article' ? 'LinkedIn article · ' : ''}Keyword: {draft.keyword}</div>
        </CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" onClick={onClose}>
            <X />
            Close
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {draft.production_state && (
            <StatusBadge status={draft.production_state === 'READY_FOR_REVIEW' ? 'approved' : 'failed'}>
              {draft.production_state.replace(/_/g, ' ')}
            </StatusBadge>
          )}
          <span className="text-muted-foreground">{draft.word_count} words</span>
          <span className="text-muted-foreground">{draft.repair_attempts} auto-repair attempt(s)</span>
        </div>

        <GoesLive draft={draft} onChanged={() => { onChange(); loadDraft(false); }} />

        <DraftChanges draftId={draft.id} stamp={String(draft.updated_at || '')} canEdit={canWork} dirty={dirty} published={draft.status === 'published'} onChanged={() => { onChange(); loadDraft(true); }} />

        {draft.production_state === 'NEEDS_ATTENTION' && draft.validation_issues && (
          <>
            <NoteList heading="Unresolved issues after auto-repair (fix manually before approving):">
              {JSON.parse(draft.validation_issues).map((issue: string, i: number) => (
                <li key={i}>{issue}</li>
              ))}
            </NoteList>
            <RecheckIssues
              id={draft.id}
              count={JSON.parse(draft.validation_issues).length}
              fixBlocked={dirty ? 'Save your changes first: the fix rewrites the saved article.' : ''}
              onDone={(fixed) => {
                onChange();
                // The fixed article is saved on the server: show it, unless the reviewer keeps what they typed.
                loadDraft(fixed && dirty ? window.confirm('The fixed article was saved. Load it into the boxes? Your unsaved changes are replaced.') : false);
              }}
            />
          </>
        )}

        {draft.validation_warnings && JSON.parse(draft.validation_warnings).length > 0 && (
          <NoteList heading="Reviewer notes (not blocking, worth a look before approving):">
            {JSON.parse(draft.validation_warnings).map((w: string, i: number) => (
              <li key={i}>{w}</li>
            ))}
          </NoteList>
        )}

        <PeopleAlsoAskList
          items={draft.people_also_ask}
          label={'Google "People also ask" questions for this keyword (✓ = used in the FAQ)'}
        />

        <KeywordPanel draftId={draftId} refreshKey={draft.updated_at} />

        {draft.facts && draft.facts.length > 0 && (
          <div>
            <div className="mb-1 text-sm text-muted-foreground">Facts Register: verify each hard claim before approving:</div>
            <DataTable head={['Claim', 'Source', 'Jurisdiction', 'Status', '']}>
              {draft.facts.map((f: any) => (
                <tr key={f.id}>
                  <td className={TD}>{f.claim}</td>
                  <td className={TD_MUTED}>
                    {safeHref(f.source_url) ? (
                      <a href={safeHref(f.source_url)} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                        {f.source_name || f.source_url}
                      </a>
                    ) : (
                      f.source_name || <span className="text-destructive">no source</span>
                    )}
                  </td>
                  <td className={TD_MUTED}>{f.jurisdiction}</td>
                  <td className={TD}>
                    <StatusBadge status={f.status === 'verified' ? 'approved' : 'pending'}>{f.status}</StatusBadge>
                  </td>
                  <td className={TD}>
                    {f.status !== 'verified' && (
                      <Button variant="outline" size="sm" onClick={() => verifyFact(f.id, 'verified')}>
                        <CheckCircle2 />
                        Mark verified
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          </div>
        )}

        {draft.linkedin_post && (
          <div>
            <div className="mb-1 text-sm text-muted-foreground">LinkedIn post for this blog (copy it after publishing; the link is filled in once it is live):</div>
            <div className={`${PREVIEW_BOX} whitespace-pre-wrap`} style={{ maxHeight: 180 }}>
              {draft.linkedin_post}
            </div>
            <Button size="sm" variant="outline" className="mt-1" onClick={() => navigator.clipboard.writeText(draft.linkedin_post).catch(() => {})}>
              Copy LinkedIn post
            </Button>
          </div>
        )}

        {draft.research_notes && (
          <div>
            <div className="mb-1 text-sm text-muted-foreground">Research notes (for your review only, not published):</div>
            <div className={`${PREVIEW_BOX} whitespace-pre-wrap`} style={{ maxHeight: 150 }}>
              {draft.research_notes}
            </div>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div>
              <FieldLabel>Title</FieldLabel>
              <Input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Meta description</FieldLabel>
              <Input type="text" value={meta} onChange={(e) => setMeta(e.target.value)} />
            </div>
            {/* The raw HTML is long, so it stays folded until someone needs to edit it. */}
            <details className="rounded-lg border p-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Edit content (HTML){dirty ? ' · unsaved changes' : ''}</summary>
              <Textarea rows={12} className="mt-2 h-72 font-mono text-xs [field-sizing:fixed]" value={content} onChange={(e) => setContent(e.target.value)} />
            </details>
          </div>
          <div className="flex min-w-0 flex-col">
            <FieldLabel>Preview (click in it to edit, then Save changes)</FieldLabel>
            <EditableArticle
              className={`prose-article ${PREVIEW_BOX} max-h-[480px] flex-1 cursor-text bg-background outline-none focus:ring-2 focus:ring-primary/40`}
              html={content}
              onChange={setContent}
            />
          </div>
        </div>

        {draft.kind !== 'article' && (
          <PublishChecklist draftId={draft.id} version={`${draft.updated_at}|${draft.text_hash}|${draft.author || ''}|${draft.featured_image_path || ''}|${draft.cover_alt || ''}`} onReady={setCheckReady} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => save(null)} disabled={saving}>
            <Save />
            Save changes
          </Button>
          {dirty && <span className="text-sm text-amber-600 dark:text-amber-400">Unsaved changes</span>}
          {draft.status !== 'approved' && draft.status !== 'published' && (
            <>
              <Button
                className="bg-emerald-600 text-white hover:bg-emerald-600/90"
                onClick={() => save('approved')}
                disabled={saving || (draft.kind !== 'article' && (!checkReady || dirty))}
                title={draft.kind !== 'article' && dirty ? 'Save your changes first, then tick the checklist' : draft.kind !== 'article' && !checkReady ? 'Tick the publish checklist first' : undefined}
              >
                <ThumbsUp />
                Approve
              </Button>
              <Button variant="destructive" onClick={() => save('rejected')} disabled={saving}>
                <ThumbsDown />
                Reject
              </Button>
            </>
          )}
          <input ref={wordInput} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={(e) => e.target.files?.[0] && uploadWord(e.target.files[0])} />
          <Button variant="outline" onClick={() => wordInput.current?.click()} disabled={saving} title="Replace the whole blog with a Word file, for example the downloaded one after editing it in Word. The preview shows it before anything is saved.">
            <FileUp />
            Upload Word
          </Button>
          <a href={`/api/drafts/${draft.id}/download`} download className={buttonVariants({ variant: 'outline' })} title={dirty ? 'The Word file is made from the saved copy. Save first to include your changes.' : 'The blog as a Word file, laid out as it will be published (cover, title, author line, article, FAQ, call to action)'}>
            <Download />
            Download Word
          </a>
          <Button variant="destructive" className="ml-auto" onClick={deleteDraft} disabled={saving}>
            <Trash2 />
            Delete draft
          </Button>
        </div>
        {wordNote && <p className={`text-sm ${wordNote.startsWith('Error') ? 'text-destructive' : 'text-amber-700 dark:text-amber-400'}`}>{wordNote}</p>}

        <Separator />

        <ArticleImages
          draftId={draft.id}
          dirty={dirty}
          published={draft.status === 'published'}
          refreshKey={draft.updated_at || ''}
          onChanged={(msg) => {
            setMessage(msg);
            loadDraft(true);
          }}
        />

        <Separator />

        <div>
          <FieldLabel>Cover (featured image)</FieldLabel>
          <p className="mb-2 text-xs text-muted-foreground">
            {draft.featured_image_path
              ? 'Your uploaded cover. It is shown on the blog page, in listings and on social shares.'
              : `No cover uploaded, so this branded cover (title and author${draft.author ? `, ${draft.author}` : ''}) is used automatically. Upload your own to replace it.`}{' '}
            It goes to the website with the alt text below, so Google reads what the picture shows.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="mb-2 max-h-72 max-w-full rounded-lg border object-contain" src={`/api/drafts/${draft.id}/cover?v=${encodeURIComponent(draft.updated_at || '')}`} alt={draft.cover_alt_shown || 'Cover image'} />
          <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input value={coverAlt} onChange={(e) => setCoverAlt(e.target.value)} maxLength={200} className="sm:max-w-lg" placeholder={`Alt text: what the picture shows. Empty uses the title (${draft.title || 'untitled'})`} aria-label="Cover alt text" />
            <Button variant="outline" onClick={saveCoverAlt} disabled={saving || coverAlt === (draft.cover_alt || '')}>
              Save alt text
            </Button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="file"
              accept="image/*"
              className="sm:max-w-sm"
              onChange={(e) => setImageFile((e.target as HTMLInputElement).files![0])}
            />
            <Button variant="outline" onClick={uploadImage} disabled={!imageFile || saving}>
              <Upload />
              Upload cover
            </Button>
            {!draft.wp_post_url && (
              <Button
                variant="outline"
                disabled={saving}
                title="A new cover in the house design: a different real photo for this topic (or an AI photo when none fits), with the title and logo"
                onClick={async () => {
                  setSaving(true);
                  setMessage('Making a new photo cover…');
                  try {
                    const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST' });
                    const j = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                    setMessage('New photo cover made. Check its alt text below the picture.');
                    loadDraft(false);
                  } catch (e: any) {
                    setMessage('Error: ' + e.message);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                New photo cover
              </Button>
            )}
          </div>
          {!draft.wp_post_url && (
            <div className="mt-3">
              <div className="mb-1 text-sm text-muted-foreground">Change the banner's words or cover old text by hand (no AI). The edited banner replaces this one; check it and tick "Banner checked" before publishing.</div>
              <BannerEditor
                currentUrl={`/api/drafts/${draft.id}/cover?v=${encodeURIComponent(draft.updated_at || '')}`}
                defaults={{ white: draft.banner_text?.white || '', gold: draft.banner_text?.gold || '', byline: draft.banner_text?.byline || '', design: 0 }}
                disabled={saving}
                makeText={async (t) => {
                  const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'text', ...t }) });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                  return j;
                }}
                saveEdited={async (image) => {
                  const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'edited', image }) });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                  return j;
                }}
                choose={async (key) => {
                  const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'use', key }) });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                  setMessage('Edited banner saved. Check it, then tick "Banner checked" in the publish checklist.');
                  loadDraft(false);
                }}
              />
            </div>
          )}
          {!draft.wp_post_url && draft.kind !== 'article' && (
            <div className="mt-3">
              <div className="mb-1 text-sm text-muted-foreground">Design a banner: see it first, then keep it. Publishing uses the banner you choose.</div>
              <BannerDesigner
                currentUrl={`/api/drafts/${draft.id}/cover?v=${encodeURIComponent(draft.updated_at || '')}`}
                currentLabel={draft.featured_image_path ? 'Banner now (chosen)' : 'Banner now (automatic, not chosen yet)'}
                disabled={saving}
                make={async (ask) => {
                  const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'preview', ...ask }) });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                  return j;
                }}
                choose={async (key) => {
                  const res = await fetch(`/api/drafts/${draft.id}/cover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'use', key }) });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
                  setMessage('Banner chosen. Publishing uses it. Check its alt text above.');
                  loadDraft(false);
                }}
              />
            </div>
          )}
        </div>

        {draft.kind === 'article' ? (
          <p className="text-sm text-muted-foreground">This is a LinkedIn article: approve it, place the images, download it as Word or copy the text, and post it on LinkedIn by hand. It is not published to the website.</p>
        ) : (
        <div className="flex flex-wrap items-center gap-2">
          {draftsAllowed && (
            <NativeSelect value={wpStatus} onChange={(e) => setWpStatus(e.target.value)}>
              <option value="publish">Publish live on the website now</option>
              <option value="draft">Send to the website as a hidden draft (NOT live)</option>
            </NativeSelect>
          )}
          <Button onClick={publish} disabled={saving || !(draft.status === 'approved' || (draft.status === 'published' && draft.wp_post_id)) || dirty || (scheduledEarly && !canPublishNow) || (wpStatus === 'publish' && !checkReady)} title={wpStatus === 'publish' && !checkReady ? 'Tick the publish checklist first' : undefined}>
            <Send />
            {draft.wp_post_id ? 'Update the live post' : draft.schedule ? 'Publish now (skips the scheduled slot)' : 'Publish to the website'}
          </Button>
          {canPublishNow && (
            <label className="flex items-center gap-1.5 text-sm" title="Publish without the CA/CPA reviewer name and the paid originality check. Placeholders and AI notes are still checked.">
              <input type="checkbox" checked={skipChecks} onChange={(e) => setSkipChecks(e.target.checked)} />
              Skip checks (reviewer name, originality)
            </label>
          )}
          {draft.wp_post_id && !draft.wp_post_url ? (
            <span className="text-sm text-amber-700 dark:text-amber-400">On the website as a hidden draft only: it is NOT live. Choose &quot;Publish live&quot; to make it live.</span>
          ) : draft.status === 'published' ? (
            <StatusBadge status="published">published</StatusBadge>
          ) : draft.status !== 'approved' ? (
            <span className="text-sm text-muted-foreground">Approve the draft first before publishing.</span>
          ) : dirty ? (
            <span className="text-sm text-muted-foreground">You have unsaved changes. Save them first, then publish.</span>
          ) : scheduledEarly && !canPublishNow ? (
            <span className="text-sm text-muted-foreground">This blog publishes at its calendar slot. Only an admin or a manager can publish it straight away.</span>
          ) : null}
        </div>
        )}
        {draft.kind !== 'article' && pub && <PublishProgress pub={pub} secs={secs} />}

        {draft.wp_post_url && (
          <p className="text-sm text-muted-foreground">
            Already published:{' '}
            <a href={draft.wp_post_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              {draft.wp_post_url}
              <ExternalLink className="size-3" />
            </a>
          </p>
        )}

        {draft.wp_post_url ? (
          <BlogAnalytics url={draft.wp_post_url} keyword={draft.keyword} title={draft.title} />
        ) : (
          <div className="rounded-xl border bg-card p-4">
            <strong>How this blog performs</strong>
            <p className="mt-1 text-sm text-muted-foreground">Not published yet, so there is no Google or GA4 data. Once it is live, its clicks, impressions, position and the keywords it ranks for appear here (new pages take a few days to show up).</p>
          </div>
        )}

        {message && <p className="text-sm text-muted-foreground">{message}</p>}
      </CardContent>
    </Card>
    </div>
  );
}

// A published blog: its author can be changed on the live post (byline and schema too) by an admin or
// a manager, and the change undone while nobody has changed the post since.
function LiveAuthor({ draft, current, names, onChanged }: { draft: any; current: string; names: string[]; onChanged: () => void }) {
  const canChange = useRole().can('blog.publish_now');
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [changeId, setChangeId] = useState<number | null>(null);
  async function change() {
    if (!pick || !window.confirm(`Change the author of the LIVE post to ${pick}? The byline and the article schema change on the website at once.`)) return;
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch(`/api/drafts/${draft.id}/live-author`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ author: pick }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setChangeId(j.changeId);
      setMsg(`Done: the live post is now by ${j.author}.`);
      setPick('');
      onChanged();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    setBusy(true);
    try {
      const res = await fetch('/api/assistant/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changeId }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setChangeId(null);
      setMsg('Undone: the live post has its previous author again.');
      onChanged();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-1">
      <div>
        <span className="text-muted-foreground">Author: </span>
        {current || "the website's default author"}
      </div>
      {canChange && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="rounded-md border bg-background px-2 py-1 text-sm" value={pick} disabled={busy} onChange={(e) => setPick(e.target.value)} aria-label="New author for the live post">
            <option value="">New author…</option>
            {names.filter((n) => n !== current).map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <Button variant="outline" size="sm" disabled={busy || !pick} onClick={change}>
            Change author on the live post
          </Button>
          {changeId && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={undo}>
              Undo
            </Button>
          )}
        </div>
      )}
      {msg && <div className="text-xs text-muted-foreground">{msg}</div>}
    </div>
  );
}

// The partner the blog is published under: picked at random when the draft is written, changeable
// here (one of the names, or a new random pick) until the blog is on the website.
function AuthorPicker({ draft, onChanged }: { draft: any; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const current = draft.author || draft.schedule?.author || '';
  const names: string[] = draft.author_options || [];
  async function set(author: string) {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`/api/drafts/${draft.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ author }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
      onChanged();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (draft.wp_post_url) return <LiveAuthor draft={draft} current={current} names={names} onChanged={onChanged} />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">Author (published under): </span>
      <select className="rounded-md border bg-background px-2 py-1 text-sm" value={names.includes(current) ? current : ''} disabled={busy} onChange={(e) => e.target.value && set(e.target.value)} aria-label="Author">
        {!names.includes(current) && <option value="">{current || 'Not chosen yet (random at publish)'}</option>}
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => set('random')}>
        Pick at random
      </Button>
      {err && <span className="text-destructive">{err}</span>}
    </div>
  );
}

// The cover, the author, the address and when the blog goes live, in one place, so a reviewer
// sees what they are approving.
function GoesLive({ draft, onChanged }: { draft: any; onChanged: () => void }) {
  const s = draft.schedule;
  const plan = s?.publish_plan;
  const headline = plan ? plan.headline : draft.status === 'published' ? 'Published' : draft.status === 'approved' ? 'Approved, waiting for you to publish it' : 'Not scheduled';
  const detail = plan
    ? plan.detail
    : draft.status === 'published'
      ? draft.wp_post_url ? `Live at ${draft.wp_post_url}` : 'Live on the website.'
      : draft.status === 'approved'
        ? 'This blog is not on the monthly calendar, so nothing publishes on its own. Use "Publish to the website" at the bottom.'
        : 'This blog is not on the monthly calendar. Approve it, then publish it with "Publish to the website" at the bottom.';
  return (
    <div className="grid gap-3 rounded-xl border bg-muted/20 p-3 sm:grid-cols-[200px_1fr]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/drafts/${draft.id}/cover?v=${encodeURIComponent(draft.updated_at || '')}`} alt={draft.cover_alt_shown || 'Cover image'} className="w-full rounded-lg border object-cover" />
      <div className="space-y-1 text-sm">
        <div className="flex items-center gap-1.5 font-semibold">
          <CalendarClock className="size-4" />
          What goes live
        </div>
        <div>
          <span className="text-muted-foreground">When: </span>
          <strong>{headline}.</strong>
          {detail && <span className="text-muted-foreground"> {detail}</span>}
        </div>
        <AuthorPicker draft={draft} onChanged={onChanged} />
        {s?.expert_reviewer && <div className="text-muted-foreground">Reviewed by {s.expert_reviewer}</div>}
        <div className="break-all">
          <span className="text-muted-foreground">Address: </span>
          {draft.planned_url}
        </div>
        {s?.cta?.service && (
          <div>
            <span className="text-muted-foreground">Call to action: </span>
            {s.cta.service}
          </div>
        )}
        <div>
          <span className="text-muted-foreground">Cover: </span>
          {draft.featured_image_path ? 'your uploaded image' : 'the branded cover made from the title and author'}. Alt text &quot;{draft.cover_alt_shown}&quot; (change it under Cover, below).
        </div>
        <OriginalityLine draft={draft} />
        {s && (
          <Link className="text-primary underline" href="/?tab=strategy">
            Open in Monthly Strategy
          </Link>
        )}
      </div>
    </div>
  );
}

// Plagiarism check: the blog compared with the pages ranking for its keyword and our own posts.
function OriginalityLine({ draft }: { draft: any }) {
  const [result, setResult] = useState<any>(() => {
    try {
      return draft.originality ? JSON.parse(draft.originality) : null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stale = result?.stamp && result.stamp !== draft.updated_at;
  async function run() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/drafts/${draft.id}/originality`, { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setResult({ ...j, stamp: draft.updated_at });
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  const m = result?.matches?.[0];
  return (
    <div>
      <span className="text-muted-foreground">Plagiarism: </span>
      {busy ? (
        'checking against Google top results and our own blogs…'
      ) : !result ? (
        'not checked yet.'
      ) : result.ok ? (
        <span className="text-emerald-700 dark:text-emerald-400">original ({result.sources} pages compared{m ? `; closest: ${m.longestRun} words in a row with ${m.source}` : ''}){stale ? ', text changed since' : ''}.</span>
      ) : (
        <span className="font-medium text-red-600 dark:text-red-400">
          copied text found: {m?.longestRun} words in a row ({Math.round((m?.share || 0) * 100)}% of the blog) match {m?.source}. Rewrite it before publishing.
          {m?.sample && <span className="block font-normal italic text-muted-foreground">&quot;{m.sample}&quot;</span>}
        </span>
      )}
      {result?.note && <span className="block text-xs text-muted-foreground">{result.note}</span>}
      {' '}
      <button type="button" className="text-primary underline" disabled={busy} onClick={run}>
        {result ? 'Check again' : 'Check now'}
      </button>
      {err && <span className="block text-xs text-red-600">{err}</span>}
    </div>
  );
}

// The publish bar: moving while the website works (with the seconds so far), then the result.
function PublishProgress({ pub, secs }: { pub: any; secs: number }) {
  if (pub.state === 'running') {
    const step = secs < 8 ? 'Uploading the cover and images' : secs < 25 ? 'Sending the article to the website' : 'Saving SEO fields and checking the post';
    return (
      <div className="space-y-1 rounded-lg border p-3 text-sm">
        <div className="flex justify-between">
          <span>{step}…</span>
          <span className="text-muted-foreground tabular-nums">{secs}s</span>
        </div>
        <div className="h-2 overflow-hidden rounded bg-muted">
          <div className="h-full rounded bg-primary transition-all" style={{ width: `${Math.min(95, 10 + secs * 2.5)}%` }} />
        </div>
      </div>
    );
  }
  if (pub.state === 'error') {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">
        <div className="font-semibold text-red-700 dark:text-red-400">Not published</div>
        <div>{pub.text}</div>
      </div>
    );
  }
  const c = pub.check;
  const ok = (v: boolean | null | undefined, yes: string, no: string) => (v === null || v === undefined ? null : <li className={v ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>{v ? '✓ ' : '! '}{v ? yes : no}</li>);
  return (
    <div className="space-y-1 rounded-lg border border-emerald-600/40 bg-emerald-500/10 p-3 text-sm">
      <div className="h-2 overflow-hidden rounded bg-muted">
        <div className="h-full w-full rounded bg-emerald-600" />
      </div>
      <div className="font-semibold">{pub.text}</div>
      {c ? (
        <ul className="space-y-0.5">
          {ok(c.live, 'Live on the website', `Not live: the website status is "${c.status}"`)}
          {ok(c.slugOk, `Address as planned: ${c.link}`, c.liveHolder ? `Address is ${c.link}: the planned /${c.wantSlug}/ belongs to another LIVE post (${c.liveHolder.link}), which is not touched.` : `Address is ${c.link} (planned /${c.wantSlug}/). Press Update once more.`)}
          {ok(c.faqBoxes, 'FAQ shown as click-to-open boxes', 'FAQ not in the box format')}
        </ul>
      ) : (
        <div className="text-muted-foreground">Sent. The website could not be read back to confirm.</div>
      )}
      {pub.url && (
        <a className="text-primary underline" href={pub.url} target="_blank" rel="noreferrer">
          Open the post
        </a>
      )}
    </div>
  );
}

// Checks the open issues again against the current article (after a manual fix), with the whole blog
// and a topic brief as context. Resolved issues are cleared; with none left the draft is ready for review.
function RecheckIssues({ id, count, onDone, compact = false, fixBlocked = '' }: { id: number; count: number; onDone: (fixed: boolean) => void; compact?: boolean; fixBlocked?: string }) {
  const isAdmin = useRole().role === 'admin'; // costs are shown to the admin alone
  const [busy, setBusy] = useState<'' | 'check' | 'fix'>('');
  const [msg, setMsg] = useState<string | null>(null);
  async function run(fix: boolean) {
    setBusy(fix ? 'fix' : 'check');
    setMsg(fix ? 'Reading the whole blog, fixing each open issue in context, then checking again. This takes 2 to 5 minutes...' : 'Checking each issue against the whole blog. This takes 1 to 3 minutes...');
    try {
      const res = await fetch(`/api/drafts/${id}/recheck`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fix }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The fix was saved but its result could not be written (the words changed meanwhile): the
        // list and the editor still reload, so they show the saved version.
        if (j.fixed) {
          setMsg(j.error || 'The fix was saved, but the check result could not be written.');
          onDone(true);
          return;
        }
        throw new Error(j.error || 'The check failed.');
      }
      setMsg(j.open ? `${j.resolved} of ${j.checked} resolved${j.fixed ? ' (blog fixed and saved)' : ''}; ${j.open} still open.` : `All ${j.checked} issues are resolved${j.fixed ? ' and the blog is saved' : ''}. The draft is now ready for review.`);
      onDone(Boolean(j.fixed));
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button size="sm" disabled={Boolean(busy) || Boolean(fixBlocked)} title={fixBlocked || undefined} onClick={() => run(true)}>
        {busy === 'fix' && <Loader2 className="animate-spin" />}Check and fix {count} issue(s)
      </Button>
      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => run(false)}>
        {busy === 'check' && <Loader2 className="animate-spin" />}Only check
      </Button>
      {(msg || !compact) && <span className="text-muted-foreground">{msg || (isAdmin ? '"Check and fix" reads the whole blog, fixes each open issue where it is and keeps the rest of the blog consistent, then checks again (about $1 to $2 of AI credit). "Only check" just re-checks (about $0.50).' : '"Check and fix" reads the whole blog, fixes each open issue where it is and keeps the rest of the blog consistent, then checks again. "Only check" just re-checks.')}</span>}
    </div>
  );
}
