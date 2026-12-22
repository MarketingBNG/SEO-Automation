// SEO Lab: a request that can take longer than the proxy in front of the app allows. Cloudflare cuts a request
// after 100 seconds (HTTP 524), and a Google check through Webshare can take minutes (a captcha, then a new home
// IP, the gap between searches). So a lab route answers within ANSWER_MS: with the result when the work is done,
// or with { pending: true } while it carries on in the background. The page asks again with the same request,
// which waits on the SAME work (never a second search) or gets its result, kept for KEEP_MS after it finished.
const ANSWER_MS = 80_000;
const KEEP_MS = 5 * 60_000;

type Entry<T> = { promise: Promise<T>; doneAt: number | null };
const g = globalThis as any;
const inflight: Map<string, Entry<unknown>> = (g.__seolabInflight ||= new Map());

export async function finishWithin<T>(key: string, work: () => Promise<T>, ms = ANSWER_MS): Promise<{ done: true; value: T } | { done: false }> {
  const now = Date.now();
  for (const [k, e] of inflight) if (e.doneAt && now - e.doneAt > KEEP_MS) inflight.delete(k);
  let entry = inflight.get(key) as Entry<T> | undefined;
  if (!entry) {
    const created: Entry<T> = { promise: Promise.resolve().then(work), doneAt: null };
    created.promise.then(
      () => { created.doneAt = Date.now(); },
      () => { inflight.delete(key); },
    );
    inflight.set(key, created as Entry<unknown>);
    entry = created;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), ms); });
  try {
    const r = await Promise.race([entry.promise.then((value) => ({ value })), late]);
    return r === 'late' ? { done: false } : { done: true, value: r.value };
  } finally {
    clearTimeout(timer);
  }
}

// The answer while the work goes on: the page waits a little and sends the same request again.
export const PENDING = { pending: true, message: 'Still checking Google for this keyword; the page asks again in a few seconds.' };
