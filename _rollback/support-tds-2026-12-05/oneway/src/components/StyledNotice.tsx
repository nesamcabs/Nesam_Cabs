// A screen popup the office chose for a notification. It shows once: for an unread notice of the last 24 hours (also
// when the site is opened later); closing it marks the notification read.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { markNotificationRead } from '@core/services/partnerNotifications';
import { useInbox } from '@/state/Inbox';
import { translate } from '@/i18n';
import { NoticePopupCard } from './NoticePopupCard';

const FOR_MS = 24 * 60 * 60 * 1000;

export function StyledNotice() {
  const { notifications } = useInbox();
  const [closed, setClosed] = useState<string[]>([]);
  const n = notifications.find((x) => x.popupStyle && !x.popupOff && !x.read && !closed.includes(x.id) && Date.now() - x.createdAtMs < FOR_MS);
  if (!n) return null;
  const close = () => {
    setClosed((c) => [...c, n.id]);
    markNotificationRead(n.id).catch(() => undefined);
  };
  return createPortal(<NoticePopupCard style={n.popupStyle} brand="One Way Car Rentals" title={translate(n.title)} message={translate(n.message)} image={n.imageUrl} ok={translate('OK')} onClose={close} />, document.body);
}
