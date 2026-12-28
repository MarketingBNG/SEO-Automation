// SEO Lab daily rank check: when a keyword's new position is a drop alert (no database, no network).
/** A drop of 5+ positions, as production's dailyRankCheck counts it; falling out of the checked depth counts as
 *  depth + 1. Only a complete check with no error can raise one (a captcha is not a drop). */
export function rankDrop(before: number | null | undefined, row: { position: number | null; isComplete?: boolean; error?: string } | null | undefined, depth = 30): number | null {
  if (!before || !row || row.error || row.isComplete === false) return null;
  const drop = row.position == null ? depth + 1 - before : row.position - before;
  return drop >= 5 ? drop : null;
}
