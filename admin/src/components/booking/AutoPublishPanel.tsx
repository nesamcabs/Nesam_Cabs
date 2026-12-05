import { useState } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import InfoTip from "../ui/InfoTip";
import { Switch } from "./ruleControls";
import {
  AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, MODE_LABEL, RECIPIENTS,
  autoPublishRuleOf, biddingTermsText, recipientsOf, sendToHelp, toggleRecipient,
  type AutoPublishRule, type AutoPublishTripType, type AutoServiceRule, type PostingModeKey,
} from "../../domain/publishing";
import "../../styles/autoPublish.css";

/**
 * Auto Publish: one line with the main switch and the two pages (Fixed payout and Bidding), then one table with a row per
 * trip type and a column per recipient. A trip type is on in only one page (a booking is published one way), so switching
 * it on in one page switches it off in the other.
 */
const PAGES: { mode: PostingModeKey; icon: IconName }[] = [{ mode: "fixed", icon: "indian-rupee" }, { mode: "bid", icon: "badge-indian-rupee" }];

const TYPE_INFO: Record<AutoPublishTripType, { icon: IconName; what: string }> = {
  local: { icon: "map-pin", what: "Local Pickup & Drop inside a city. An immediate ride never goes to Nesam partners." },
  rental: { icon: "clock", what: "Hourly rental packages. An immediate rental never goes to Nesam partners." },
  one_way: { icon: "arrow-right", what: "Outstation one way drops." },
  round_trip: { icon: "arrow-left-right", what: "Outstation round trips." },
  multicity: { icon: "route", what: "Outstation tours through several cities." },
  airport: { icon: "plane", what: "Airport pickups and drops." },
};

const FIXED_TERMS = "The booking’s saved payout and standard duty terms apply: driver bata is included; toll, parking, state tax and night allowance are paid at actuals; receipts are required.";
const SAVED_NOTE = "Applies only to bookings approved after you save. Bookings already in To Publish remain with the office team. A booking without a payout or valid bidding setup stays in To Publish, with the reason shown.";

export default function AutoPublishPanel({ rule, onChange, disabled, terms, bidStartBelow }: {
  rule: AutoPublishRule; onChange: (r: AutoPublishRule) => void; disabled?: boolean; terms: Record<string, number>; bidStartBelow: number;
}) {
  const [page, setPage] = useState<PostingModeKey>(() => (AUTO_PUBLISH_TRIP_TYPES.some((t) => rule.services[t].enabled && rule.services[t].mode === "fixed") || !AUTO_PUBLISH_TRIP_TYPES.some((t) => rule.services[t].enabled) ? "fixed" : "bid"));
  // The table is a drop-down: closed until it is asked for.
  const [open, setOpen] = useState(false);
  const shown = rule.enabled && open;
  const count = (mode: PostingModeKey) => AUTO_PUBLISH_TRIP_TYPES.filter((t) => rule.services[t].enabled && rule.services[t].mode === mode).length;
  // The older single fields are worked out again from the switches every time.
  const change = (type: AutoPublishTripType, next: AutoServiceRule) => onChange(autoPublishRuleOf({ ...rule, services: { ...rule.services, [type]: next } }));
  const flip = (type: AutoPublishTripType, on: boolean) => {
    const now = rule.services[type];
    if (!on) return change(type, { ...now, enabled: false });
    return change(type, { enabled: true, mode: page, audience: now.audience, driverGroup: now.driverGroup });
  };

  return (
    <div className="ap" aria-label="Auto Publish settings">
      <div className="ap-bar">
        <span className="ap-bar__ico" aria-hidden="true"><Icon name="send" size={17} /></span>
        <span className="ap-bar__title">Auto Publish</span>
        <InfoTip title="Auto Publish" what="Send approved bookings to partners without manual publishing."
          how={rule.enabled ? "Switch on the trip types that publish this way. Each type is on in one page only." : undefined}
          affects={rule.enabled ? (page === "fixed" ? FIXED_TERMS : biddingTermsText(terms, bidStartBelow)) : undefined} caution={rule.enabled ? SAVED_NOTE : undefined} />
        {rule.enabled ? (
          <div className="ap-tabs" role="tablist" aria-label="Publishing method">
            {PAGES.map(({ mode, icon }) => (
              <button key={mode} type="button" role="tab" aria-selected={page === mode} className={`ap-tab ${page === mode ? "is-on" : ""}`} onClick={() => { setPage(mode); setOpen(true); }}>
                <Icon name={icon} size={15} />
                <span>{MODE_LABEL[mode]}</span>
                <span className="ap-tab__count">{count(mode)}</span>
              </button>
            ))}
          </div>
        ) : <span className="ap-bar__off">The office team publishes bookings from To Publish.</span>}
        <span className="ap-bar__switch"><Switch label="Auto Publish" checked={rule.enabled} disabled={disabled} onChange={(enabled) => { setOpen(enabled); onChange({ ...rule, enabled }); }} /></span>
        {rule.enabled && (
          <button type="button" className="ap-drop" aria-expanded={open} aria-label={open ? "Hide trip types" : "Show trip types"} onClick={() => setOpen(!open)}>
            <Icon name="chevron-down" size={18} />
          </button>
        )}
      </div>

      {shown && (
        <div className="ap-table">
          <div className="ap-cols ap-head" aria-hidden="true">
            <span className="ap-head__type">Trip type</span>
            <span className="ap-head__group">Send to</span>
            {RECIPIENTS.map(([key, text]) => <span key={key} className="ap-head__to">{text}</span>)}
            <span className="ap-head__status">Status</span>
          </div>
          <ul className="ap-list">
            {AUTO_PUBLISH_TRIP_TYPES.map((type) => {
              const own = rule.services[type];
              const here = own.enabled && own.mode === page;
              const elsewhere = own.enabled && own.mode !== page;
              const name = AUTO_PUBLISH_TRIP_LABEL[type];
              const picked: readonly string[] = here ? recipientsOf(own) : [];
              return (
                <li key={type} className={`ap-cols ap-row ${here ? "is-on" : ""}`}>
                  <div className="ap-row__type">
                    <span className="ap-row__ico" aria-hidden="true"><Icon name={TYPE_INFO[type].icon} size={16} /></span>
                    <span className="ap-row__name">{name}</span>
                    <InfoTip title={name} what={TYPE_INFO[type].what} how={here ? sendToHelp(own) : elsewhere ? `Now published as ${MODE_LABEL[own.mode]}. Switching it on here moves it.` : "Off: the office publishes these from To Publish."}
                      affects={here && page === "fixed" && own.audience !== "vendors" ? "Fixed payout bookings follow Driver priority when it is enabled for the service." : undefined} />
                    {elsewhere && <button type="button" className="ap-row__else" onClick={() => setPage(own.mode)}>On in {MODE_LABEL[own.mode]}</button>}
                  </div>
                  {RECIPIENTS.map(([key, text]) => (
                    <div key={key} className="ap-row__to">
                      {here ? (
                        <button type="button" className="ap-pick" aria-pressed={picked.includes(key)} aria-label={`${name}: ${text}`} disabled={disabled} onClick={() => change(type, toggleRecipient(own, key))}>
                          <span className="ap-pick__box" aria-hidden="true">{picked.includes(key) && <Icon name="check" size={13} strokeWidth={3.5} />}</span>
                          <span className="ap-pick__text">{text}</span>
                        </button>
                      ) : <span className="ap-row__none" aria-hidden="true">—</span>}
                    </div>
                  ))}
                  <div className="ap-row__switch"><Switch label={`${name} · ${MODE_LABEL[page]}`} checked={here} disabled={disabled} onChange={(v) => flip(type, v)} /></div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
