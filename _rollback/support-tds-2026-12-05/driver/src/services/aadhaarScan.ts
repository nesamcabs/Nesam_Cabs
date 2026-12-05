// Date of birth and address read off an Aadhaar card, to fill the driver's profile. The front carries the date of
// birth, the back the address. The picture is read on the device (web only, see docScan) and the lines are not kept.
// A value that was not read clearly is left out: the driver types it. (The Aadhaar number is read in docScan.)
import { OcrError } from '../ocr';
import { cleanLines, datesBeside } from '../ocr/text';
import { browserRuntime, createWebEngine } from '../ocr/webEngine';
import { uriToBlob } from './storageService';
import type { LocalFile } from './docScan';

export interface AadhaarDetails { dob?: string; address?: string; city?: string; pincode?: string }

const DOB_LABEL = /date\s*of\s*birth|\bD[O0][B8]\b/i;
/** "Address:", or on a card whose label was not read, the "S/O" line the address opens with. */
const ADDRESS_LABEL = /\baddress\b\s*[:;.\-]?/i;
const RELATION = /\b[SDWC]\s?\/\s?O\b/i;
/** Print that stands below an address: nothing from here on belongs to it. */
const AFTER_ADDRESS = /uidai|help@|www\.|\bVID\b|unique\s*identification|\d{4}\s\d{4}\s\d{4}/i;
const PINCODE = /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/;
const MOST_LINES = 9;
const STATES = new Set(['andhrapradesh', 'arunachalpradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat', 'haryana', 'himachalpradesh',
  'jharkhand', 'karnataka', 'kerala', 'madhyapradesh', 'maharashtra', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'odisha', 'punjab',
  'rajasthan', 'sikkim', 'tamilnadu', 'telangana', 'tripura', 'uttarpradesh', 'uttarakhand', 'westbengal', 'delhi', 'puducherry', 'pondicherry',
  'chandigarh', 'ladakh', 'jammuandkashmir', 'jammukashmir', 'andamanandnicobarislands', 'lakshadweep']);
const letters = (v: string) => v.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

/** A driver is an adult: any other date beside the label is a misread. */
function birthDate(lines: readonly string[], today: string): string | undefined {
  const yearsAgo = (n: number) => `${Number(today.slice(0, 4)) - n}${today.slice(4)}`;
  const dates = datesBeside(lines, DOB_LABEL).filter((d) => d <= yearsAgo(18) && d >= yearsAgo(90));
  return dates.length === 1 ? dates[0] : undefined;
}

/** The lines from where the address opens down to its pincode; empty when no pincode closes them. */
function addressBlock(lines: readonly string[], opens: RegExp, keepLabel: boolean): string[] {
  for (let i = 0; i < lines.length; i++) {
    const m = opens.exec(lines[i]!);
    if (!m) continue;
    const block: string[] = [];
    for (let j = i; j < lines.length && j < i + MOST_LINES; j++) {
      const line = j === i ? lines[j]!.slice(keepLabel ? m.index : m.index + m[0].length) : lines[j]!;
      if (AFTER_ADDRESS.test(line)) break;
      block.push(line);
      if (PINCODE.test(line)) return block;
    }
  }
  return [];
}

function addressOf(lines: readonly string[]): Omit<AadhaarDetails, 'dob'> {
  const labelled = addressBlock(lines, ADDRESS_LABEL, false);
  const block = labelled.length ? labelled : addressBlock(lines, RELATION, true);
  if (!block.length) return {};
  const joined = block.join(', ');
  const pin = PINCODE.exec(joined)![0];
  let parts = joined
    .slice(0, joined.indexOf(pin))
    .split(',')
    // Marks the reader picks up around the print, and the dash before the pincode.
    .map((p) => p.replace(/[|_~"“”‘’]/g, '').replace(/\s+/g, ' ').replace(/^[\s:;.\-–]+|[\s:;.\-–]+$/g, ''))
    .filter((p) => /[A-Za-z0-9]/.test(p));
  const stated = parts.some((p) => STATES.has(letters(p)));
  parts = parts.filter((p) => !STATES.has(letters(p)));
  const district = /^(?:dist(?:rict)?|dt)\b\s*[:.\-]?\s*/i;
  const named = parts.find((p) => district.test(p));
  let city = named?.replace(district, '') ?? '';
  parts = parts.filter((p) => p !== named);
  // With no "District" printed, the town is what stands just before the state.
  if (!city && stated && parts.length > 1) city = parts[parts.length - 1]!;
  while (city && parts.length > 1 && letters(parts[parts.length - 1]!) === letters(city)) parts.pop();
  const address = parts.join(', ').slice(0, 300);
  if (!address) return {};
  return { address, ...(city ? { city: city.slice(0, 60) } : {}), pincode: pin.replace(/\s/g, '') };
}

export function parseAadhaarDetails(rawLines: readonly string[], today: string): AadhaarDetails {
  const lines = cleanLines(rawLines);
  const dob = birthDate(lines, today);
  return { ...(dob ? { dob } : {}), ...addressOf(lines) };
}

/** "date of birth, address": what was read, for the line shown to the driver. */
export const namesOf = (found: AadhaarDetails): string =>
  [found.dob ? 'date of birth' : '', found.address ? 'address' : ''].filter(Boolean).join(', ');

export async function readAadhaarDetails(file: LocalFile, today: string): Promise<{ found: AadhaarDetails; problem: string }> {
  try {
    const reader = createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    const blob = await uriToBlob(file.uri);
    const picture = blob.type ? blob : new Blob([blob], { type: file.mimeType });
    // The reader tries the photo other ways until a date of birth or an address comes out.
    const { lines } = await reader.read(picture, { rate: (l) => (namesOf(parseAadhaarDetails(l, today)) ? 1 : 0) });
    const found = parseAadhaarDetails(lines, today);
    return { found, problem: namesOf(found) ? '' : 'Not read. Take the photo again, flat and close without glare, or type it.' };
  } catch (e) {
    return { found: {}, problem: e instanceof OcrError ? e.message : 'The scanner did not run. Type the details instead.' };
  }
}
