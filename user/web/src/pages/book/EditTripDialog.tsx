// "Edit your pickup" (Customer UX 9.0): change the pickup date, time and — for a Round Trip — the trip days without leaving the vehicle
// page. The fares and packages are recalculated by the server as soon as the booking changes. The same overnight rule as the booking
// form applies: a pickup from 6:46 PM to 12:59 AM is a 2-day trip, and the stepper cannot go below it.
import { useState } from 'react';
import { scheduleProblem } from '@core/utils/bookingRules';
import { formatDate } from '@core/utils/format';
import { Dialog } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { TimePicker, formatTime12 } from '@/components/TimePicker';
import { DatePicker, opensDatePicker } from '@/components/DatePicker';
import { useBooking } from '@/state/Booking';
import { combineDateTime, earliestSlot, latestPickup, toDateInput, toTimeInput } from '@/lib/schedule';
import { isOvernightPickup } from '@core/utils/timePackages';
import { useT } from '@/i18n';
import './editTrip.css';

/** The calendar date `n` days after a YYYY-MM-DD date (plain calendar arithmetic). */
const addDaysISO = (iso: string, n: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  return toDateInput(new Date(y!, m! - 1, d! + n));
};

/** Round trips are booked for up to this many days (the server's roundTrip.maxDays). */
const RT_MAX_DAYS = 30;

export function EditTripDialog({ onClose }: { onClose: () => void }) {
  const { draft, update } = useBooking();
  const round = draft.tripType === 'Round Trip' && !draft.multicity;
  const start = draft.scheduledAt && draft.scheduledAt.getTime() > Date.now() ? draft.scheduledAt : earliestSlot();
  const [date, setDate] = useState(() => toDateInput(start));
  const [time, setTime] = useState(() => toTimeInput(start));
  const [days, setDays] = useState(() => Math.max(1, draft.tripDays || 1));
  const [auto, setAuto] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [error, setError] = useState('');
  const t = useT();

  const overnight = round && isOvernightPickup(combineDateTime(date, time));
  const minDays = overnight ? 2 : 1;
  const firstDay = toDateInput(earliestSlot());
  const lastDay = toDateInput(latestPickup());

  const chooseTime = (t: string) => {
    setTime(t);
    setError('');
    if (!round) return;
    const night = isOvernightPickup(combineDateTime(date, t));
    if (night && days < 2) { setDays(2); setAuto(true); }
    else if (!night && auto) { setDays(1); setAuto(false); }
  };
  const step = (by: number) => {
    setAuto(false);
    setError('');
    setDays((d) => Math.min(RT_MAX_DAYS, Math.max(minDays, d + by)));
  };

  const save = () => {
    const at = combineDateTime(date, time);
    if (!at) return setError('Choose a pickup date and time.');
    const problem = scheduleProblem(at);
    if (problem) return setError(problem);
    update(
      round
        ? { scheduledAt: at, scheduleByRider: true, tripEndAt: combineDateTime(addDaysISO(date, days - 1), time), tripDays: days, daysAuto: false, timePackage: '', pickupWhen: '' }
        : { scheduledAt: at, scheduleByRider: true, tripEndAt: null, timePackage: '', pickupWhen: '' },
    );
    onClose();
  };

  return (
    <>
      <Dialog
        title={t('Edit your pickup')}
        subtitle={t('Choose your pickup date and time. Available packages and fares will update.')}
        onClose={onClose}
        className="etd"
        footer={<button type="button" className="etd__save" onClick={save}>{t('Update trip')}</button>}
      >
        <div className="etd__grid">
          <label className="etd__field">
            <span>{t('Pickup date')}</span>
            <input type="date" value={date} min={firstDay} max={lastDay} {...opensDatePicker(() => setDateOpen(true))} />
          </label>
          <div className="etd__field">
            <span>{t('Pickup time')}</span>
            <button type="button" className="etd__time" onClick={() => setTimeOpen(true)} aria-label={`${t('Pickup time')}: ${formatTime12(time)}`}>
              {formatTime12(time) || t('Select')}
              <Icon name="clock" size={18} />
            </button>
          </div>
        </div>

        {round ? (
          <div className="etd__days">
            <span id="etd-days">{overnight ? t('Trip days') : t('Days')}{overnight ? <small>{t('Overnight')}</small> : null}</span>
            <div role="group" aria-labelledby="etd-days">
              <button type="button" aria-label={t('One day less')} disabled={days <= minDays} onClick={() => step(-1)}>−</button>
              <output aria-live="polite">{days === 1 ? t('1 day') : t('{n} days', { n: days })}</output>
              <button type="button" aria-label={t('One day more')} disabled={days >= RT_MAX_DAYS} onClick={() => step(1)}>+</button>
            </div>
            <p>{overnight && days === 2 ? `${t('Overnight trip')} · ` : ''}{t('Ends {date}', { date: formatDate(combineDateTime(addDaysISO(date, days - 1), '00:00') ?? new Date()) })}</p>
          </div>
        ) : null}

        {error ? <p className="etd__error" role="alert">{t(error)}</p> : null}
      </Dialog>
      {dateOpen ? <DatePicker title={t('Pickup date')} value={date} min={firstDay} max={lastDay} onClose={() => setDateOpen(false)} onSelect={(iso) => { setDate(iso); setError(''); setDateOpen(false); }} /> : null}
      {timeOpen ? <TimePicker title={t('Pickup time')} date={date} value={time} validate="pickup" onClose={() => setTimeOpen(false)} onConfirm={(t) => { chooseTime(t); setTimeOpen(false); }} /> : null}
    </>
  );
}
