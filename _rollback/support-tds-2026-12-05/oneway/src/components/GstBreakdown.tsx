// Taxable value, the CGST / SGST / UTGST / IGST the server worked out, and where the supply is placed. The same block on
// Fare details, Checkout and the Invoice.
import { gstMoney, type GstView } from '@core/utils/gst';
import { useT } from '@/i18n';
import './fare.css';

export function GstBreakdown({ view }: { view: GstView }) {
  const t = useT();
  return (
    <section className="gstbox" aria-label={t('GST details')}>
      <h4>
        {t('GST details')}
        {view.invoiceNumber ? <small>{t('Invoice {number}', { number: view.invoiceNumber })}</small> : null}
      </h4>
      <dl>
        <div><dt>{t('Taxable value')}</dt><dd className="num">{gstMoney(view.taxableAmount)}</dd></div>
        {view.rows.map((r) => (
          <div key={r.key}><dt>{r.label} ({r.percent}%)</dt><dd className="num">{gstMoney(r.amount)}</dd></div>
        ))}
        {view.rows.length > 1 ? <div className="gstbox__total"><dt>{t('Total GST')}</dt><dd className="num">{gstMoney(view.total)}</dd></div> : null}
      </dl>
      <p>
        {view.placeOfSupply ? t('Place of supply: {state}', { state: view.placeOfSupply }) : t('Place of supply is confirmed before the invoice.')}
        {view.supplierState ? ` · ${t('Supplier state: {state}', { state: view.supplierState })}` : ''}
      </p>
    </section>
  );
}
