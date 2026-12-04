import { useState } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import InfoTip from "../ui/InfoTip";
import { Switch } from "./ruleControls";
import { AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "../../domain/publishing";
import "../../styles/autoPublish.css";

const ICONS: Record<AutoPublishTripType, IconName> = { local: "map-pin", rental: "clock", one_way: "arrow-right", round_trip: "arrow-left-right", multicity: "route", airport: "plane" };

/**
 * Auto Approve New Bookings: one line with the main switch, then a drop-down box with every service side by side, each on
 * or off. `skipped` holds the services left to the office, so a service nobody has touched is on.
 */
export default function AutoApprovePanel({ enabled, skipped, onEnabled, onSkipped, disabled }: {
  enabled: boolean; skipped: AutoPublishTripType[]; onEnabled: (on: boolean) => void; onSkipped: (types: AutoPublishTripType[]) => void; disabled?: boolean;
}) {
  // The services are a drop-down, as in Auto Publish: closed until asked for.
  const [open, setOpen] = useState(false);
  const flip = (type: AutoPublishTripType, on: boolean) => onSkipped(AUTO_PUBLISH_TRIP_TYPES.filter((t) => (t === type ? !on : skipped.includes(t))));

  return (
    <div className="ap" aria-label="Auto Approve settings">
      <div className="ap-bar">
        <span className="ap-bar__ico" aria-hidden="true"><Icon name="badge-check" size={17} /></span>
        <span className="ap-bar__title">Auto Approve new bookings</span>
        <InfoTip title="Auto Approve new bookings" what="Approve new bookings without manual review."
          how={enabled ? "Only the services switched on are approved automatically. The office approves the rest." : undefined}
          affects={enabled ? "New bookings with a verified fare move to To Publish automatically." : undefined} />
        {!enabled && <span className="ap-bar__off">The office team approves each new booking.</span>}
        <span className="ap-bar__switch"><Switch label="Auto Approve new bookings" checked={enabled} disabled={disabled} onChange={(on) => { setOpen(on); onEnabled(on); }} /></span>
        {enabled && (
          <button type="button" className="ap-drop" aria-expanded={open} aria-label={open ? "Hide services" : "Show services"} onClick={() => setOpen(!open)}>
            <Icon name="chevron-down" size={18} />
          </button>
        )}
      </div>

      {enabled && open && (
        <div className="aa-box">
          <ul className="aa-strip">
            {AUTO_PUBLISH_TRIP_TYPES.map((type) => {
              const on = !skipped.includes(type);
              const name = AUTO_PUBLISH_TRIP_LABEL[type];
              return (
                <li key={type} className={`aa-cell ${on ? "is-on" : ""}`}>
                  <span className="aa-cell__ico" aria-hidden="true"><Icon name={ICONS[type]} size={18} /></span>
                  <span className="aa-cell__name">{name}</span>
                  <Switch label={`Auto Approve · ${name}`} checked={on} disabled={disabled} onChange={(v) => flip(type, v)} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
