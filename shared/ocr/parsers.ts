// One parser for each document NESAM reads. A value is taken only from beside its label. When two different values
// answer the same label, neither is chosen: both are offered to the person. Nothing is guessed.
import type { DocumentType, FieldKey, ReadContext, ReadResult, Warning } from './types';
import { compact, isLicenceNumber, isVehicleNumber, normalizeLicenceNumber, normalizeVehicleNumber, sameVehicleNumber } from './ids';
import { besideLabel, cleanLines, datesBeside, datesIn, unique } from './text';

type Draft = Pick<ReadResult, 'fields' | 'warnings'>;

/** One candidate fills the field; several are offered as choices; none says the field was not read. */
function take(out: Draft, field: FieldKey, candidates: readonly string[], required = false): void {
  const list = unique(candidates.filter(Boolean));
  if (list.length === 1) out.fields[field] = { value: list[0]!, confidence: 'good' };
  else if (list.length > 1) out.warnings.push({ code: 'several-values', field, choices: list });
  else if (required) out.warnings.push({ code: 'not-read', field });
}

// ── Registration number ────────────────────────────────────────────────────

const PLATE_LABEL = /\b(?:(?:regn?|registration|reg)\.?\s*(?:no|number|mark)\.?|vehicle\s*(?:regn?\.?\s*)?(?:no|number)\.?)/i;
const PLATE_IN_TEXT = /\b(?:[A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{0,3}[ -]?\d{1,4}|\d{2}[ -]?BH[ -]?\d{4}[ -]?[A-Z]{1,2})\b/g;

function vehicleNumbers(lines: readonly string[]): string[] {
  return unique(besideLabel(lines, PLATE_LABEL).flatMap((v) => (v.toUpperCase().match(PLATE_IN_TEXT) ?? []).slice(0, 1))
    .filter(isVehicleNumber).map(normalizeVehicleNumber));
}

function takeVehicleNumber(out: Draft, lines: readonly string[], ctx: ReadContext): void {
  take(out, 'vehicleNumber', vehicleNumbers(lines), true);
  const read = out.fields.vehicleNumber;
  if (read && ctx.expectedVehicleNumber && !sameVehicleNumber(read.value, ctx.expectedVehicleNumber)) {
    read.confidence = 'check';
    out.warnings.push({ code: 'number-differs', field: 'vehicleNumber', choices: [read.value, normalizeVehicleNumber(ctx.expectedVehicleNumber)] });
  }
}

/** The expiry date of a certificate; one that has passed is still shown, with a warning. */
function takeExpiry(out: Draft, candidates: readonly string[], ctx: ReadContext): void {
  take(out, 'expiryDate', candidates, true);
  const e = out.fields.expiryDate;
  if (e && e.value < ctx.today) {
    e.confidence = 'check';
    out.warnings.push({ code: 'expired', field: 'expiryDate' });
  }
}

const VALID_UNTIL = /\b(?:valid(?:ity)?\s*(?:up\s*to|upto|till|until|thru|through|to)|date\s*of\s*expiry|expiry\s*date|expires\s*on)\b/i;

// ── Driving licence ────────────────────────────────────────────────────────

const LICENCE_LABEL = /\b(?:d\.?\s?l\.?\s*(?:no|number)\.?|(?:driving\s*)?licen[cs]e\s*(?:no|number)\.?)/i;
const SARATHI = /\b[A-Z]{2}[ -]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}\b/g;
const CLASSES = ['LMV-NT', 'LMV-TR', 'LMV', 'MCWG', 'MCWOG', 'HGMV', 'HPMV', 'HMV', 'LGV', 'MGV', 'TRANS', '3W-NT', '3W-TR', 'PSVBUS'];

function parseLicence(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  const labelled = besideLabel(lines, LICENCE_LABEL).map((v) => (v.toUpperCase().match(/^[A-Z]{2}[A-Z0-9 \-/]{5,24}/)?.[0] ?? '').trim());
  const numbers = (labelled.some(isLicenceNumber) ? labelled : lines.flatMap((l) => l.toUpperCase().match(SARATHI) ?? []))
    .filter(isLicenceNumber).map(normalizeLicenceNumber);
  take(out, 'licenceNumber', numbers, true);

  // Only the holder's own name: lines naming a parent or spouse are skipped.
  const RELATION = /\b(?:s\/o|d\/o|w\/o|s\/d\/w|son|daughter|wife|father|husband|mother)\b/i;
  take(out, 'name', besideLabel(lines, /^name\b/i, RELATION).filter((v) => /^[A-Za-z][A-Za-z .]{1,59}$/.test(v)).map((v) => v.replace(/\s+/g, ' ').trim()));

  take(out, 'issueDate', datesBeside(lines, /\b(?:date\s*of\s*(?:first\s*)?issue|issue\s*date|d\.?o\.?i\.?|issued\s*on)\b/i));

  const validLines = lines.filter((l) => /valid|expiry/i.test(l) && !/valid(?:ity)?\s*from/i.test(l));
  const transport: string[] = [];
  const nonTransport: string[] = [];
  const unmarked: string[] = [];
  for (const line of validLines) {
    const date = datesIn(line).pop() ?? datesIn(lines[lines.indexOf(line) + 1] ?? '')[0] ?? '';
    if (!date) continue;
    if (/non[\s-]*transport|\(\s*nt\s*\)|\bnt\b/i.test(line)) nonTransport.push(date);
    else if (/transport|\(\s*tr\s*\)|\btr\b/i.test(line)) transport.push(date);
    else unmarked.push(date);
  }
  // A taxi needs the transport validity. A non-transport date alone is offered only to be checked.
  if (transport.length) takeExpiry(out, transport, ctx);
  else if (unmarked.length) takeExpiry(out, unmarked, ctx);
  else {
    takeExpiry(out, nonTransport, ctx);
    if (out.fields.expiryDate) {
      out.fields.expiryDate.confidence = 'check';
      out.warnings.push({ code: 'non-transport-only', field: 'expiryDate' });
    }
  }
  const e = out.fields.expiryDate?.value;
  if (e && out.fields.issueDate && out.fields.issueDate.value >= e) {
    delete out.fields.issueDate;
    delete out.fields.expiryDate;
    out.warnings.push({ code: 'dates-disagree' });
  }

  const classText = besideLabel(lines, /\b(?:class(?:\s*of\s*vehicle)?|c\.?o\.?v\.?|vehicle\s*class)\b/i).join(' ').toUpperCase();
  const found = CLASSES.filter((c) => new RegExp(`(?<![A-Z0-9-])${c}(?![A-Z0-9-])`).test(classText));
  if (found.length) out.fields.licenceClass = { value: found.join(', '), confidence: 'good' };
  return out;
}

// ── Registration certificate ───────────────────────────────────────────────

function fuelOf(text: string): string[] {
  const t = text.toUpperCase();
  return [['Petrol', /PETROL/], ['Diesel', /DIESEL/], ['CNG', /\bCNG\b/], ['Electric', /ELECTRIC|\bEV\b|BATTERY/]]
    .filter(([, re]) => (re as RegExp).test(t)).map(([name]) => name as string);
}

function parseRc(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx);
  take(out, 'make', besideLabel(lines, /\b(?:maker(?:'?s)?\s*(?:name)?|make|manufacturer(?:'?s)?\s*name)\b/i, /class|date|month|year/i).filter((v) => /[A-Za-z]{2}/.test(v)));
  take(out, 'model', besideLabel(lines, /\b(?:model(?:\s*name)?|maker'?s?\s*classification)\b/i, /year|month/i).filter((v) => /[A-Za-z0-9]{2}/.test(v)));
  const fuels = unique(besideLabel(lines, /\bfuel(?:\s*(?:type|used))?\b/i).flatMap(fuelOf));
  // "Petrol / CNG" names two fuels: the person says which one the vehicle runs on.
  if (fuels.length === 1) out.fields.fuelType = { value: fuels[0]!, confidence: 'good' };
  else if (fuels.length > 1) out.warnings.push({ code: 'two-fuels', field: 'fuelType', choices: fuels });
  take(out, 'colour', besideLabel(lines, /\bcolou?r\b/i).filter((v) => /^[A-Za-z][A-Za-z .&/-]{2,29}$/.test(v)));
  take(out, 'year', besideLabel(lines, /\b(?:(?:month\s*(?:&|and|\/)?\s*)?year\s*of\s*(?:mfg|manufacture)|mfg\.?\s*(?:date|year)|manufacturing\s*(?:date|year))\b\.?/i)
    .flatMap((v) => v.match(/(?:19|20)\d{2}/g)?.slice(-1) ?? []));
  take(out, 'seatsAsPrinted', besideLabel(lines, /\bseat(?:ing)?\s*(?:capacity|cap\.?)\b/i).flatMap((v) => v.match(/^\d{1,2}(?!\d)/) ?? []));
  // The number printed may count the driver's seat; the apps ask for passengers only, so it is never filled in silently.
  if (out.fields.seatsAsPrinted) {
    out.fields.seatsAsPrinted.confidence = 'check';
    out.warnings.push({ code: 'seats-may-include-driver', field: 'seatsAsPrinted' });
  }
  const until = datesBeside(lines, /\b(?:regn?\.?|registration)\s*valid(?:ity)?\s*(?:up\s*to|upto|till|until)?\b/i);
  const plain = until.length ? until : datesBeside(lines, VALID_UNTIL, /fitness|insurance|tax|permit|pollution|puc/i);
  if (plain.length) takeExpiry(out, plain, ctx);
  return out;
}

// ── Insurance, fitness, permit, pollution certificate ──────────────────────

function parseInsurance(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx);
  const ends: string[] = [];
  lines.forEach((line, i) => {
    if (!/period|from|policy|cover|insurance|valid|expiry/i.test(line)) return;
    // "From <date> To <date>", on one line or over the next one: the end is what follows "To".
    const joined = `${line} ${lines[i + 1] ?? ''}`;
    const m = /from\b(.*?)\bto\b(.*)/i.exec(/from\b.*\bto\b/i.test(line) ? line : /from/i.test(line) ? joined : '');
    if (!m) return;
    const start = datesIn(m[1]!)[0];
    const end = datesIn(m[2]!)[0];
    if (start && end && end > start) ends.push(end);
  });
  takeExpiry(out, ends.length ? ends : datesBeside(lines, /\b(?:policy\s*(?:expiry|end)\s*date|date\s*of\s*expiry|expiry\s*date|valid\s*(?:up\s*to|upto|till|until))\b/i, /puc|pollution|licen/i), ctx);
  return out;
}

function parseCertificate(lines: readonly string[], ctx: ReadContext, label: RegExp, skip?: RegExp): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx);
  takeExpiry(out, datesBeside(lines, label, skip), ctx);
  return out;
}

const PARSERS: Record<DocumentType, (lines: readonly string[], ctx: ReadContext) => Draft> = {
  licence: parseLicence,
  rc: parseRc,
  insurance: parseInsurance,
  fitness: (l, c) => parseCertificate(l, c, new RegExp(`${VALID_UNTIL.source}|\\bfitness\\s*(?:valid\\s*)?(?:up\\s*to|upto|till)\\b|\\bcertificate\\s*will\\s*expire\\s*on\\b`, 'i'), /insurance|permit|tax|from/i),
  // A permit and its authorisation can carry two dates: both come back as choices.
  permit: (l, c) => parseCertificate(l, c, VALID_UNTIL, /insurance|fitness|tax|pollution|puc|valid\s*from/i),
  puc: (l, c) => parseCertificate(l, c, VALID_UNTIL, /insurance|fitness|permit|tax/i),
};

/** Reads one document's lines into suggestions. Lines with no readable value give an empty result, never an error. */
export function parseDocument(type: DocumentType, rawLines: readonly string[], ctx: ReadContext): ReadResult {
  const lines = cleanLines(rawLines);
  if (!lines.some((l) => compact(l).length >= 4)) return { type, fields: {}, warnings: [{ code: 'not-read' }] };
  return { type, ...PARSERS[type](lines, ctx) };
}
