// The phone hero of the booking page: the service headline over photographs of places that change by themselves, each with
// its name. Tablets and desktops keep the logo hero (HeroCopy in BookPage). The app's copy is app/src/components/HeroStories.tsx.
import { useEffect, useState } from 'react';
import { splitHeadline } from './headline';
import './heroStories.css';

// Place names stay in English, as they are on road signs and in the booking. The last number is how strong the shade behind
// the words is for that photo, measured so the white words read at 4.5:1 or better (a dark photo needs less).
const PLACES = [
  ['Kodaikanal', '/nesam/stories/kodaikanal.jpg', 0.7],
  ['Madurai', '/nesam/stories/madurai.jpg', 0.65],
  ['Rameswaram', '/nesam/stories/rameswaram.jpg', 0.65],
  ['Thanjavur', '/nesam/stories/thanjavur.jpg', 0.65],
] as const;
const EVERY_MS = 3600;

export function HeroStories({ headline, subtitle, round, copyKey }: { headline: string; subtitle: string; round: boolean; copyKey: string }) {
  const [at, setAt] = useState(0);
  // A photograph is fetched just before its turn, so the first paint downloads two rather than all four.
  const [seen, setSeen] = useState(1);
  const [first, second] = splitHeadline(headline);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setAt((n) => {
        const next = (n + 1) % PLACES.length;
        setSeen((s) => Math.max(s, Math.min(next + 1, PLACES.length - 1)));
        return next;
      });
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className={`stories${round ? ' stories--round' : ''}`}>
      <div className="stories__reel" aria-hidden="true">
        {PLACES.map(([name, src], i) => (i <= seen ? <img key={name} src={src} alt="" className={i === at ? 'is-on' : undefined} width={900} height={600} /> : null))}
      </div>
      {/* A soft shade from the top edge, behind the words only; it follows the photo with the same crossfade. */}
      <div className="stories__veil" aria-hidden="true" style={{ opacity: PLACES[at]![2] }} />
      <h1 key={copyKey} className="stories__title" aria-live="polite">
        <span className="stories__line">{first}</span> <span className="stories__line stories__line--red">{second}</span>{' '}
        <span className="stories__sub">{subtitle}</span>
      </h1>
      <p className="stories__place" aria-hidden="true">
        <svg width="11" height="14" viewBox="0 0 24 30" fill="currentColor"><path d="M12 0C5.4 0 0 5 0 11.5 0 20 12 30 12 30s12-10 12-18.5C24 5 18.6 0 12 0Zm0 16a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Z" /></svg>
        {PLACES[at]![0]}
      </p>
    </div>
  );
}
