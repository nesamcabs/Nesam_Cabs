// Fares → GST & tax: the company-wide controls as saved in business_config/gst_controls.
// The server's copy of these rules is functions/src/domain/gstControls.ts.
export interface GstControls {
  commission: { on: boolean; rate: number; sac: string; auto: boolean; since: string };
  eco95: boolean;
  returnLeg: "pickup" | "review";
  reference: string;
}
export const DEFAULT_GST_CONTROLS: GstControls = { commission: { on: false, rate: 0.18, sac: "", auto: true, since: "" }, eco95: false, returnLeg: "pickup", reference: "" };

export function gstControlsOf(data: Record<string, unknown> | undefined): GstControls {
  const c = (data?.commission ?? {}) as Record<string, unknown>;
  return {
    commission: { on: c.on === true, rate: typeof c.rate === "number" ? c.rate : DEFAULT_GST_CONTROLS.commission.rate, sac: typeof c.sac === "string" ? c.sac : "", auto: c.auto !== false, since: typeof c.since === "string" ? c.since : "" },
    eco95: data?.eco95 === true,
    returnLeg: data?.returnLeg === "review" ? "review" : "pickup",
    reference: typeof data?.reference === "string" ? data.reference : "",
  };
}
