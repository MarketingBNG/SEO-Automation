import { assertUsageBudgetAllowed, BudgetExceededError } from '@/lib/usageBudget';

export type RankSourceType = 'authorized_search_api' | 'openserp_direct' | 'cached_snapshot';

export type IndiaRankVerificationStatus =
  | 'verified_india'
  | 'api_targeted_unverified'
  | 'unverified_region_estimate'
  | 'unavailable';

export interface ProxyConfig {
  urls: string[];
  /** Enable automatic rotation across the proxy pool on transient blocks/timeouts. */
  rotate?: boolean;
  /** Allow switching to a backup proxy only on transient blocks/429/timeouts. */
  bypassOnBlock?: boolean;
  /** Maximum proxy retry attempts before failing. */
  maxRetries?: number;
}

export interface IndiaRankResult {
  keyword: string;
  region: 'IN';
  rank: number | null;
  source: RankSourceType;
  verificationStatus: IndiaRankVerificationStatus;
  /** True only after explicit accuracy/origin verification for India local SERP. */
  isVerifiedIndiaRank: boolean;
  /** Masked proxy identifier for safe logs/UI. */
  usedProxy?: string;
  label: string;
  note: string;
}

export interface IndiaRankRequest {
  keyword: string;
  region: 'IN';
  source: RankSourceType;
  estimatedBytes: number;
  /** Explicit flag set only after independent accuracy verification. */
  accuracyVerified?: boolean;
  /** Set if the underlying scraper is hitting Google blocking/CAPTCHA challenges. */
  blockedByGoogle?: boolean;
  /** Optional proxy rotation and bypass configuration. */
  proxyConfig?: ProxyConfig;
}

export interface RankErrorLike {
  status?: number;
  code?: string;
  message?: string;
}

export class NonRetryableRankError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = 'NON_RETRYABLE_RANK_ERROR', status = 400) {
    super(message);
    this.name = 'NonRetryableRankError';
    this.code = code;
    this.status = status;
  }
}

export class ProxyRotationExhaustedError extends Error {
  readonly code = 'PROXY_ROTATION_EXHAUSTED';
  constructor(message = 'All configured proxies failed or were blocked after transient retries.') {
    super(message);
    this.name = 'ProxyRotationExhaustedError';
  }
}

export function maskProxyUrl(proxyUrl?: string): string | undefined {
  if (!proxyUrl) return undefined;
  if (proxyUrl === 'invalid-proxy') return 'invalid-proxy';
  try {
    const parsed = new URL(proxyUrl);
    const host = parsed.hostname || 'unknown-host';
    const port = parsed.port ? `:${parsed.port}` : '';
    return `${parsed.protocol}//***@${host}${port}`;
  } catch {
    return 'masked-proxy';
  }
}

function extractErrorMeta(err: unknown): RankErrorLike {
  if (!err || typeof err !== 'object') {
    return { message: String(err ?? '') };
  }
  const obj = err as Record<string, unknown>;
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const code = typeof obj.code === 'string' ? obj.code : undefined;
  const message = typeof obj.message === 'string' ? obj.message : String(err);
  return { status, code, message };
}

/**
 * Fail-fast classifier for errors where retrying or rotating proxies cannot help
 * (e.g., malformed proxy URL / 400 INVALID_PARAM / missing proxy).
 */
export function isNonRetryableRankError(err: unknown): boolean {
  if (err instanceof NonRetryableRankError) return true;
  if (err instanceof BudgetExceededError) return true;

  const { status, code, message = '' } = extractErrorMeta(err);
  if (code === 'PROXY_REQUIRED' || code === 'BUDGET_EXCEEDED') return true;

  if (
    status === 400 &&
    /INVALID_PARAM|invalid-proxy|X-Proxy-URL|invalid port/i.test(message)
  ) {
    return true;
  }

  return false;
}

/**
 * Only transient blocks, rate limits, CAPTCHAs, or timeouts should trigger rotation.
 */
export function isTransientBlockError(err: unknown): boolean {
  if (isNonRetryableRankError(err)) return false;

  const { status, code, message = '' } = extractErrorMeta(err);
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'EAI_AGAIN') return true;

  return /captcha|blocked|too many requests|rate limit|timeout|timed out|proxy_required/i.test(
    message,
  );
}

/**
 * Round-robin proxy selector for rotating through a pool of proxy URLs.
 */
export class ProxyRotator {
  private index = 0;

  constructor(private readonly urls: string[]) {}

  next(): string | undefined {
    if (!this.urls.length) return undefined;
    const proxy = this.urls[this.index % this.urls.length];
    this.index = (this.index + 1) % this.urls.length;
    return proxy;
  }

  hasProxies(): boolean {
    return this.urls.length > 0;
  }
}

export function classifyIndiaRank(params: {
  keyword: string;
  rank: number | null;
  source: RankSourceType;
  accuracyVerified?: boolean;
  usedProxy?: string;
}): IndiaRankResult {
  const { keyword, rank, source, accuracyVerified = false, usedProxy } = params;
  const maskedProxy = maskProxyUrl(usedProxy);

  if (rank === null) {
    return {
      keyword,
      region: 'IN',
      rank: null,
      source,
      verificationStatus: 'unavailable',
      isVerifiedIndiaRank: false,
      usedProxy: maskedProxy,
      label: 'India rank unavailable',
      note: 'SERP rank could not be retrieved; treat missing rank as unknown, not zero.',
    };
  }

  if (source === 'authorized_search_api' && accuracyVerified) {
    return {
      keyword,
      region: 'IN',
      rank,
      source,
      verificationStatus: 'verified_india',
      isVerifiedIndiaRank: true,
      usedProxy: maskedProxy,
      label: 'Verified India rank',
      note: 'Confirmed via authorized search API with India targeting and accuracy verification.',
    };
  }

  if (source === 'authorized_search_api') {
    return {
      keyword,
      region: 'IN',
      rank,
      source,
      verificationStatus: 'api_targeted_unverified',
      isVerifiedIndiaRank: false,
      usedProxy: maskedProxy,
      label: 'India-targeted (accuracy unverified)',
      note: 'Returned by an authorized search API with India targeting; do not label as verified India rank until accuracy is checked.',
    };
  }

  return {
    keyword,
    region: 'IN',
    rank,
    source,
    verificationStatus: 'unverified_region_estimate',
    isVerifiedIndiaRank: false,
    usedProxy: maskedProxy,
    label: 'Unverified India estimate',
    note: 'Non-India IPs or rotated proxies can return India-targeted results, but exact India-local rankings are not guaranteed.',
  };
}

export async function runIndiaRankGate(
  req: IndiaRankRequest,
  deps: {
    checkBudgetInTx: (estimatedBytes: number) => Promise<void>;
    fetchAuthorizedApiRank: (keyword: string) => Promise<number | null>;
    fetchOpenSerpRank?: (keyword: string, proxyUrl?: string) => Promise<number | null>;
  },
): Promise<IndiaRankResult> {
  // Enforce caller/route budget gate inside the DB transaction before external work.
  await deps.checkBudgetInTx(req.estimatedBytes);

  if (req.source === 'authorized_search_api') {
    const rank = await deps.fetchAuthorizedApiRank(req.keyword);
    return classifyIndiaRank({
      keyword: req.keyword,
      rank,
      source: req.source,
      accuracyVerified: Boolean(req.accuracyVerified),
    });
  }

  if (req.source === 'openserp_direct' && deps.fetchOpenSerpRank) {
    const proxyUrls = req.proxyConfig?.urls ?? [];
    const rotator = new ProxyRotator(proxyUrls);
    const shouldRotate = req.proxyConfig?.rotate ?? true;
    const bypassOnBlock = req.proxyConfig?.bypassOnBlock ?? true;
    const maxRetries = Math.max(1, req.proxyConfig?.maxRetries ?? (proxyUrls.length || 1));

    if (!rotator.hasProxies()) {
      const rank = await deps.fetchOpenSerpRank(req.keyword, undefined);
      return classifyIndiaRank({
        keyword: req.keyword,
        rank,
        source: req.source,
        accuracyVerified: false,
      });
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const proxyUrl = shouldRotate ? rotator.next() : proxyUrls[0];
      try {
        const rank = await deps.fetchOpenSerpRank(req.keyword, proxyUrl);
        return classifyIndiaRank({
          keyword: req.keyword,
          rank,
          source: req.source,
          accuracyVerified: false,
          usedProxy: proxyUrl,
        });
      } catch (err) {
        lastError = err;

        if (isNonRetryableRankError(err)) {
          const meta = extractErrorMeta(err);
          throw new NonRetryableRankError(
            meta.message || 'Non-retryable proxy/request error.',
            meta.code || 'INVALID_PROXY_PARAM',
            meta.status || 400,
          );
        }

        if (!bypassOnBlock || !isTransientBlockError(err)) {
          throw err;
        }
      }
    }

    throw new ProxyRotationExhaustedError(
      lastError instanceof Error ? lastError.message : 'Transient proxy retries exhausted.',
    );
  }

  return classifyIndiaRank({
    keyword: req.keyword,
    rank: null,
    source: req.source,
    accuracyVerified: false,
  });
}

export function mapRankGateError(err: unknown): {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
} {
  if (isNonRetryableRankError(err)) {
    const meta = extractErrorMeta(err);
    return {
      status: meta.status ?? 400,
      code: meta.code ?? 'NON_RETRYABLE_RANK_ERROR',
      message: meta.message ?? 'Request rejected without retry.',
      retryable: false,
    };
  }
  if (err instanceof ProxyRotationExhaustedError) {
    return { status: 502, code: err.code, message: err.message, retryable: true };
  }
  if (err instanceof BudgetExceededError) {
    return { status: 429, code: 'BUDGET_EXCEEDED', message: err.message, retryable: false };
  }
  return { status: 500, code: 'RANK_CHECK_FAILED', message: 'Failed to evaluate India rank.', retryable: false };
}

export { assertUsageBudgetAllowed };
