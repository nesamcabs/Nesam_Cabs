import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/components/AuthProvider';
import { useSeo } from '@/lib/seo';
import { readDraft, clearDraft, tripProblem, type BookingDraft } from '@/lib/bookingDraft';
import { useRideCategories } from '@/lib/useRideCategories';
import { getRoute } from '@core/services/geoService';
import { isOutstation, serviceName } from '@core/services/pricingService';
import { createRideRequest } from '@core/services/rideService';
import { useServerQuotes } from '@core/hooks/useServerQuotes';
import { composeBookingNotes, inclusionLine, quotedInclusionLine } from '@core/utils/bookingRules';
import { buildFareBreakup } from '@core/utils/fareBreakup';
import '@/styles/review.css';
import { formatINR, formatDistance, formatDuration, formatDate, formatTime } from '@core/utils/format';
import { ReviewExtras } from '@/components/ReviewExtras';
import { CabIcon } from '@/shared/components/CabParts';
import type { FareBreakdown, GeoPlace, RideCategory, RouteInfo } from '@core/types';
import type { QuoteRequest, ServerCategoryQuote } from '@core/services/quoteService';

/** quotedInclusionLine() can come back blank once a confirmed quote lacks included-km/extra-km fields
 * (common outside Local Rental) — fall back to the category's own line instead of showing nothing. */
function inclusionLineFor(sq: ServerCategoryQuote | undefined, c: RideCategory, outstation: boolean): string {
  return quotedInclusionLine(sq, c, outstation) || inclusionLine(c, outstation);
}

/** "Suv" and "Muv" are initials: shown in capitals. */
const cabName = (name: string) => (/^(suv|muv)$/i.test(name.trim()) ? name.trim().toUpperCase() : name);

type Step = 'finding' | 'categories' | 'review';
export function BookPage() {
  useSeo({ title: 'Book a Taxi in Theni', description: 'Book a local, outstation, airport or hourly-rental taxi in Theni. Upfront fares, instant confirmation.', canonical: '/book', noindex: true });

  const navigate = useNavigate();
  const { requireProfile } = useAuth();
  const [step, setStep] = useState<Step>('finding');
  const [draft] = useState<BookingDraft>(() => readDraft());
  const [route, setRoute] = useState<RouteInfo | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const { categories } = useRideCategories();
  const pickupTime = useMemo(() => new Date(draft.scheduledAt), [draft.scheduledAt]);

  const quoteRequest: QuoteRequest | null = useMemo(() => {
    if (!draft.pickup || !draft.drop) return null;
    return {
      pickup: draft.pickup,
      drop: draft.drop,
      tripType: draft.tripType,
      scheduledAt: pickupTime.toISOString(),
      tripEndAt: draft.tripType === 'Round Trip' && draft.tripEndAt ? new Date(draft.tripEndAt).toISOString() : undefined,
      stops: draft.tripType === 'Round Trip' && draft.stops.length ? draft.stops : undefined,
      rentalHours: draft.tripType === 'Local Rental' ? draft.rentalHours : undefined,
      // NESAM's fares: whatever the office sets for NESAM is what Theni Taxi charges.
      brand: 'nesam',
    };
  }, [draft, pickupTime]);

  const quote = useServerQuotes(quoteRequest, step !== 'finding');

  // The trip form is on the home page only; this page starts at the cabs.
  const location = useLocation();
  const searched = useRef(false);
  const toHome = (error?: string) => navigate('/', { replace: true, state: error ? { error } : null });

  async function findCabs() {
    if (!draft.pickup || !draft.drop) return toHome();
    const problem = tripProblem(draft);
    if (problem) return toHome(problem);
    try {
      setRoute(await getRoute(draft.pickup, draft.drop));
      setStep('categories');
    } catch {
      toHome('Could not calculate the route. Please try again.');
    }
  }

  useEffect(() => {
    if (searched.current) return;
    searched.current = true;
    if ((location.state as { search?: boolean } | null)?.search) void findCabs();
    else toHome();
  });

  const back = () => (step === 'review' ? setStep('categories') : navigate('/'));

  const outstation = route ? isOutstation(route.distanceKm) : false;
  const selectedCategory = categories.find((c) => c.id === selectedCategoryId) || null;
  const selectedServerQuote = quote.data?.quotes.find((q) => q.categoryId === selectedCategoryId && q.ok);
  // Only the server's fare is ever shown, so the site cannot show a price that differs from NESAM's.
  const selectedFare: FareBreakdown | null = selectedServerQuote?.fare ?? null;
  const anyFare = categories.some((c) => quote.data?.quotes.some((q) => q.categoryId === c.id && q.ok && q.fare));
  // "Extra Charges" says "not included in total", so it gets only the lines outside the fare.
  const extraLines = selectedCategory && selectedFare
    ? (selectedServerQuote?.breakup?.lines ?? buildFareBreakup(selectedCategory, selectedFare, outstation).lines).filter((l) => l.treatment === 'extra')
    : [];

  // An estimate from the road time; no traffic or halts counted.
  const reachAt = route ? new Date(pickupTime.getTime() + route.durationMin * 60000) : null;

  async function handleSubmit() {
    if (!draft.pickup || !draft.drop || !route || !selectedCategory || !selectedFare) return;
    if (!termsAccepted) return setSubmitError('Please accept the booking terms to continue.');
    setSubmitError('');
    setSubmitting(true);
    try {
      const profile = await requireProfile();
      // The booking is recorded as a NESAM one, so the note tells the office it came from this site.
      const finalNotes = ['Booked on Theni Taxi', composeBookingNotes({ flight: draft.tripType === 'Airport Taxi' ? draft.flight : undefined, notes })].filter(Boolean).join(' | ');
      const result = await createRideRequest({
        profile,
        pickup: draft.pickup,
        drop: draft.drop,
        category: selectedCategory,
        route,
        fare: selectedFare,
        tripType: draft.tripType,
        paymentMethod: 'Cash',
        couponCode: '',
        notes: finalNotes,
        scheduledAt: pickupTime,
        tripEndAt: draft.tripType === 'Round Trip' && draft.tripEndAt ? new Date(draft.tripEndAt) : undefined,
        stops: draft.tripType === 'Round Trip' ? draft.stops : [],
        termsAccepted: true,
        rentalHours: draft.tripType === 'Local Rental' ? draft.rentalHours : undefined,
        source: 'nesam',
        bookingSource: 'nesam',
        brand: 'nesam',
      });
      clearDraft();
      navigate(`/book/confirmation/${result.id}`);
    } catch (err) {
      setSubmitError((err as Error)?.message || 'Could not submit your booking. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="book-page">
      <div className="wrap">
        <div className={`book-shell book-shell--${step}`}>
          <div className="book-card">
            {step === 'finding' && <p className="muted" role="status" style={{ textAlign: 'center' }}>Finding cabs…</p>}

            {step === 'categories' && route && (
              <>
                <header className="route-head">
                  <div className="route-head__top">
                    <button type="button" aria-label="Back" onClick={back}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M15 6l-6 6 6 6" />
                      </svg>
                    </button>
                    <h2>Choose your cab</h2>
                  </div>
                  <div className="route-head__card">
                    <div className="route-head__trip">
                      <div>
                        <small>From</small>
                        <strong>{draft.pickup?.name}</strong>
                      </div>
                      <span className="route-head__path" aria-hidden="true">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4 12h16M14 6l6 6-6 6" />
                        </svg>
                      </span>
                      <div>
                        <small>To</small>
                        <strong>{draft.drop?.name}</strong>
                      </div>
                    </div>
                    <ul className="route-head__facts">
                      <li>{formatDistance(route.distanceKm)}</li>
                      <li>{formatDuration(route.durationMin)}</li>
                      <li>{serviceName(draft.pickup as GeoPlace, draft.drop as GeoPlace, route.distanceKm, draft.tripType)}</li>
                    </ul>
                  </div>
                </header>

                {quote.status === 'error' ? (
                  <div className="alert alert--error" style={{ marginBottom: 14 }}>
                    {quote.error} <button type="button" className="btn btn--secondary btn--sm" onClick={quote.retry}>Try again</button>
                  </div>
                ) : null}

                <div className="cab-list">
                  {categories.map((c) => {
                    const sq = quote.data?.quotes.find((q) => q.categoryId === c.id && q.ok);
                    const fare = sq?.fare;
                    if (!fare) return null;
                    const on = selectedCategoryId === c.id;
                    return (
                      <button key={c.id} type="button" className={`cab ${on ? 'is-selected' : ''}`} aria-pressed={on} onClick={() => setSelectedCategoryId(c.id)}>
                        <span className="cab__pic">
                          {c.imageUrl ? <img src={c.imageUrl} alt="" /> : <CabIcon kind="road" size={26} />}
                        </span>
                        <span className="cab__info">
                          <strong>{cabName(c.name)}</strong>
                          <span>{c.seats} seats · AC</span>
                        </span>
                        <span className="cab__price">
                          {sq?.strikeTotal ? <s>{formatINR(sq.strikeTotal)}</s> : null}
                          <strong>{formatINR(fare.total)}</strong>
                        </span>
                        <span className="cab__incl">{inclusionLineFor(sq, c, outstation)}</span>
                      </button>
                    );
                  })}
                  {categories.length === 0 || quote.status === 'loading' && !anyFare ? <p className="muted">Getting fares…</p> : null}
                  {quote.status === 'ready' && categories.length > 0 && !anyFare ? <p className="muted">No cab is available for this trip. Please call us.</p> : null}
                </div>

                <div className="cab-bar">
                  <div className="cab-road">
                    {selectedCategory && selectedFare ? (
                      <button type="button" className="cab-road__go" onClick={() => setStep('review')}>
                        <span>Continue · {cabName(selectedCategory.name)}</span>
                        <strong>{formatINR(selectedFare.total)}</strong>
                      </button>
                    ) : (
                      <button type="button" className="cab-road__go" disabled>
                        Choose a cab
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {step === 'review' && selectedCategory && selectedFare && route && draft.pickup && draft.drop && (
              <>
                <header className="rv-top">
                  <button type="button" aria-label="Back" onClick={back}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M15 6l-6 6 6 6" />
                    </svg>
                  </button>
                  <h2>Review your trip</h2>
                </header>

                <section className="rv-panel" aria-label="Your trip">
                  <div className="rv-ends">
                    <div>
                      <small>From</small>
                      <strong>{draft.pickup.name}</strong>
                      <span>{formatDate(pickupTime)}, {formatTime(pickupTime)}</span>
                    </div>
                    <div>
                      <small>To</small>
                      <strong>{draft.drop.name}</strong>
                      <span>Drop</span>
                    </div>
                  </div>
                  <dl className="rv-facts">
                    <div><dt>Cab</dt><dd>{cabName(selectedCategory.name)}</dd></div>
                    <div><dt>Trip</dt><dd>{draft.tripType}</dd></div>
                    <div><dt>Distance</dt><dd>{formatDistance(route.distanceKm)}</dd></div>
                  </dl>
                </section>

                <div className="rv-panel rv-total">
                  <span>Total fare{selectedFare.gst > 0 ? <small>GST included</small> : null}</span>
                  <strong>{formatINR(selectedFare.total)}</strong>
                </div>

                <div className="rv-body">
                  <ReviewExtras lines={extraLines} />

                  {noteOpen || notes ? (
                    <div className="field rv-note">
                      <input type="text" aria-label="Note for the driver" autoFocus value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Landmark, luggage…" maxLength={250} />
                    </div>
                  ) : (
                    <button type="button" className="rv-add" onClick={() => setNoteOpen(true)}>
                      Add a note for the driver<span aria-hidden="true">+</span>
                    </button>
                  )}

                  <div className="rv-foot">
                    <label className="terms-row">
                      <input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} />
                      I agree to Theni Taxi&rsquo;s booking &amp; cancellation terms.
                    </label>

                    {submitError ? <p className="alert alert--error">{submitError}</p> : null}

                    <button type="button" className="btn btn--primary btn--lg rv-go" onClick={handleSubmit} disabled={submitting || !termsAccepted}>
                      {submitting ? <span className="spinner" /> : 'Confirm booking'}
                    </button>                  </div>
                </div>
              </>
            )}
          </div>

          {step !== 'finding' && draft.pickup && draft.drop ? (
            <aside className="summary-card" aria-label="Trip summary">
              <div className="summary-times">
                <strong>{formatTime(pickupTime)}</strong>
                <span className="summary-times__road">{route ? <span>{formatDuration(route.durationMin)}</span> : null}</span>
                {reachAt ? <strong>{formatTime(reachAt)}</strong> : null}
              </div>
              <div className="summary-ends">
                <div>
                  <strong>{draft.pickup.name}</strong>
                  <span>Pickup</span>
                </div>
                <div>
                  <strong>{draft.drop.name}</strong>
                  <span>{reachAt ? 'Reach about' : 'Drop'}</span>
                </div>
              </div>
              <p className="summary-foot">
                {formatDate(pickupTime)}
                {route ? ` · ${formatDistance(route.distanceKm)}` : ''}
                {reachAt && formatDate(reachAt) !== formatDate(pickupTime) ? ` · reaches ${formatDate(reachAt)}` : ''}
              </p>
              {selectedFare ? (
                <div className="summary-total">
                  <span>Total fare{selectedFare.gst > 0 ? <small>GST included</small> : null}</span>
                  <strong>{formatINR(selectedFare.total)}</strong>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
