// Copy of shared/ocr/text.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Helpers over the lines a reader returned. A value is only taken next to the label that names it.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** A printed date: day first (Indian documents), with a four-digit year. Two-digit years are not accepted. */
const DATE_SOURCE = String.raw`(?<!\d)(?:(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?((?:19|20)\d{2})|(\d{1,2})[-\s/.]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[-\s/.,]{0,2}((?:19|20)\d{2})|((?:19|20)\d{2})-(\d{2})-(\d{2}))(?!\d)`;

function iso(day: number, month: number, year: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Every real date in a piece of text, in order, as YYYY-MM-DD. An impossible date is dropped. */
export function datesIn(text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(DATE_SOURCE, 'g');
  for (let m = re.exec(text.toUpperCase()); m; m = re.exec(text.toUpperCase())) {
    const value = m[1] ? iso(+m[1], +m[2]!, +m[3]!) : m[4] ? iso(+m[4], MONTHS.indexOf(m[5]!) + 1, +m[6]!) : iso(+m[9]!, +m[8]!, +m[7]!);
    if (value) out.push(value);
  }
  return out;
}

export const cleanLines = (lines: readonly string[]): string[] => lines.map((l) => String(l ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);

export const unique = <T>(list: readonly T[]): T[] => [...new Set(list)];

/**
 * What stands beside a label: the rest of the label's own line, or the next line when the label ends its line.
 * `skip` leaves out lines where the same words name something else.
 */
export function besideLabel(lines: readonly string[], label: RegExp, skip?: RegExp): string[] {
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (skip?.test(line)) return;
    const m = label.exec(line);
    if (!m) return;
    const rest = line.slice(m.index + m[0].length).replace(/^[\s:.\-–|]+/, '').trim();
    if (rest) out.push(rest);
    else if (lines[i + 1] && !skip?.test(lines[i + 1]!)) out.push(lines[i + 1]!);
  });
  return out;
}

/** The dates written beside a label. */
export const datesBeside = (lines: readonly string[], label: RegExp, skip?: RegExp): string[] =>
  unique(besideLabel(lines, label, skip).flatMap((v) => datesIn(v).slice(0, 1)));
