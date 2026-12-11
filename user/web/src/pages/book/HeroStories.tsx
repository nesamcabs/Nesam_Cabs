// The phone hero of the booking page: the service headline over photographs of places that change by themselves, each with
// its name. Tablets and desktops keep the logo hero (HeroCopy in BookPage). The app's copy is app/src/components/HeroStories.tsx.
import { useEffect, useState } from 'react';
import { splitHeadline } from './headline';
import { storyOrder, storyPhoto } from './places';
import './heroStories.css';

const EVERY_MS = 3600;

export function HeroStories({ headline, subtitle, round, copyKey }: { headline: string; subtitle: string; round: boolean; copyKey: string }) {
  // All 31 places, in a new order on every visit (places.ts). Place names stay in English, as on road signs and in the booking.
  const [order] = useState(() => storyOrder());
  const [at, setAt] = useState(0);
  // A photograph is added only when its turn comes, so the first paint downloads one; the next is fetched a little early.
  const [seen, setSeen] = useState(0);
  const [first, second] = splitHeadline(headline);
  const place = order[at]!;

  useEffect(() => {
    const next = order[(at + 1) % order.length];
    if (next) new Image().src = storyPhoto(next);
  }, [at, order]);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setAt((n) => {
        const next = (n + 1) % order.length;
        setSeen((s) => Math.max(s, next));
        return next;
      });
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [order]);

  return (
    <div className={`stories${round ? ' stories--round' : ''}`}>
      <div className="stories__reel" aria-hidden="true">
        {order.map((p, i) => (i <= seen ? (
          <img key={p.id} src={storyPhoto(p)} alt="" className={i === at ? 'is-on' : undefined} width={900} height={600} style={{ objectPosition: `50% ${p.focus}%` }} />
        ) : null))}
      </div>
      {/* A soft shade from the top edge, behind the words only; it follows the photo with the same crossfade. */}
      <div className="stories__veil" aria-hidden="true" style={{ opacity: place.shade }} />
      <h1 key={copyKey} className="stories__title" aria-live="polite">
        <span className="stories__line">{first}</span> <span className="stories__line stories__line--red">{second}</span>{' '}
        <span className="stories__sub">{subtitle}</span>
      </h1>
      <p className="stories__place" aria-hidden="true">
        <svg width="11" height="14" viewBox="0 0 24 30" fill="currentColor"><path d="M12 0C5.4 0 0 5 0 11.5 0 20 12 30 12 30s12-10 12-18.5C24 5 18.6 0 12 0Zm0 16a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Z" /></svg>
        {place.name}
      </p>
    </div>
  );
}
