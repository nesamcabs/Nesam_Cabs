import { useState } from 'react';
import type { TripRecord } from '@core/types';
import { canReportDriverMissing, reportDriverMissing } from '@core/services/rideService';
import { SUPPORT_PHONE } from '@core/config/constants';
import { describeError } from '@core/utils/retry';
import { Button, Dialog, Notice } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { msg, useT } from '@/i18n';

/**
 * "Driver is not here", from the pickup time until the trip starts (every service except Local and Rental). It tells the
 * office and the driver; the trip is then not closed against the customer until NESAM has called.
 */
export function DriverMissing({ trip, now }: { trip: TripRecord; now: number }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const reported = sent || !!trip.driverMissingReported;
  if (!reported && !canReportDriverMissing(trip, now)) return null;

  const report = async () => {
    setBusy(true);
    setError('');
    try {
      await reportDriverMissing(trip.id);
      setSent(true);
      setAsking(false);
    } catch (e) {
      setError(describeError(e, msg('We couldn’t send this. Please call support.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rd-missing" aria-label={t('Driver not at the pickup')}>
      {reported ? (
        <p className="rd-missing__done" role="status">
          <Icon name="check-circle" size={16} /> {t('Reported. We’ll call you now.')} <a href={`tel:${SUPPORT_PHONE}`}>{t('Call support')}</a>
        </p>
      ) : (
        <button type="button" className="rd-missing__btn" onClick={() => setAsking(true)}>
          <Icon name="info" size={16} /> {t('Driver is not here')}
        </button>
      )}
      {asking ? (
        <Dialog
          title={t('Is the driver not at your pickup?')}
          onClose={() => setAsking(false)}
          dismissible={!busy}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy}>{t('Close')}</Button>
              <Button variant="danger" loading={busy} onClick={() => void report()}>{t('Yes, report')}</Button>
            </>
          }
        >
          <p>{t('We’ll alert the driver and call you. Your trip will not be closed as a no-show until we check.')}</p>
          {error ? <Notice tone="error">{t(error)}</Notice> : null}
        </Dialog>
      ) : null}
    </section>
  );
}
