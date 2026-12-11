// One spelling for the names on driver, vendor and travels records: "Suresh Kumar", "K.R. Suresh", "KPN Travels".
// Copies: functions/src/domain/names.ts (the server, which has the last word), vendor/src/utils and admin/src/domain. Change all three together.

/** Short words that are not initials, even when typed in capitals. */
const PLAIN = new Set(['MR', 'MRS', 'MS', 'DR', 'JR', 'SR', 'ST', 'CO', 'PVT', 'LTD', 'BY', 'OF', 'AND', 'THE', 'NEW', 'SRI', 'SAI', 'RAM', 'RAJ', 'JAI', 'DEV', 'OM']);

export function formatName(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  const typedSmall = /[a-z]/.test(text);
  return text.replace(/[A-Za-z0-9]+(?:'[A-Za-z]+)*/g, (word) => {
    // Initials typed in capitals stay so: "KPN", "SRS", and "AVM" when the rest of the name is not all capitals.
    const initials = /^[A-Z]{2,4}$/.test(word) && !PLAIN.has(word) && (!/[AEIOUY]/.test(word) || (typedSmall && word.length <= 3));
    return initials ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });
}
