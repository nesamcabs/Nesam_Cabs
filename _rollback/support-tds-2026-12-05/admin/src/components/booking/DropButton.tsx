import { Icon } from "../ui";
import "../../styles/autoPublish.css";

/** The arrow that opens and closes a setting's details, the same one Auto Publish uses. */
export default function DropButton({ open, onToggle, name }: { open: boolean; onToggle: () => void; name: string }) {
  return (
    <button type="button" className="ap-drop" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${name} details`} onClick={onToggle}>
      <Icon name="chevron-down" size={18} />
    </button>
  );
}
