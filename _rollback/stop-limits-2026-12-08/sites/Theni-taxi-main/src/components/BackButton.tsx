import { useNavigate, useLocation } from 'react-router-dom';

/** One back button for every inner page: a small pill with a champagne arrow disc.
 *  Goes to the previous page; when the page was opened directly, goes Home. */
export function BackButton({ onDark = false, label = 'Back' }: { onDark?: boolean; label?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const go = () => (location.key !== 'default' ? navigate(-1) : navigate('/'));
  return (
    <button type="button" className={`back-pill${onDark ? ' back-pill--dark' : ''}`} onClick={go} aria-label="Go back">
      <span className="back-pill__disc" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
      </span>
      <span className="back-pill__text">{label}</span>
    </button>
  );
}
