import { useId } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import { DUTY_TERM_CHOICES, DUTY_TERM_ITEMS, type DutyTermKey } from "../../domain/publishing";
import "../../styles/dutyTerms.css";

type Choice = (typeof DUTY_TERM_CHOICES)[number];

const ITEM_ICON: Record<DutyTermKey, IconName> = {
  driverBata: "user-round", toll: "ticket", parking: "map-pin", stateTax: "landmark", nightAllowance: "clock",
};
/** The colour of each choice, on the tally and on the pressed button. */
const TONE: Record<Choice, "in" | "extra" | "off"> = { Included: "in", "At actuals": "extra", "Not applicable": "off" };
const TALLY: Record<Choice, string> = { Included: "In payout", "At actuals": "Extra at actuals", "Not applicable": "Not applicable" };

/**
 * "Included / Extra terms" on the Publish duty panel, drawn as a duty slip: the tally on top says what the payout covers,
 * and each charge has its three choices side by side.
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
        <span className="dtx-head">
          <span className="dtx-badge"><Icon name="receipt-indian-rupee" size={17} /></span>
          <span className="dtx-title">Included / extra terms</span>
          <Icon name="chevron-down" size={17} className="dtx-chevron" />
        </span>
        <span className="dtx-tally">
          {DUTY_TERM_CHOICES.map((choice) => {
            const names = DUTY_TERM_ITEMS.filter(([k]) => items[k] === choice).map(([, label]) => label);
            if (!names.length) return null;
            return (
              <span key={choice} className="dtx-line" data-tone={TONE[choice]}>
                <b>{TALLY[choice]}</b>
                <span className="dtx-names">{names.map((n) => <i key={n}>{n}</i>)}</span>
              </span>
            );
          })}
          <span className="dtx-line" data-tone={receiptRequired ? "extra" : "off"}>
            <b>Receipt</b>
            <span className="dtx-names"><i>{receiptRequired ? "Required" : "Not required"}</i></span>
          </span>
        </span>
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
