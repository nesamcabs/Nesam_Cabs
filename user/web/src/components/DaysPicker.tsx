// The round-trip "How many days?" sheet: a neat list, one row per day count, with the day the cab comes back under it.
// It replaces the phone's plain drop-down list. Tapping a row chooses it; Done confirms.
import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from './ui';
import { dateLocale, useT } from '@/i18n';
import './daysPicker.css';

/** The calendar date `n` days after a YYYY-MM-DD date. */
const addDays = (iso: string, n: number): Date => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d;
};

export function DaysPicker({
  value,
  min,
  max,
  date,
  onConfirm,
  onClose,
}: {
  value: number;
  min: number;
  max: number;
  /** The pickup date (YYYY-MM-DD); empty = the return day is not shown. */
  date: string;
  onConfirm: (days: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState(Math.min(max, Math.max(min, value)));
  const listRef = useRef<HTMLDivElement>(null);

  // Opens with the current choice in view.
  useEffect(() => {
    const on = listRef.current?.querySelector<HTMLElement>('.is-on');
    const box = listRef.current;
    if (box && on) box.scrollTop = Math.max(0, on.offsetTop - box.offsetTop - box.clientHeight / 2 + on.offsetHeight / 2);
  }, []);

  const backOn = (n: number) => {
    if (n === 1) return t('Same day');
    if (!date) return '';
    const d = addDays(date, n - 1);
    return t('Back on {day}', { day: d.toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short' }) });
  };

  return (
    <Dialog
      title={t('How many days?')}
      subtitle={t('Your cab stays with you all days.')}
      onClose={onClose}
      footer={
        <Button icon="check" onClick={() => onConfirm(picked)}>
          {t('Done')}
        </Button>
      }
    >
      <div className="dayspick" ref={listRef} role="listbox" aria-label={t('Trip days')}>
        {Array.from({ length: max - min + 1 }, (_, i) => i + min).map((n) => (
          <button
            key={n}
            type="button"
            role="option"
            aria-selected={n === picked}
            className={`dayspick__row ${n === picked ? 'is-on' : ''}`}
            onClick={() => setPicked(n)}
            onDoubleClick={() => onConfirm(n)}
          >
            <span className="dayspick__text">
              <b>{n === 1 ? t('1 day') : t('{n} days', { n })}</b>
              <small>{backOn(n)}</small>
            </span>
            <i className="dayspick__tick" aria-hidden="true" />
          </button>
        ))}
      </div>
    </Dialog>
  );
}
