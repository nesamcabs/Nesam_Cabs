// What the office sees for the three kinds of partner. The saved keys ("Vendors", "Vendor Drivers", "Driver Partners") stay as
// they are — staff access, message groups and the server all use them — and only the words on screen change.
const LABELS: Record<string, string> = {
  Vendors: "Nesam Partners",
  "Vendor Drivers": "Fleet Drivers",
  "Driver Partners": "Nesam Drivers",
};

/** The on-screen name for a saved partner key; any other word comes back unchanged. */
export const partnerLabel = (key: string): string => LABELS[key] ?? key;
