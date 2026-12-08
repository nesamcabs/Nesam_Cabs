import { money } from "../utils/displayFormat";

/** TDS on one payout (Updates → TDS): what was taken off and what is to be transferred. Nothing when none applies. */
export default function TdsLine({ payout }: { payout: { tdsPercent?: number; tdsAmount?: number; payableAmount?: number } }) {
  if (!payout.tdsAmount) return null;
  return (
    <div className="text-[11px] font-semibold text-brand">
      TDS {payout.tdsPercent}% {money(payout.tdsAmount)} · Pay {money(payout.payableAmount ?? 0)}
    </div>
  );
}
