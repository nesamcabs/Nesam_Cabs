import { gstStateGroups } from "../domain/gstStates";

/** The options of a state / union territory dropdown with official GST state codes, the southern ones first. */
export default function GstStateOptions({ suffix }: { suffix?: (code: string) => string }) {
  return <>
    {gstStateGroups().map(([label, states]) => (
      <optgroup key={label} label={label}>
        {states.map(([code, name]) => <option key={code} value={code}>{name} ({code}){suffix?.(code) ?? ""}</option>)}
      </optgroup>
    ))}
  </>;
}
