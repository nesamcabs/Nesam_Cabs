/**
 * The booking headline as two lines: the first in ink, the second in the brand red. Two sentences break between them
 * ("A new city." / "Your next story."); a single sentence breaks by words ("More places" / "on your plan.").
 * The website's copy is user/web/src/pages/book/headline.ts.
 */
export function splitHeadline(headline: string): readonly [string, string] {
  const stop = headline.search(/\.\s+/);
  if (stop > 0) return [headline.slice(0, stop + 1), headline.slice(stop + 1).trim()];
  const words = headline.trim().split(/\s+/);
  if (words.length < 2) return [headline, ''];
  const half = Math.floor(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}
