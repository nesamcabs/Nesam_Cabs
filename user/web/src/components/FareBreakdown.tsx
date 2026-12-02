import type { FareLine } from '@core/types';
import { formatINR } from '@core/utils/format';
import { PolicyLinks, type PolicyId } from '@/pages/PolicySections';
import { AdditionalCharges } from '@/shared/components/AdditionalCharges';
import { useT, type Translate } from '@/i18n';
import { GstBreakdown } from '@/components/GstBreakdown';
import { GST_LINE_KEYS, type GstView } from '@core/utils/gst';
import './fare.css';

const money = (n: number) => (n < 0 ? `−${formatINR(-n)}` : formatINR(n));

/** The small grey line under a fare row, in plain words: "399.3 km included • Minimum 130 km", "Included in total". */
function detailText(l: FareLine, t: Translate): string {
  const d = (l.detail ?? '').trim();
  if (!d) return '';
  if (GST_LINE_KEYS.includes(l.key)) return t('Included in total'); // the total shown is always the amount payable, GST included
  if (/(^|—\s*)included in the fare$/i.test(d)) return '';
  if (l.key === 'distance') {
    const m = /^(.+?) KM (included|billable) \((?:local )?minimum (.+?) KM(.*?)\)(?: at .+)?$/i.exec(d);
    if (m) return `${t(m[2]!.toLowerCase() === 'included' ? '{km} km included' : '{km} km billable', { km: m[1]! })} • ${t('Minimum {km} km', { km: m[3]! })}${m[4]}`;
    return d.replace(/\s+at\s+₹[\d.,]+\/KM/i, '').replace(/\bKM\b/g, 'km');
  }
  return t(d);
}

/**
 * Fare breakup in three groups, each line labelled: what the total includes, what is
 * payable separately (at a rate or at actuals) and what does not apply. The total is
 * always the package total — extras are never silently added to it.
 */
export function FareBreakdown({ lines, total, tolls = 0, estimated = false, policies = ['payment'], footnote, gst }: { lines: FareLine[]; total: number; tolls?: number; estimated?: boolean; policies?: PolicyId[]; footnote?: string; gst?: GstView | null }) {
  const included = lines.filter((l) => l.treatment === 'included');
  const extra = lines.filter((l) => l.treatment === 'extra');
  const na = lines.filter((l) => l.treatment === 'not_applicable');
  const gstIncluded = included.some((l) => GST_LINE_KEYS.includes(l.key) && (l.amount ?? 0) > 0);
  // With the server's GST breakdown, it is shown in its own block in place of the single GST rows.
  const rows = gst ? included.filter((l) => !GST_LINE_KEYS.includes(l.key)) : included;
  const t = useT();
  return (
    <div className="fare">
      <div className="fare__hero">
        <div className="fare__hero-main">
          <span className="fare__hero-label">{t(estimated ? 'Estimated total fare' : 'Total fare')}</span>
          <strong className="fare__hero-amount num">{formatINR(total + tolls)}</strong>
        </div>
        {gstIncluded ? (
          <span className="fare__hero-badge">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="currentColor" /><path d="m7 12.5 3.2 3.2L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {t('GST included')}
          </span>
        ) : null}
      </div>

      <h3 className="fare__heading">{t('Fare breakup')}</h3>
      <ul className="fare__rows">
        {rows.map((l) => (
          <li key={l.key} className="fare__row">
            <div>
              <span className="fare__label">{t(l.label)}</span>
              {detailText(l, t) ? <small>{detailText(l, t)}</small> : null}
            </div>
            <span className={`fare__value num ${(l.amount ?? 0) < 0 ? 'is-saving' : ''}`}>{l.amount === null ? t('Included') : money(l.amount)}</span>
          </li>
        ))}
        {tolls > 0 ? (
          <li className="fare__row">
            <div>
              <span className="fare__label">{t('Tolls & parking recorded')}</span>
              <small>{t('Paid by the driver during the trip')}</small>
            </div>
            <span className="fare__value num">{money(tolls)}</span>
          </li>
        ) : null}
      </ul>
      {gst ? <GstBreakdown view={gst} /> : null}
      {extra.length ? <AdditionalCharges lines={extra} policy={<PolicyLinks ids={['terms']} newTab />} footnote={footnote} /> : null}
      {na.length ? <p className="fare__na">{t('Not applicable: {items}.', { items: na.map((l) => t(l.label)).join(', ') })}</p> : null}
      {extra.length ? null : (
        <>
          <PolicyLinks lead={tolls > 0 ? undefined : t('Tolls, parking and permits are not included.')} ids={policies} newTab />
          {footnote ? <p className="fare-note">{footnote}</p> : null}
        </>
      )}
    </div>
  );
}
