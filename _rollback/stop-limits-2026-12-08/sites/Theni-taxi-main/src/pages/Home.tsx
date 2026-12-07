import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { TripFields, TripExtras, FindCabIcon } from '@/components/TripFields';
import { TripTypeTabs } from '@/components/TripTypeTabs';
import { useSeo, useSiteSchema } from '@/lib/seo';
import { readDraft, writeDraft, tripProblem, type BookingDraft } from '@/lib/bookingDraft';
import { PopularRoutes } from '@/components/PopularRoutes';
import { SITE } from '@/seo/site';
import { ReviewsSection, CatalogSection } from '@/shared/components/PublicContentSections';
import { telHref, whatsappHref } from '@/lib/contact';
import { SUPPORT_PHONE_DISPLAY } from '@core/config/constants';
import localImage from '@/assets/services/local.svg';
import outstationImage from '@/assets/services/outstation.svg';
import airportImage from '@/assets/services/airport.svg';
import tourImage from '@/assets/services/tour.svg';

const SERVICES = [
  { to: '/local-taxi', title: 'Local Taxi', text: 'Hourly and point-to-point rides within Theni, Bodi, Cumbum and Periyakulam.', image: localImage },
  { to: '/outstation-taxi', title: 'Outstation Taxi', text: 'One-way drops and round trips to Madurai, Kodaikanal, Coimbatore and beyond.', image: outstationImage },
  { to: '/airport-taxi', title: 'Airport Taxi', text: 'Flight-timed pickups and drops to Madurai, Coimbatore and Trichy airports.', image: airportImage },
  { to: '/tour-packages', title: 'Tour Packages', text: 'Temple tours, hill-station getaways and multi-day sightseeing packages.', image: tourImage },
];

const STEPS = [
  { title: 'Tell us your trip', text: 'Pickup, drop, date and time — local, outstation, airport or rental.' },
  { title: 'See the upfront fare', text: 'Pick a cab and see the exact price before you confirm. No surprises.' },
  { title: 'Verify by OTP', text: 'A quick one-time code on your phone confirms the booking is yours.' },
  { title: 'Ride with Theni Taxi', text: 'Your driver arrives on time — pay by cash or UPI after the trip.' },
];

export function HomePage() {
  useSiteSchema();
  useSeo({
    title: 'Theni Taxi | Local & Outstation Cab Booking in Theni',
    description: 'Book a reliable taxi in Theni — local rides, Theni to Madurai drop taxi, Kodaikanal hill cabs and airport transfers. Upfront fares, verified drivers, 24/7.',
    keywords: 'theni taxi, taxi in theni, theni to madurai taxi, cab booking theni, theni local taxi, theni to kodaikanal taxi',
    canonical: '/',
  });

  const navigate = useNavigate();
  const [draft, setDraft] = useState<BookingDraft>(() => readDraft());
  // Round trip: a stop box is open and still empty.
  const [addingStop, setAddingStop] = useState(false);
  // The booking page sends the rider back here when the cabs could not be searched.
  const location = useLocation();
  const [error, setError] = useState(() => (location.state as { error?: string } | null)?.error ?? '');

  function update(patch: Partial<BookingDraft>) {
    setError('');
    setDraft((d) => ({ ...d, ...patch }));
  }

  function handleSearch() {
    const problem = tripProblem(draft);
    setError(problem);
    if (problem) return;
    writeDraft(draft);
    navigate('/book', { state: { search: true } });
  }

  return (
    <div className="home">
      <section className="hero">
        <div className="wrap hero__grid">
          <div className="hero__copy">
            <h1>Theni&rsquo;s own <strong>local taxi<em>.</em></strong></h1>
            <p>Local, drop, round trip and airport rides. You see the fare before you book.</p>
            <div className="hero__trust">
              <div><strong>10+ yrs</strong><span>Serving Theni</span></div>
              <div><strong>24/7</strong><span>Always on call</span></div>
              <div><strong>4.8&#9733;</strong><span>Rider rating</span></div>
              <div><strong>50+</strong><span>Routes covered</span></div>
            </div>          </div>

          <div className="book-widget">
            <div className="book-widget__head">
              <h2>Book your taxi</h2>
            </div>
            <TripTypeTabs compact value={draft.tripType} onChange={(t) => update({ tripType: t })} />
            <form onSubmit={(e) => { e.preventDefault(); handleSearch(); }}>
              <div style={{ display: 'grid', gap: 14 }}>
                <TripFields idPrefix="home" draft={draft} onChange={update} addingStop={addingStop} onAddingStop={setAddingStop} />
                <TripExtras idPrefix="home" draft={draft} onChange={update} addingStop={addingStop} onAddingStop={setAddingStop} />
              </div>
              {error ? <p className="field__error">{error}</p> : null}
              <button type="submit" className="btn btn--primary btn--lg find-cab">
                <FindCabIcon /> Find Cab
              </button>
            </form>          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <header className="sec-head">
            <span className="eyebrow">What we offer</span>
            <h2>Every kind of trip out of Theni</h2>
            <p className="sec-head__text">From a quick hop across town to a multi-day hill-station tour, booked the same simple way.</p>
          </header>
          <div className="grid grid--4">
            {SERVICES.map((s) => (
              <Link to={s.to} key={s.to} className="service-card">
                <img className="service-card__image" src={s.image} alt="" loading="lazy" />
                <h3>{s.title}</h3>
                <p>{s.text}</p>
                <span className="service-card__link">Learn more &rarr;</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="band band--surface">
        <div className="wrap">
          <header className="sec-head">
            <span className="eyebrow">How it works</span>
            <h2>Booking a cab with us is this simple</h2>
          </header>
          <div className="steps">
            {STEPS.map((s, i) => (
              <div className="step" key={s.title}>
                <span className="step__num">{i + 1}</span>
                <h4>{s.title}</h4>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <header className="sec-head">
            <span className="eyebrow">Popular routes</span>
            <h2>Theni to everywhere riders ask for</h2>
          </header>
          <PopularRoutes />
        </div>
      </section>

      <section className="band band--surface">
        <ReviewsSection brand={SITE.name} />
      </section>

      <section className="band">
        <CatalogSection brand={SITE.name} toursOnly />
      </section>

      <section className="band">
        <div className="wrap">
          <div className="call-desk">
            <div>
              <span className="call-desk__kicker">24/7 support</span>
              <h2>Need a cab right now?</h2>
              <p>Call or WhatsApp us — we&rsquo;ll have a driver on the way.</p>
            </div>
            <div className="call-desk__tiles">
              <a href={telHref()}>
                <i aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.7 3.6.8.6 0 1 .5 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.2c.5 0 1 .4 1 1 .1 1.3.4 2.5.8 3.6.1.4 0 .8-.2 1z" /></svg>
                </i>
                <span><small>Call us</small><strong>{SUPPORT_PHONE_DISPLAY}</strong></span>
                <svg className="call-desk__go" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </a>
              <a href={whatsappHref()} target="_blank" rel="noopener noreferrer">
                <i className="call-desk__wa" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.4A8.4 8.4 0 1 1 21 11.5z" /></svg>
                </i>
                <span><small>WhatsApp</small><strong>Chat with us</strong></span>
                <svg className="call-desk__go" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
