import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES, type RouteCorridor } from '@/data/routesData';
import madurai from '@/assets/routes/madurai.webp';
import maduraiAirport from '@/assets/routes/madurai-airport.webp';
import kodaikanal from '@/assets/routes/kodaikanal.webp';
import munnar from '@/assets/routes/munnar.webp';
import thekkady from '@/assets/routes/thekkady.webp';
import coimbatore from '@/assets/routes/coimbatore.webp';
import dindigul from '@/assets/routes/dindigul.webp';
import trichy from '@/assets/routes/trichy.webp';
import rameswaram from '@/assets/routes/rameswaram.webp';
import kanyakumari from '@/assets/routes/kanyakumari.webp';
import '@/styles/popular-routes.css';

const PICTURES: Record<string, string> = {
  madurai,
  'madurai-airport': maduraiAirport,
  kodaikanal,
  munnar,
  thekkady,
  coimbatore,
  dindigul,
  trichy,
  rameswaram,
  kanyakumari,
};

// The two large cards. They lead the list so every row of the grid stays full.
const FEATURED = ['madurai', 'kodaikanal'];
const ORDERED: RouteCorridor[] = [
  ...ROUTES.filter((r) => FEATURED.includes(r.slug)),
  ...ROUTES.filter((r) => !FEATURED.includes(r.slug)),
];

export function PopularRoutes() {
  const [all, setAll] = useState(false);

  return (
    <>
      <div className={`proutes ${all ? '' : 'proutes--short'}`}>
        {ORDERED.map((r) => (
          <Link
            key={r.slug}
            to={`/theni-to/${r.slug}`}
            className={`proute ${FEATURED.includes(r.slug) ? 'proute--big' : ''}`}
          >
            <span className="proute__photo">
              {PICTURES[r.slug] ? <img src={PICTURES[r.slug]} alt="" loading="lazy" /> : null}
            </span>
            <span className="proute__km">
              <strong>{r.distanceKm}</strong>
              <small>km</small>
            </span>
            <span className="proute__body">
              <small className="proute__from">Theni to</small>
              <strong className="proute__name">{r.destination}</strong>
              <span className="proute__trip">
                <span className="proute__road" aria-hidden="true">
                  <svg className="proute__car" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11a2 2 0 0 1 2 2v4a1 1 0 0 1-1 1h-1v1a1 1 0 0 1-2 0v-1H7v1a1 1 0 0 1-2 0v-1H4a1 1 0 0 1-1-1v-4a2 2 0 0 1 2-2zm2.1 0h9.8l-1.3-3.5H8.4zM7 15.6a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6zm10 0a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z" />
                  </svg>
                </span>
                <span className="proute__time">
                  <span className="proute__dist">{r.distanceKm} km · </span>
                  {r.travelTime}
                </span>
              </span>
            </span>
          </Link>
        ))}
      </div>
      <button type="button" className="proutes__more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
        {all ? 'Show fewer routes' : `View all ${ROUTES.length} routes`}
      </button>
    </>
  );
}
