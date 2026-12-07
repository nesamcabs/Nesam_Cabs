import type { TripType } from '@core/types';

const TABS: { value: TripType; label: string; short?: string }[] = [
  { value: 'One Way', label: 'One Way' },
  { value: 'Round Trip', label: 'Round Trip' },
  { value: 'Airport Taxi', label: 'Airport' },
  { value: 'Local Rental', label: 'Hourly Rental', short: 'Rental' },
];

export function TripTypeTabs({ value, onChange, compact }: { value: TripType; onChange: (t: TripType) => void; compact?: boolean }) {
  return (
    <div className="tabs trip-tabs" role="tablist" aria-label="Trip type">
      {TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={value === t.value}
          className={`tabs__btn ${value === t.value ? 'is-on' : ''}`}
          onClick={() => onChange(t.value)}
        >
          {compact ? t.short ?? t.label : t.label}
        </button>
      ))}
    </div>
  );
}
