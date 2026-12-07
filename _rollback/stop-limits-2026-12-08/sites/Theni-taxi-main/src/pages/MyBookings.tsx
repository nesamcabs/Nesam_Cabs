import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSeo } from '@/lib/seo';
import { BackButton } from '@/components/BackButton';
import { useAuth } from '@/components/AuthProvider';
import { CustomerDataProvider, useCustomerData } from '@core/context/CustomerData';
import { formatDate, formatINR, formatTime } from '@core/utils/format';
import { tabOfTrip, tripStatusChip, type TripTab } from '@core/utils/tripView';
import type { TripRecord } from '@core/types';

const TABS: TripTab[] = ['Upcoming', 'Completed', 'Cancelled'];
const EMPTY: Record<TripTab, string> = {
  Upcoming: 'No upcoming bookings yet.',
  Completed: 'No completed trips yet.',
  Cancelled: 'No cancelled bookings.',
};

function BookingRow({ trip }: { trip: TripRecord }) {
  const chip = tripStatusChip(trip);
  const when = trip.scheduledAt ?? trip.completedAt ?? trip.cancelledAt ?? trip.createdAt;
  return (
    <li>
      <Link className="acc-booking" to={`/trip/${trip.id}`}>
        <span className="acc-booking__top">
          <span>{when ? `${formatDate(when)}, ${formatTime(when)}` : trip.date}</span>
          <span className="acc-booking__tag" style={{ color: chip.fg, background: chip.bg }}>{chip.label}</span>
        </span>
        <span className="acc-booking__route">
          <b>{trip.pickup.name}</b>
          <i aria-hidden="true">→</i>
          <b>{trip.drop.name}</b>
        </span>
        <span className="acc-booking__foot">
          <span>{trip.tripType}{trip.bookingId ? ` · #${trip.bookingId}` : ''}</span>
          <strong>{trip.fare > 0 ? formatINR(trip.fare) : ''}</strong>
        </span>
      </Link>
    </li>
  );
}

function BookingList() {
  const { trips, tripsLoading, tripsError, retryTrips } = useCustomerData();
  const [tab, setTab] = useState<TripTab>('Upcoming');
  const shown = useMemo(() => {
    const list = trips.filter((t) => tabOfTrip(t) === tab);
    const at = (t: TripRecord) => (t.scheduledAt ?? t.completedAt ?? t.cancelledAt ?? t.createdAt)?.getTime() ?? 0;
    return tab === 'Upcoming' ? list.sort((a, b) => at(a) - at(b)) : list.sort((a, b) => at(b) - at(a));
  }, [trips, tab]);

  return (
    <>
      <div className="acc-tabs" role="tablist" aria-label="Booking status">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tripsError ? (
        <p className="acc-empty">
          {tripsError} <button type="button" className="acc-link" onClick={retryTrips}>Try again</button>
        </p>
      ) : tripsLoading ? (
        <p className="acc-empty"><span className="spinner spinner--brand" /></p>
      ) : shown.length === 0 ? (
        <div className="acc-empty">
          <p>{EMPTY[tab]}</p>
          {tab === 'Upcoming' ? <Link to="/" className="btn btn--primary">Book a taxi</Link> : null}
        </div>
      ) : (
        <ul className="acc-list">{shown.map((t) => <BookingRow key={t.id} trip={t} />)}</ul>
      )}
    </>
  );
}

export function MyBookingsPage() {
  useSeo({ title: 'My Bookings', canonical: '/my-bookings', noindex: true });
  const { profile, initializing, requireProfile } = useAuth();

  return (
    <div className="wrap acc-page">
      <BackButton />
      <h1 className="acc-title">My Bookings</h1>
      {initializing ? (
        <p className="acc-empty"><span className="spinner spinner--brand" /></p>
      ) : !profile ? (
        <div className="acc-empty">
          <p>Login with your mobile number to see your bookings.</p>
          <button type="button" className="btn btn--primary" onClick={() => void requireProfile().catch(() => undefined)}>Login</button>
        </div>
      ) : (
        <CustomerDataProvider profile={profile}>
          <BookingList />
        </CustomerDataProvider>
      )}
    </div>
  );
}
