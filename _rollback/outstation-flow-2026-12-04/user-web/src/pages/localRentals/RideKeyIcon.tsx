// The four keys under a booked ride, drawn as one set. The parts that move are named (rk-…) and animated in
// localRentals.css; at rest each drawing is complete, so nothing is lost for people who prefer less motion.
export type RideKey = 'call' | 'details' | 'new' | 'cancel';

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function RideKeyIcon({ name }: { name: RideKey }) {
  return (
    <svg className={`rk rk--${name}`} viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" focusable="false">
      {name === 'call' ? (
        <>
          {/* A handset that rings, with two waves leaving it. */}
          <path
            className="rk-phone"
            fill="currentColor"
            d="M6.6 3.5c.5 0 1 .3 1.2.8l1.3 3.2c.2.5.1 1-.3 1.4L7.4 10.3a11.4 11.4 0 0 0 6.3 6.3l1.4-1.4c.4-.4.9-.5 1.4-.3l3.2 1.3c.5.2.8.7.8 1.2v2.1c0 .8-.7 1.5-1.5 1.4C10.7 20.4 3.6 13.3 3.1 5c0-.8.6-1.5 1.4-1.5z"
          />
          <path className="rk-wave rk-wave--near" {...line} d="M14.2 6.9a3.4 3.4 0 0 1 2.9 2.9" />
          <path className="rk-wave rk-wave--far" {...line} d="M14.6 3.2a7.2 7.2 0 0 1 6.2 6.2" />
        </>
      ) : name === 'details' ? (
        <>
          {/* A trip slip whose lines write themselves. */}
          <path {...line} d="M6 3.5h12a1 1 0 0 1 1 1v16l-2.3-1.4-2.4 1.4-2.3-1.4-2.3 1.4-2.4-1.4L5 20.5v-16a1 1 0 0 1 1-1z" />
          <path className="rk-write rk-write--1" {...line} pathLength={1} d="M8.7 8h6.6" />
          <path className="rk-write rk-write--2" {...line} pathLength={1} d="M8.7 11.5h6.6" />
          <path className="rk-write rk-write--3" {...line} pathLength={1} d="M8.7 15h3.8" />
        </>
      ) : name === 'new' ? (
        <>
          {/* A cab from the front, with its roof lamp, rocking as if its engine is running. */}
          <g className="rk-cab" fill="currentColor">
            <rect x="9.4" y="3.6" width="5.2" height="2.8" rx="1" />
            <path d="M7.5 6.9h9a1.8 1.8 0 0 1 1.7 1.2l1.2 3.2c.8.4 1.4 1.2 1.4 2.2v3.9a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1v-3.9c0-1 .6-1.8 1.4-2.2l1.2-3.2a1.8 1.8 0 0 1 1.7-1.2z" />
            <rect x="5" y="17.6" width="3" height="3" rx="1" />
            <rect x="16" y="17.6" width="3" height="3" rx="1" />
            <path fill="#fff" d="M7.8 8.6h8.4l1 2.8H6.8z" />
            <circle className="rk-lamp" fill="#fff" cx="6.6" cy="14.6" r="1.3" />
            <circle className="rk-lamp" fill="#fff" cx="17.4" cy="14.6" r="1.3" />
          </g>
        </>
      ) : (
        <path className="rk-cross" {...line} strokeWidth={2.6} d="M7 7l10 10M17 7 7 17" />
      )}
    </svg>
  );
}
