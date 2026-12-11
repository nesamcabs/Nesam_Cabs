// What one row of the Notifications list says. Document-expiry and automatic penalty notices arrive from the server as
// long sentences that repeat their own title (functions/src/jobs.ts, bookingLifecycle.ts); here they become a few facts
// that fit one line. Anything that does not match exactly is shown as sent (the row can be opened out to read all of it).

export interface NoticeRow {
  title: string;
  detail: string;
  /** Shown on the right of the second line; empty when the notice carries no single amount. */
  amount: string;
  /** True when the detail leaves out part of what was sent. */
  shortened: boolean;
}

// "TN19BA4793 · permit expires on 04 Dec 2026. Upload …" for a vehicle, "Kumar driving licence expires on …" for a driver.
const EXPIRY = /^(.+?) (expires|expired) on (\d{1,2} [A-Za-z]{3,5} \d{4})\. Upload the renewal to keep taking duties\.$/;
const PENALTY_TITLE = /^Penalty of (₹[\d,]+(?:\.\d+)?) applied$/;
const PENALTY = /^(.+)\. You can read and dispute it on Penalties\.$/;

export function noticeRow(n: { title: string; message: string }): NoticeRow {
  const expiry = EXPIRY.exec(n.message);
  if (expiry) {
    const [, head = '', verb, date] = expiry;
    // A vehicle is named by its number; the driver's own document needs no name.
    const vehicle = head.includes(' · ') ? head.slice(0, head.indexOf(' · ')) : '';
    const when = `${verb === 'expired' ? 'expired' : 'till'} ${date}`;
    return { title: n.title, detail: vehicle ? `${vehicle} · ${when}` : when.charAt(0).toUpperCase() + when.slice(1), amount: '', shortened: true };
  }

  const amount = PENALTY_TITLE.exec(n.title);
  const penalty = PENALTY.exec(n.message);
  if (amount && penalty) return { title: 'Penalty applied', detail: penalty[1]!, amount: amount[1]!, shortened: true };

  return { title: n.title, detail: n.message, amount: '', shortened: false };
}
