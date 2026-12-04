import type { NotificationCategory } from '@core/types/notifications';

/** Two-tone notification icons: a taxi-yellow shape (class "y") behind a line in the text colour. */
const ART: Record<NotificationCategory, string> = {
  trips: '<rect class="y" x="6.5" y="6" width="11" height="5" rx="1.5"/><path d="M4 16.5v-4L6.2 6.8A2 2 0 0 1 8 5.5h8a2 2 0 0 1 1.8 1.3L20 12.5v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1ZM4 12h16M6.5 17.5V19M17.5 17.5V19M7.5 14.7h.01M16.5 14.7h.01"/>',
  approvals: '<path class="y" d="M12 3.5 5 6.2v5.3c0 4.3 3 7.6 7 9z"/><path d="M12 3 5 5.8v5.7c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V5.8zM8.8 11.8l2.3 2.3 4.3-4.5"/>',
  bookings: '<path class="y" d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4z"/><rect x="4" y="5" width="16" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M4 10h16M9 15.2l2 2 4-4"/>',
  payments: '<rect class="y" x="13.5" y="10.5" width="7" height="5.5" rx="1.5"/><path d="M17 7V5.5a1.5 1.5 0 0 0-1.9-1.45L5.2 6.7"/><rect x="3.5" y="6.8" width="17" height="13" rx="3"/><path d="M16.5 13.3h.01"/>',
  penalties: '<path class="y" d="M12 4.5 20.5 19h-17z"/><path d="M10.3 4.2a2 2 0 0 1 3.4 0l7.6 13a2 2 0 0 1-1.7 3H4.4a2 2 0 0 1-1.7-3zM12 9.5V14M12 17h.01"/>',
  general: '<path class="y" d="M7 10a5 5 0 0 1 10 0c0 4 1.5 5.5 1.5 5.5h-13S7 14 7 10z"/><path d="M6 10a6 6 0 0 1 12 0c0 4.5 2 6.5 2 6.5H4S6 14.5 6 10zM10 19.5a2.2 2.2 0 0 0 4 0"/>',
};

export function NotificationIcon({ category }: { category: NotificationCategory }) {
  return (
    <svg
      className="nc-art"
      viewBox="0 0 24 24"
      width="25"
      height="25"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ART[category] ?? ART.general }}
    />
  );
}
