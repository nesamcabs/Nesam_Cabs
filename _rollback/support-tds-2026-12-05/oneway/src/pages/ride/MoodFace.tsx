/** Index = stars; 0 is "nothing picked yet". */
const SKIN = ['#ffd35c', '#ff9d8f', '#ffb877', '#ffd35c', '#ffd35c', '#ffc928'];
const MOUTH = ['M42 82H78', 'M40 88Q60 68 80 88', 'M42 85Q60 74 78 85', 'M42 80H78', 'M40 76Q60 92 80 76', 'M36 72Q60 108 84 72Z'];
const EYES = {
  open: 'M43 45v8M77 45v8',
  upset: 'M36 42L50 49M43 52v1M84 42L70 49M77 52v1',
  joy: 'M36 50Q43 39 50 50M70 50Q77 39 84 50',
};

/** The face in the rating popup: it changes with the stars picked. The word under it says the same, so it is decoration. */
export function MoodFace({ stars }: { stars: number }) {
  const eyes = stars === 1 ? EYES.upset : stars === 5 ? EYES.joy : EYES.open;
  return (
    // The key restarts the little bounce each time the rating changes.
    <svg key={stars} className="mood-face" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle cx="60" cy="60" r="54" fill={SKIN[stars] ?? SKIN[0]} stroke="#fff" strokeWidth="5" />
      <g fill="none" stroke="#4a3200" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <path d={eyes} />
        <path d={MOUTH[stars] ?? MOUTH[0]} fill={stars === 5 ? '#fff' : 'none'} />
      </g>
    </svg>
  );
}
