import './noticePopup.css';

/** The 10 screen-popup styles the office can choose for a notification. Same file in the admin and the three websites. */
export const POPUP_STYLES = [
  ['centre', 'Centre card'], ['sheet', 'Bottom sheet'], ['top', 'Top banner'], ['full', 'Full screen'], ['corner', 'Corner card'],
  ['ticket', 'Ticket'], ['poster', 'Poster'], ['ribbon', 'Red ribbon'], ['bubble', 'Chat bubble'], ['badge', 'Bell badge'],
] as const;
export type PopupStyle = (typeof POPUP_STYLES)[number][0];
export const popupStyleOf = (v?: string): PopupStyle => (POPUP_STYLES.some(([id]) => id === v) ? (v as PopupStyle) : 'centre');

export function NoticePopupCard({ style, brand, title, message, image, ok = 'OK', preview, onClose }: {
  style?: string; brand: string; title: string; message: string; image?: string; ok?: string; preview?: boolean; onClose?: () => void;
}) {
  const kind = popupStyleOf(style);
  return (
    <div className={`nsp nsp--${kind}${preview ? ' nsp--preview' : ''}`}>
      <div className="nsp__card" role={preview ? undefined : 'dialog'} aria-modal={preview ? undefined : true} aria-label={preview ? undefined : title}>
        {kind === 'badge' && <span className="nsp__badge" aria-hidden="true">🔔</span>}
        <div className="nsp__head">{brand}</div>
        <button type="button" className="nsp__x" aria-label="Close" tabIndex={preview ? -1 : 0} onClick={onClose}>×</button>
        {image ? <img className="nsp__pic" src={image} alt="" /> : null}
        <div className="nsp__text">
          <strong>{title}</strong>
          <p>{message}</p>
        </div>
        <button type="button" className="nsp__ok" tabIndex={preview ? -1 : 0} onClick={onClose}>{ok}</button>
      </div>
    </div>
  );
}
