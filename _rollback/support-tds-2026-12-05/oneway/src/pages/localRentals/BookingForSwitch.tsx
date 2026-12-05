// "Booking for": Self or Someone else, always in view above Ride now / Schedule. Someone else asks for that person's name
// and mobile number. It only collects the choice; LocalRentalsPage checks it and sends it with the booking.
import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icon';
import { isValidIndianMobile } from '@core/utils/format';
import { useT } from '@/i18n';

export interface BookingFor {
  forOther: boolean;
  passengerName: string;
  passengerMobile: string;
}

export const SELF_BOOKING: BookingFor = { forOther: false, passengerName: '', passengerMobile: '' };

export function BookingForSwitch({ value, onChange, disabled }: { value: BookingFor; onChange: (next: BookingFor) => void; disabled?: boolean }) {
  const t = useT();
  const set = (patch: Partial<BookingFor>) => onChange({ ...value, ...patch });
  // OK folds the two fields away into one line (name and number, with Edit); choosing Self clears it again.
  const [done, setDone] = useState(false);
  const ready = value.passengerName.trim().length > 0 && isValidIndianMobile(value.passengerMobile);
  useEffect(() => { if (!value.forOther) setDone(false); }, [value.forOther]);
  const confirm = () => { if (ready) { (document.activeElement as HTMLElement | null)?.blur?.(); setDone(true); } };
  return (
    <div className="lr-for">
      {/* One slim line: the question at the left, two small choice chips at the right (a dot marks the one picked). */}
      <div className="lr-for__bar">
        <span className="lr-for__label" id="lr-for-label">{t('Booking for')}</span>
        <div className="lr-for__chips" role="radiogroup" aria-labelledby="lr-for-label">
          <button type="button" role="radio" aria-checked={!value.forOther} disabled={disabled} className={`lr-for__chip${!value.forOther ? ' is-on' : ''}`} onClick={() => set({ forOther: false })}>
            <i aria-hidden="true" />{t('Self')}
          </button>
          <button type="button" role="radio" aria-checked={value.forOther} disabled={disabled} className={`lr-for__chip${value.forOther ? ' is-on' : ''}`} onClick={() => set({ forOther: true })}>
            <i aria-hidden="true" />{t('Someone else')}
          </button>
        </div>
      </div>
      {value.forOther && done && ready ? (
        <div className="lr-who-sum">
          <span className="lr-who__icon" aria-hidden="true"><Icon name="user" size={17} /></span>
          <span className="lr-who-sum__text">
            <strong>{value.passengerName.trim()}</strong>
            <small className="num">+91 {value.passengerMobile}</small>
          </span>
          <button type="button" className="lr-who-sum__edit" disabled={disabled} onClick={() => setDone(false)}>{t('Edit')}</button>
        </div>
      ) : value.forOther ? (
        // The same two lines as the passenger details on the review page: an outlined icon on a dashed route, the label over the value.
        <div className="lr-who">
          <div className="lr-who__row">
            <span className="lr-who__icon" aria-hidden="true"><Icon name="user" size={17} /></span>
            <div className="lr-who__body">
              <label htmlFor="lr-who-name">{t('Passenger name')}</label>
              <input id="lr-who-name" type="text" autoComplete="off" maxLength={60} placeholder={t('Full name')} value={value.passengerName} disabled={disabled}
                onChange={(e) => set({ passengerName: e.target.value })} />
            </div>
          </div>
          <div className="lr-who__row">
            <span className="lr-who__icon" aria-hidden="true"><Icon name="phone" size={17} /></span>
            <div className="lr-who__body">
              <label htmlFor="lr-who-mobile">{t('Passenger mobile number')}</label>
              <div className="lr-who__pax">
                <span className="lr-who__code" aria-hidden="true">+91</span>
                <input id="lr-who-mobile" type="tel" inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={10} placeholder="9876543210" value={value.passengerMobile} disabled={disabled}
                  onChange={(e) => set({ passengerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } }} />
              </div>
            </div>
            <button type="button" className="lr-who__ok" disabled={disabled || !ready} onClick={confirm}>{t('OK')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
