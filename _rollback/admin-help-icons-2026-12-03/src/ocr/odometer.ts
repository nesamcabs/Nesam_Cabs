// Copy of shared/ocr/odometer.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Reading the kilometres off a photo of a dashboard. The reader only suggests: the number goes into the box for the
// driver to check, and nothing is stored from the picture.

const MAX_KM = 5_000_000;

export interface OdometerReading {
  /** Whole kilometres, no leading zeros. */
  km: string;
  /** True when the number stands beside "km" or "ODO": still shown for checking, but read with more certainty. */
  labelled: boolean;
}

/**
 * The odometer in the lines of a dashboard photo, or null. A dashboard also shows a trip meter (with a decimal point),
 * a clock, a speed and a temperature, so only whole numbers of four to seven digits are taken, one beside "km" or
 * "ODO" first, otherwise the longest, and of equal length the larger.
 */
export function parseOdometer(lines: readonly string[]): OdometerReading | null {
  const rows = lines.map((l) => String(l ?? '').toUpperCase().replace(/\s+/g, ' ').trim()).filter(Boolean);
  type Found = { digits: string; labelled: boolean };
  const found: Found[] = [];
  rows.forEach((row, i) => {
    // The number may be printed apart from its label, on the neighbouring line.
    const near = [rows[i - 1], row, rows[i + 1]].filter(Boolean).join(' ');
    const hasLabel = /\b(?:ODO(?:METER)?|KMS?)\b/.test(row) || /\b(?:ODO(?:METER)?)\b/.test(near);
    // Digits split by a space or a comma ("48 210", "48,210") are one number; a decimal point or a colon is not.
    const re = /(?<![\d.:,])(\d{1,3}(?:[ ,]\d{3})+|\d{4,7})(?![\d]|[.:]\d)/g;
    for (let m = re.exec(row); m; m = re.exec(row)) {
      const digits = m[1]!.replace(/[ ,]/g, '').replace(/^0+(?=\d)/, '');
      if (digits.length < 4 || digits.length > 7) continue;
      // A year or a time printed beside the dashboard is not a distance.
      if (/^(?:19|20)\d{2}$/.test(digits) && /\b(?:19|20)\d{2}\b/.test(row) && !hasLabel) continue;
      const km = Number(digits);
      if (!(km > 0) || km > MAX_KM) continue;
      const after = row.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 6);
      found.push({ digits, labelled: /^\s*KMS?\b/.test(after) || /\bODO/.test(row) });
    }
  });
  if (!found.length) return null;
  const best = [...found].sort((a, b) => Number(b.labelled) - Number(a.labelled) || b.digits.length - a.digits.length || Number(b.digits) - Number(a.digits))[0]!;
  return { km: best.digits, labelled: best.labelled };
}
