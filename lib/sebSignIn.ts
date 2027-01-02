// Redeeming the launcher's one-time code on the /seb page, with retries. No imports: used in the client
// bundle and tested without a browser.

// How long the page keeps trying. Offline, each attempt fails at once, so this is a time, not a number of
// attempts (6 attempts were over after about 25 s without Wi-Fi). The code itself lasts 10 minutes.
export const CHECKIN_WINDOW_MS = 5 * 60 * 1000;
export const CHECKIN_RETRY_GAP_MS = 5000;

export type SignInDeps = {
  redeem: () => Promise<number>; // the HTTP status of the check-in; throws on a network error or timeout
  signedIn: () => Promise<boolean>; // whether a session exists already; throws when not reachable
  wait: (ms: number) => Promise<void>;
  now: () => number;
  onAttempt?: (attempt: number) => void;
};

// The code waiting to be redeemed, kept for this browser window only (sessionStorage), so a refresh during
// sign-in carries on with it. Forgotten as soon as it is redeemed or refused. Storage can be unavailable:
// then a refresh asks for a code, as before.
const PENDING_KEY = 'seb_pending_code';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (): Store => window.sessionStorage;
export function rememberCode(code: string, s: () => Store = store): void {
  try { s().setItem(PENDING_KEY, code); } catch { /* ignore */ }
}
export function pendingCode(s: () => Store = store): string | null {
  try { return s().getItem(PENDING_KEY) || null; } catch { return null; }
}
export function forgetCode(s: () => Store = store): void {
  try { s().removeItem(PENDING_KEY); } catch { /* ignore */ }
}

// 'offline' = gave up after CHECKIN_WINDOW_MS with no answer; the code may still be good.
export type SignInResult = 'signed-in' | 'refused' | 'offline';

// Only a network error, a timeout or a 5xx is retried; a 4xx (invalid, expired or
// already used code) is final. Before each retry the session is checked: an earlier attempt may have
// signed in with only its reply lost.
export async function redeemWithRetry(d: SignInDeps): Promise<SignInResult> {
  const started = d.now();
  for (let attempt = 1; ; attempt++) {
    d.onAttempt?.(attempt);
    if (attempt > 1) {
      await d.wait(CHECKIN_RETRY_GAP_MS);
      try { if (await d.signedIn()) return 'signed-in'; } catch { /* not reachable yet: try the code again */ }
    }
    try {
      const status = await d.redeem();
      if (status >= 200 && status < 300) return 'signed-in';
      if (status < 500) return 'refused';
    } catch { /* network error or timeout: retry */ }
    if (d.now() - started >= CHECKIN_WINDOW_MS) return 'offline';
  }
}
