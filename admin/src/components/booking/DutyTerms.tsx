import { useId } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import { DUTY_TERM_CHOICES, DUTY_TERM_ITEMS, dutyTermsSummary, type DutyTermKey } from "../../domain/publishing";
import "../../styles/dutyTerms.css";

type Choice = (typeof DUTY_TERM_CHOICES)[number];

const ITEM_ICON: Record<DutyTermKey, IconName> = {
  driverBata: "user-round", toll: "ticket", parking: "map-pin", stateTax: "landmark", nightAllowance: "clock",
};
/** The colour of each pressed choice. */
const TONE: Record<Choice, "in" | "extra" | "off"> = { Included: "in", "At actuals": "extra", "Not applicable": "off" };

/**
 * "Included / Extra terms" on the Publish duty panel: closed, one line says what the payout covers; open, each charge has
 * its three choices side by side.
 */
export default function DutyTerms({ items, onItems, receiptRequired, onReceiptRequired }: {
  items: Record<DutyTermKey, string>;
  onItems: (items: Record<DutyTermKey, string>) => void;
  receiptRequired: boolean;
  onReceiptRequired: (required: boolean) => void;
}) {
  const id = useId();
  return (
    <details className="dtx">
      <summary>
        <span className="dtx-title">Included / extra terms</span>
        <span className="dtx-sum">{dutyTermsSummary(items, receiptRequired)}</span>
        <Icon name="chevron-down" size={17} className="dtx-chevron" />
      </summary>

      <div className="dtx-body">
        {DUTY_TERM_ITEMS.map(([k, label]) => (
          <div key={k} className="dtx-row">
            <span className="dtx-item"><Icon name={ITEM_ICON[k]} size={15} />{label}</span>
            <div className="dtx-switch" role="radiogroup" aria-label={label}>
              {DUTY_TERM_CHOICES.map((choice) => (
                <label key={choice} data-tone={TONE[choice]}>
                  <input type="radio" className="sr-only" name={`${id}-${k}`} value={choice} checked={items[k] === choice} onChange={() => onItems({ ...items, [k]: choice })} />
                  <span>{choice}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
        <label className="dtx-receipt">
          <span>Receipt required for actual expenses</span>
          <input type="checkbox" role="switch" checked={receiptRequired} onChange={(e) => onReceiptRequired(e.target.checked)} />
        </label>
        <p className="dtx-note"><Icon name="lock" size={12} />Saved with the duty. These rates and terms are frozen when a partner accepts.</p>
      </div>
    </details>
  );
}
