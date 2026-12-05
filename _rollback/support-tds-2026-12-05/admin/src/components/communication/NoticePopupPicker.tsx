import { Modal } from "../Feedback";
import { NoticePopupCard, POPUP_STYLES } from "./NoticePopupCard";
import "../../styles/noticeDesigns.css";

/** A small phone showing one popup style with the notice being written. */
export function PopupPhone({ style, title, message, image, brand = "NESAM CABS" }: { style: string; title: string; message: string; image?: string; brand?: string }) {
  return (
    <span className="nd-phone" aria-hidden="true">
      <span className="nd-phone__screen">
        <NoticePopupCard preview style={style} brand={brand} title={title || "Notification title"} message={message || "Your message appears here."} image={image} />
      </span>
    </span>
  );
}

export default function NoticePopupPicker({ title, message, image, selected, onPick, onClose }: { title: string; message: string; image?: string; selected: string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Modal title="Choose a popup style" onClose={onClose} size="xl">
      <div className="nd-phones">
        {POPUP_STYLES.map(([id, name], i) => (
          <button key={id} type="button" className="nd-card" aria-pressed={selected === id} onClick={() => onPick(id)}>
            <PopupPhone style={id} title={title} message={message} image={image} />
            <span><b>{i + 1}</b>{name}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
