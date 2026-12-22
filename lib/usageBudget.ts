export type UsageRecord = {
  id: string;
  jobId: string;
  bytes: number;
  timestamp: string; // ISO 8601
};

export type BudgetCheckResult = {
  allowed: boolean;
  reason?: "CYCLE_BUDGET_EXCEEDED" | "DAILY_BUDGET_EXCEEDED" | "INVALID_REQUEST_BYTES";
  projectedCycleBytes: number;
  projectedDailyBytes: number;
  usableCycleBytes: number;
  dailyBudgetBytes: number;
  remainingBytes: number;
  dailyRemainingBytes: number;
  availableBytes: number;
  cycleEndsAt: string;
};

export class BudgetExceededError extends Error {
  readonly code: "CYCLE_BUDGET_EXCEEDED" | "DAILY_BUDGET_EXCEEDED" | "INVALID_REQUEST_BYTES";
  readonly details: BudgetCheckResult;

  constructor(details: BudgetCheckResult, message?: string) {
    super(message ?? `Usage budget exceeded (${details.reason ?? "LIMIT_REACHED"})`);
    this.name = "BudgetExceededError";
    this.code = details.reason ?? "CYCLE_BUDGET_EXCEEDED";
    this.details = details;
  }
}

const DAY_MS = 86_400_000;
const TOTAL_BYTES = 1_000_000_000;
const RESERVE_BYTES = 100_000_000;
const USABLE_BYTES = TOTAL_BYTES - RESERVE_BYTES;
const CYCLE_DAYS = 30;
const DAILY_BYTES = USABLE_BYTES / CYCLE_DAYS;

export function getUsageBudget(
  records: UsageRecord[],
  cycleStart: string,
  now = new Date()
) {
  const start = Date.parse(cycleStart);

  if (!Number.isFinite(start) || !Number.isFinite(now.getTime())) {
    throw new Error("Invalid date");
  }

  const end = start + CYCLE_DAYS * DAY_MS;

  if (now.getTime() < start || now.getTime() >= end) {
    throw new Error("Current time is outside the budget cycle");
  }

  const dayStart =
    start + Math.floor((now.getTime() - start) / DAY_MS) * DAY_MS;

  let cycleUsed = 0;
  let dailyUsed = 0;

  const seen = new Set<string>();
  const usageByJob: Record<string, number> = Object.create(null);

  for (const record of records) {
    if (!Number.isSafeInteger(record.bytes) || record.bytes < 0) {
      throw new Error("Invalid byte count");
    }

    const time = Date.parse(record.timestamp);
    if (!Number.isFinite(time)) throw new Error("Invalid timestamp");

    if (time < start || time > now.getTime()) continue;
    if (seen.has(record.id)) continue;
    seen.add(record.id);

    cycleUsed += record.bytes;
    if (time >= dayStart) dailyUsed += record.bytes;

    usageByJob[record.jobId] =
      (usageByJob[record.jobId] ?? 0) + record.bytes;
  }

  const remainingBytes = Math.max(0, USABLE_BYTES - cycleUsed);
  const dailyRemainingBytes = Math.max(0, DAILY_BYTES - dailyUsed);

  return {
    cycleUsedBytes: cycleUsed,
    dailyUsedBytes: dailyUsed,
    remainingBytes,
    dailyRemainingBytes,
    availableBytes: Math.min(remainingBytes, dailyRemainingBytes),
    budgetExceeded: cycleUsed >= USABLE_BYTES || dailyUsed >= DAILY_BYTES,
    usageByJob,
    cycleEndsAt: new Date(end).toISOString(),
  };
}

export function evaluateUsageBudgetSpend(
  records: UsageRecord[],
  cycleStart: string,
  requestedBytes: number,
  now = new Date()
): BudgetCheckResult {
  const budget = getUsageBudget(records, cycleStart, now);

  if (!Number.isSafeInteger(requestedBytes) || requestedBytes < 0) {
    return {
      allowed: false,
      reason: "INVALID_REQUEST_BYTES",
      projectedCycleBytes: budget.cycleUsedBytes,
      projectedDailyBytes: budget.dailyUsedBytes,
      usableCycleBytes: USABLE_BYTES,
      dailyBudgetBytes: DAILY_BYTES,
      remainingBytes: budget.remainingBytes,
      dailyRemainingBytes: budget.dailyRemainingBytes,
      availableBytes: budget.availableBytes,
      cycleEndsAt: budget.cycleEndsAt,
    };
  }

  const projectedCycleBytes = budget.cycleUsedBytes + requestedBytes;
  const projectedDailyBytes = budget.dailyUsedBytes + requestedBytes;

  if (projectedCycleBytes > USABLE_BYTES) {
    return {
      allowed: false,
      reason: "CYCLE_BUDGET_EXCEEDED",
      projectedCycleBytes,
      projectedDailyBytes,
      usableCycleBytes: USABLE_BYTES,
      dailyBudgetBytes: DAILY_BYTES,
      remainingBytes: budget.remainingBytes,
      dailyRemainingBytes: budget.dailyRemainingBytes,
      availableBytes: budget.availableBytes,
      cycleEndsAt: budget.cycleEndsAt,
    };
  }

  if (projectedDailyBytes > DAILY_BYTES) {
    return {
      allowed: false,
      reason: "DAILY_BUDGET_EXCEEDED",
      projectedCycleBytes,
      projectedDailyBytes,
      usableCycleBytes: USABLE_BYTES,
      dailyBudgetBytes: DAILY_BYTES,
      remainingBytes: budget.remainingBytes,
      dailyRemainingBytes: budget.dailyRemainingBytes,
      availableBytes: budget.availableBytes,
      cycleEndsAt: budget.cycleEndsAt,
    };
  }

  return {
    allowed: true,
    projectedCycleBytes,
    projectedDailyBytes,
    usableCycleBytes: USABLE_BYTES,
    dailyBudgetBytes: DAILY_BYTES,
    remainingBytes: budget.remainingBytes,
    dailyRemainingBytes: budget.dailyRemainingBytes,
    availableBytes: budget.availableBytes,
    cycleEndsAt: budget.cycleEndsAt,
  };
}

export function assertUsageBudgetAllowed(
  records: UsageRecord[],
  cycleStart: string,
  requestedBytes: number,
  now = new Date()
): BudgetCheckResult {
  const check = evaluateUsageBudgetSpend(records, cycleStart, requestedBytes, now);
  if (!check.allowed) {
    throw new BudgetExceededError(check);
  }
  return check;
}
