import { SUPPORT } from '@core/config/constants';
import { Icon } from './Icon';

/** Floating direct calling button in the bottom right corner for instant booking and customer support. */
export function FloatingCallButton() {
  return (
    <a
      href={`tel:${SUPPORT.phone}`}
      className="floating-call-btn"
      aria-label={`Direct call One Way Car Rentals support at ${SUPPORT.display}`}
      title={`Call One Way Car Rentals: ${SUPPORT.display}`}
    >
      <span className="floating-call-btn__icon" aria-hidden="true">
        <Icon name="phone" size={18} />
      </span>
      <span className="floating-call-btn__label">
        <span className="floating-call-btn__label-main">Call Us</span>
        <span className="floating-call-btn__label-sub">24/7 Booking</span>
      </span>
    </a>
  );
}

export default FloatingCallButton;

