// How a customer's number and email look until somebody presses View. The same shapes as the server's.

/** "+91 98765 •••••". A value that is already masked is returned as it is. */
export function maskMobile(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.includes("•")) return s;
  const d = s.replace(/\D/g, "");
  return d.length >= 10 ? `+91 ${d.slice(-10, -5)} •••••` : "•••••";
}

/** "ne•••••@gmail.com". */
export function maskEmail(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s === "N/A") return "";
  if (s.includes("•")) return s;
  const at = s.lastIndexOf("@");
  return at < 1 ? "•••••" : `${s.slice(0, at > 2 ? 2 : 1)}•••••${s.slice(at)}`;
}
