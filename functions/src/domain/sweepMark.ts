// Where a periodic sweep that pages through records by time (sign-up, filing) starts next. Pure, for the tests.

/**
 * A full page moves the mark to its last record (one millisecond on when the whole page has one time, so it can never loop);
 * a short page is the end, and the mark stays a minute back for records still being written. Never earlier than the start.
 */
export function nextSweepMark(startMs: number, pageMs: number[], limit: number): number {
  if (!pageMs.length) return startMs;
  const last = pageMs[pageMs.length - 1];
  if (pageMs.length < limit) return Math.max(startMs, last - 60_000);
  return last > startMs ? last : startMs + 1;
}
