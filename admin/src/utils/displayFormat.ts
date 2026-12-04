// How names, words and money are SHOWN on the admin screens. Display only: never use these on a value that is saved,
// sent to the server, searched, sorted, matched or exported. (To save a partner's name use domain/names formatName.)
// The type sizes and weights that go with them are in styles/typography.css.

/** Things that are typed exactly as they are: addresses, links, handles, codes and anything with a digit in it. */
const AS_IS = /[@\d_]|:\/\/|^www\.|\.(com|in|org|net|co)\b/i;

/**
 * A person, company or place name for the screen: a word typed all in small letters gets a capital
 * ("suresh" → "Suresh", "nesam travels" → "Nesam Travels", "k.r. kumar" → "K.R. Kumar").
 * A word with any capital in it is left as typed ("KPN", "McDonald", "SRS TRAVELS", "iCRM"), so initials,
 * registered names and brand spellings survive. Tamil text has no capitals and is untouched.
 */
export function displayName(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\S+/g, (word) => {
    if (AS_IS.test(word) || /\p{Lu}/u.test(word)) return word;
    // The first letter of the word, and of each part after . - ( / so "k.r." and "mary-jane" read properly.
    return word.replace(/(^|[.\-(/])(\p{Ll})/gu, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
  });
}

/**
 * The start of a status, method or description for the screen: only the first letter changes
 * ("cash" → "Cash", "reached pickup 25 minutes late" → "Reached pickup 25 minutes late", "upi" → "UPI").
 * Left alone when the first word is an address, ID or code, or already has a capital ("iCRM", "eKYC").
 */
export function displayLabel(value: string | null | undefined): string {
  if (!value) return "";
  const text = /^[a-z]+(_[a-z]+)+$/.test(value) ? value.replace(/_/g, " ") : value;
  if (text.toLowerCase() === "upi") return "UPI";
  const first = text.trimStart().split(/\s/, 1)[0] ?? "";
  if (AS_IS.test(first) || /\p{Lu}/u.test(first)) return text;
  return text.replace(/^(\s*)(\p{Ll})/u, (_m, space: string, ch: string) => space + ch.toUpperCase());
}

/** A desk row with its driver and partner names cased, for building "who has the duty" lines that are only shown. */
export function namesShown<T extends { b: { assignedDriverName?: string; assignedVendorName?: string; driver?: string } }>(row: T): T {
  const { b } = row;
  return { ...row, b: { ...b, assignedDriverName: displayName(b.assignedDriverName), assignedVendorName: displayName(b.assignedVendorName), driver: displayName(b.driver) } };
}

/** A recorded amount: Indian grouping and two decimals ("₹1,23,456.00"). A missing amount shows a dash. */
export function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const v = Math.round(value * 100) / 100;
  return `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
