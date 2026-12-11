// GST on toll and parking receipts as the booking's own GST rule said; identical to functions/src/domain/passThrough.ts.
export interface PassThrough { added: number; taxable: number; gst: number; untaxed: number }

const PARKING = /park|entry|airport/i;
type Doc = Record<string, any>;

function inclusiveNet(paise: number, rate: number): number {
  let net = Math.round(paise / (1 + rate));
  const gross = (n: number) => n + Math.round(n * rate);
  while (gross(net) < paise) net++;
  while (net > 0 && gross(net) > paise) net--;
  return net;
}

export function passThroughTax(b: Doc): PassThrough {
  const money = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0);
  const total = money(b.tollCharges);
  const g = (b.fareBreakdown as Doc | undefined)?.gstDetails as { rate?: number; split?: string; tollTax?: string; parkingTax?: string } | undefined;
  const receipts = Array.isArray(b.tolls) ? b.tolls as { name?: string; amount?: number }[] : [];
  const parking = Math.min(total, receipts.filter((r) => PARKING.test(r.name ?? "")).reduce((sum, r) => sum + money(r.amount), 0));
  const intra = !!g?.split?.startsWith("CGST");
  let added = 0, taxable = 0, gst = 0, untaxed = 0;
  for (const [amount, treatment] of [[total - parking, g?.tollTax], [parking, g?.parkingTax]] as const) {
    if (!amount) continue;
    const bp = Math.round((typeof g?.rate === "number" ? g.rate : 0) * 10000);
    if (treatment === "taxable_added") {
      const tax = intra ? 2 * Math.floor((amount * bp + 10000) / 20000) : Math.floor((amount * bp + 5000) / 10000);
      taxable += amount; gst += tax; added += tax;
    } else if (treatment === "taxable_included") {
      let net = inclusiveNet(amount, bp / 10000);
      if (intra && (amount - net) % 2) net += 1;
      taxable += net; gst += amount - net;
    } else untaxed += amount;
  }
  return { added: added / 100, taxable: taxable / 100, gst: gst / 100, untaxed: untaxed / 100 };
}
