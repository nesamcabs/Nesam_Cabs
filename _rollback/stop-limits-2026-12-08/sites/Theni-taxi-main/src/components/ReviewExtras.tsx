import type { FareLine } from '@core/types';
import { formatINR } from '@core/utils/format';

const RATE = /₹\s?[\d,]+(?:\.\d+)?/;
const SHORT: Record<string, string> = { extraKm: 'Extra km', waiting: 'Waiting', stateTax: 'State tax' };
const UNIT: Record<string, string> = { extraKm: '/km', waiting: '/hr' };

/** The charges outside the total, kept short: priced ones as columns, the rest in one "at actuals" line. */
export function ReviewExtras({ lines }: { lines: FareLine[] }) {
  const priced: { key: string; label: string; value: string }[] = [];
  const actuals: string[] = [];
  // The carrier / luggage charge is not shown, as on the other NESAM sites.
  for (const l of lines.filter((line) => line.key !== 'carrier')) {
    const label = SHORT[l.key] ?? l.label;
    const rate = l.amount !== null ? formatINR(l.amount) : l.detail ? RATE.exec(l.detail)?.[0].replace(/\s/g, '') : undefined;
    if (!rate) actuals.push(label);
    else {
      priced.push({
        key: l.key,
        // e.g. hill travel: charged only when it applies
        label: /when .+ appl/i.test(l.detail ?? '') ? `${label} (if any)` : label,
        value: `${rate}${l.amount === null ? UNIT[l.key] ?? '' : ''}`,
      });
    }
  }
  if (!priced.length && !actuals.length) return null;

  return (
    <section className="rv-extra" aria-label="Extra charges, not included in total">
      <h3>Extra · not in total</h3>
      {priced.length ? (
        <dl>
          {priced.map((p) => (
            <div key={p.key}>
              <dt>{p.label}</dt>
              <dd>{p.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {actuals.length ? <p>{actuals.join(', ')} — pay at actuals</p> : null}
    </section>
  );
}
