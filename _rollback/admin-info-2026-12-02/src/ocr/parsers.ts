// Copy of shared/ocr/parsers.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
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

const PLATE_LABEL = /\b(?:(?:regn?|regd|registration|reg)\.?\s*(?:no|number|mark)\.?|vehicle\s*(?:regn?\.?\s*)?(?:no|number)\.?)/i;
const PLATE_IN_TEXT = /\b(?:[A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{0,3}[ -]?\d{1,4}|\d{2}[ -]?BH[ -]?\d{4}[ -]?[A-Z]{1,2})\b/g;

/**
 * In "state, two district digits, series letters, four digits" a letter O or I standing for a digit is a misread: series
 * letters never use O or I. The digits are offered, and the number is then never taken without the person checking it.
 */
const withDigits = (text: string): string => text.replace(/\b([A-Z]{2})([ -]?)([0-9OI]{2})([ -]?)([A-HJ-NP-Z]{1,3})([ -]?)([0-9OI]{4})\b/g,
  (_all, state: string, a: string, district: string, b: string, series: string, c: string, number: string) => {
    const digits = (v: string) => v.replace(/O/g, '0').replace(/I/g, '1');
    return `${state}${a}${digits(district)}${b}${series}${c}${digits(number)}`;
  });

function vehicleNumbers(lines: readonly string[], fix: (text: string) => string = withDigits): string[] {
  return unique(besideLabel(lines, PLATE_LABEL).flatMap((v) => (fix(v.toUpperCase()).match(PLATE_IN_TEXT) ?? []).slice(0, 1))
    .filter(isVehicleNumber).map(normalizeVehicleNumber));
}

/** A full number with a real state code, wherever it is printed. */
const FULL_PLATE = /\b(?:AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TG|TN|TR|TS|UA|UK|UP|WB)[ -]?\d{2}[ -]?[A-Z]{1,3}[ -]?\d{4}\b/g;

function takeVehicleNumber(out: Draft, lines: readonly string[], ctx: ReadContext, anywhere = false): void {
  const labelled = vehicleNumbers(lines);
  // Some registration cards print the number with no label the reader can see. On the vehicle's own certificate such
  // a number is offered, only to be checked. Other papers keep to the label.
  const loose = labelled.length || !anywhere ? [] : unique(lines.flatMap((l) => withDigits(l.toUpperCase()).match(FULL_PLATE) ?? []).map(normalizeVehicleNumber));
  take(out, 'vehicleNumber', labelled.length ? labelled : loose, true);
  if (loose.length === 1) out.fields.vehicleNumber!.confidence = 'check';
  const chosen = out.fields.vehicleNumber;
  // Was this number there exactly as printed, or only after reading a letter as a digit?
  const asRead = [...vehicleNumbers(lines, (t) => t), ...lines.flatMap((l) => l.toUpperCase().match(FULL_PLATE) ?? []).map(normalizeVehicleNumber)];
  if (chosen && !asRead.includes(chosen.value)) {
    chosen.confidence = 'check';
    out.warnings.push({ code: 'look-alike', field: 'vehicleNumber' });
  }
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
// The district digits may have been read as letters ("TNO1"): found all the same, then offered as digits to be checked.
const SARATHI = /\b[A-Z]{2}[ -]?[0-9OIL]{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}\b/g;
/**
 * A licence in the national form is two state letters and thirteen digits. A letter O, I or L among those thirteen is a
 * misread 0 or 1: the digit is offered, and the value is never taken without the person checking it.
 */
const asNationalLicence = (n: string): string => (/^[A-Z]{2}[0-9OIL]{13}$/.test(n) ? n.slice(0, 2) + n.slice(2).replace(/O/g, '0').replace(/[IL]/g, '1') : n);
const CLASSES = ['LMV-NT', 'LMV-TR', 'LMV', 'MCWG', 'MCWOG', 'HGMV', 'HPMV', 'HMV', 'LGV', 'MGV', 'TRANS', '3W-NT', '3W-TR', 'PSVBUS'];

// "Issue Date" is also taken when its first letters were misread or lost ("lssueDate", "sueDate").
const ISSUE_LABEL = /\b(?:date\s*of\s*(?:first\s*)?issue|issue\s*date|[il1|]?s{1,2}ue\s*date|d\.?o\.?i\.?|issued\s*on)\b/i;
const isValidityLine = (l: string): boolean => /valid|expiry/i.test(l) && (!/valid(?:ity)?\s*from/i.test(l) || /till|until|up\s*to/i.test(l));
/** Words that start something else: the dates under "Valid till" end there. */
const OTHER_FIELD = /\b(?:name|s\/o|d\/o|w\/o|s\/d\/w|dob|birth|address|class|cov|blood|signature|holder|dl|licen[cs]e)\b/i;
type Mark = 'transport' | 'non-transport' | null;
/** A validity date, the mark printed with it, and the line it stands on. */
interface Validity { date: string; mark: Mark; row: number }
const markOf = (text: string): Mark =>
  /non[\s-]*transport|(?<![a-z])n\.?t\.?(?![a-z])/i.test(text) ? 'non-transport' : /transport|(?<![a-z])tr?(?![a-z])/i.test(text) ? 'transport' : null;

/**
 * Every date printed as a validity: on the "Valid till" line and stacked under it (a card shows the non-transport date
 * above the transport one). Where "Date of issue" and "Valid till" head two columns of one line, the issue column's date
 * is taken out and returned as the issue date.
 */
function validityDates(lines: readonly string[]): { dates: Validity[]; issue: string[] } {
  const dates: Validity[] = [];
  const issue: string[] = [];
  lines.forEach((line, i) => {
    if (!isValidityLine(line)) return;
    const from = line.search(/valid|expiry/i);
    const shared = line.search(ISSUE_LABEL);
    const issueFirst = shared >= 0 && shared < from;
    const own = datesIn(shared >= 0 ? line : line.slice(from));
    const below: string[] = [];
    for (let j = i + 1; j < lines.length && below.length < 3; j++) {
      const next = lines[j]!;
      if (OTHER_FIELD.test(next) || ISSUE_LABEL.test(next) || isValidityLine(next) || !datesIn(next).length) break;
      below.push(next);
    }
    let waitingForIssue = shared >= 0;
    const takeIssue = (found: string[]) => {
      if (!waitingForIssue || !found.length) return found;
      waitingForIssue = false;
      issue.push(issueFirst ? found[0]! : found[found.length - 1]!);
      return issueFirst ? found.slice(1) : found.slice(0, -1);
    };
    const headMark = markOf(line.slice(from));
    for (const date of takeIssue(own)) dates.push({ date, mark: headMark, row: i });
    // "Validity(NT)  Validity(TR)" heads two columns: the two dates under them take the marks in that order.
    const columns: Mark[] = [...line.matchAll(/\(\s*(nt|tr)\s*\)/gi)].map((m) => (m[1]!.toLowerCase() === 'nt' ? 'non-transport' : 'transport'));
    below.forEach((next, n) => {
      // A mark in the heading speaks for the one line under it; stacked lines carry their own.
      const mark = markOf(next) ?? (below.length === 1 && !own.length ? headMark : null);
      let found = takeIssue(datesIn(next));
      const twoColumns = columns.length === 2 && columns[0] !== columns[1];
      // Three dates under the two validity columns: the first stands under the issue heading, even when that was not read.
      if (twoColumns && found.length === 3) {
        issue.push(found[0]!);
        found = found.slice(1);
      }
      const inColumns = twoColumns && found.length === 2;
      found.forEach((date, c) => dates.push({ date, mark: inColumns ? columns[c]! : mark, row: i + 1 + n }));
    });
  });
  return { dates, issue };
}

/** A name as a card prints it: letters only, each word opening with a capital. Marks read beside "Name" are not ("mel E"). */
const printedAsName = (v: string): boolean => /^[A-Za-z][A-Za-z .]{1,59}$/.test(v) && v.trim().split(/\s+/).every((w) => /^[A-Z]/.test(w));

/** A taxi needs the transport validity. When the dates cannot be told apart, all are offered and none is filled in. */
function takeLicenceValidity(out: Draft, found: readonly Validity[], ctx: ReadContext): void {
  const all = unique(found.map((f) => f.date));
  const marked = (mark: Mark) => unique(found.filter((f) => f.mark === mark).map((f) => f.date));
  const transport = marked('transport');
  const others = all.filter((d) => !marked('non-transport').includes(d));
  if (transport.length) return takeExpiry(out, transport, ctx);
  if (all.length < 2) {
    takeExpiry(out, all, ctx);
    if (out.fields.expiryDate && marked('non-transport').length) {
      out.fields.expiryDate.confidence = 'check';
      out.warnings.push({ code: 'non-transport-only', field: 'expiryDate' });
    }
    return;
  }
  // One date left beside the one marked non-transport is read as the transport date, to be checked.
  if (others.length === 1) {
    takeExpiry(out, others, ctx);
    out.fields.expiryDate!.confidence = 'check';
    return;
  }
  // The national smart card stacks two dates, transport below. With both marks unreadable the lower one is offered,
  // only when it is also the earlier one, never as a value to take unchecked, and the other date is shown with it.
  const [upper, lower] = [found[0], found[found.length - 1]];
  if (all.length === 2 && upper && lower && !found.some((f) => f.mark) && lower.row > upper.row && lower.date === all[1] && lower.date < upper.date) {
    takeExpiry(out, [lower.date], ctx);
    out.fields.expiryDate!.confidence = 'check';
    out.warnings.push({ code: 'transport-date-assumed', field: 'expiryDate', choices: all });
    return;
  }
  takeExpiry(out, all, ctx);
}

/** "Son / Daughter / Wife of", also when the reader broke the first word. */
const RELATION_LINE = /(?:\b(?:son|daughter|wife)|s\s*\/\s*d\s*\/\s*w|[\/|]\s*wife)\s*of\b|\bs\s*\/\s*[od]\b/i;
/** Words printed on the card that are never a holder's name. */
const CARD_WORDS = /\b(?:UNION|INDIA|INDIAN|DRIVING|LICEN[CS]E|GOVERNMENT|STATE|TAMIL|NADU|DATE|ISSUE|VALID|TILL|BIRTH|BLOOD|GROUP|NAME|ADDRESS|TRANSPORT|SIGNATURE|HOLDER)\b/;

/**
 * The holder's name on a card whose "Name" label was not read: the capital words that open a line just above the
 * relation line. The parent's name stands after that line and is never looked at.
 */
function nameAboveRelation(lines: readonly string[]): string {
  const at = lines.findIndex((l) => RELATION_LINE.test(l));
  for (let i = at - 1; at > 0 && i >= Math.max(0, at - 3); i--) {
    const words = lines[i]!.split(' ');
    const stop = words.findIndex((w) => !/^[A-Z][A-Z.]*$/.test(w));
    const name = stop < 0 ? words : words.slice(0, stop);
    // Before stray marks, one capital after the name is kept as its initial (the whole name is offered only to be checked).
    // More than one, or an "I" (what a vertical line is read as), is taken to be marks too.
    const letters = (w: string | undefined) => (w ?? '').replace(/\./g, '');
    if (stop >= 0) while (name.length > 1 && letters(name[name.length - 1]).length < 2 && (letters(name[name.length - 1]) === 'I' || letters(name[name.length - 2]).length < 2)) name.pop();
    const text = name.join(' ');
    if (/[A-Z]{3}/.test(text) && text.length <= 60 && !CARD_WORDS.test(text) && !/\d/.test(lines[i]!)) return text;
  }
  return '';
}

function parseLicence(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  const labelled = besideLabel(lines, LICENCE_LABEL).map((v) => (v.toUpperCase().match(/^[A-Z]{2}[A-Z0-9 \-/]{5,24}/)?.[0] ?? '').trim());
  const numbers = (labelled.some(isLicenceNumber) ? labelled : lines.flatMap((l) => l.toUpperCase().match(SARATHI) ?? []))
    .filter(isLicenceNumber).map(normalizeLicenceNumber);
  take(out, 'licenceNumber', numbers.map(asNationalLicence), true);
  const licence = out.fields.licenceNumber;
  if (licence && numbers.some((n) => n !== asNationalLicence(n))) {
    licence.confidence = 'check';
    out.warnings.push({ code: 'look-alike', field: 'licenceNumber' });
  }

  // Only the holder's own name: lines naming a parent or spouse are skipped.
  const RELATION = /\b(?:s\/o|d\/o|w\/o|s\/d\/w|son|daughter|wife|father|husband|mother)\b/i;
  take(out, 'name', besideLabel(lines, /^name\b/i, RELATION).filter(printedAsName).map((v) => v.replace(/\s+/g, ' ').trim()));
  if (!out.fields.name && !out.warnings.some((w) => w.field === 'name')) {
    const above = nameAboveRelation(lines);
    if (above) {
      out.fields.name = { value: above, confidence: 'check' };
      out.warnings.push({ code: 'name-by-position', field: 'name' });
    }
  }

  const validity = validityDates(lines);
  take(out, 'issueDate', validity.issue.length ? validity.issue : datesBeside(lines, ISSUE_LABEL));
  // Nothing on or before the day the licence was issued is its validity.
  const issued = out.fields.issueDate?.value;
  const later = validity.dates.filter((d) => !issued || d.date > issued);
  if (validity.dates.length && !later.length) {
    delete out.fields.issueDate;
    out.warnings.push({ code: 'dates-disagree' });
  } else takeLicenceValidity(out, later, ctx);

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

/** Petrol and CNG named together, also with the stroke between them misread or lost. Such a vehicle is a CNG vehicle. */
const PETROL_AND_CNG = /\bPETROL\s*(?:\([^)]{0,6}\)\s*)?(?:[\/\\|&+,-]|[Il1](?=CNG))?\s*CNG\b|\bCNG\s*[\/\\|&+,-]\s*PETROL\b/i;
/** A fuel printed alone on its line, for a card whose "Fuel" label was not read. */
const FUEL_ALONE = /^(?:petrol|diesel|cng|electric)$/i;

function takeFuel(out: Draft, lines: readonly string[]): void {
  const labelled = unique(besideLabel(lines, /\bfuel(?:\s*(?:type|used))?\b/i).flatMap(fuelOf));
  let fuels = labelled.length ? labelled : unique(lines.filter((l) => FUEL_ALONE.test(l)).flatMap(fuelOf));
  // "PETROL/CNG" is how a CNG vehicle is registered. The words say so wherever they are read, label or no label.
  if (lines.some((l) => PETROL_AND_CNG.test(l)) || (fuels.includes('CNG') && fuels.every((f) => f === 'CNG' || f === 'Petrol'))) fuels = ['CNG'];
  if (fuels.length === 1) out.fields.fuelType = { value: fuels[0]!, confidence: 'good' };
  else if (fuels.length > 1) out.warnings.push({ code: 'two-fuels', field: 'fuelType', choices: fuels });
}

/**
 * The year the vehicle was registered, which the front of a smart card carries (the year it was made is on the back):
 * the date beside "Date of Regn.", or on a front side the date printed on the line of the registration number.
 */
function takeRegistrationYear(out: Draft, lines: readonly string[], ctx: ReadContext): void {
  const labelled = datesBeside(lines, /\b(?:date\s*of\s*(?:regn|registration)\.?|(?:regn|registration)\.?\s*date)/i);
  const front = lines.some((l) => /chassis/i.test(l));
  const onPlateLine = !front ? [] : lines.filter((l) => (withDigits(l.toUpperCase()).match(FULL_PLATE) ?? []).length).flatMap((l) => datesIn(l).slice(0, 1));
  const years = unique((labelled.length ? labelled : onPlateLine).filter((d) => d <= ctx.today).map((d) => d.slice(0, 4)));
  if (years.length === 1) out.fields.regYear = { value: years[0]!, confidence: 'good' };
}

/** A maker or model name. A bracket, bar or other stray mark means the line was misread: the value is left to the person. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9 .,&()+'/-]{0,59}$/;
/** The registration number's label, which a two-column card can leave in front of the name beside it. */
const NUMBER_LABEL = /^(?:regn?\.?|registration)\s*(?:no\b\.?|number\b)\s*[:-]?\s*/i;
const names = (values: string[]): string[] => values.map((v) => v.replace(NUMBER_LABEL, ''));

function parseRc(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx, true);
  take(out, 'make', names(besideLabel(lines, /\b(?:maker(?:'?s)?\s*(?:name)?|make|manufacturer(?:'?s)?\s*name)\b/i, /class|date|month|year/i)).filter((v) => /[A-Za-z]{2}/.test(v) && PLAIN_NAME.test(v)));
  take(out, 'model', names(besideLabel(lines, /\b(?:model(?:\s*name)?|maker'?s?\s*classification)\b/i, /year|month/i)).filter((v) => /[A-Za-z0-9]{2}/.test(v) && PLAIN_NAME.test(v) && v.split('(').length === v.split(')').length));
  takeFuel(out, lines);
  takeRegistrationYear(out, lines, ctx);
  take(out, 'colour', besideLabel(lines, /\bcolou?r\b/i).filter((v) => /^[A-Za-z][A-Za-z .&/-]{2,29}$/.test(v) && !/\b(?:fuel|body|type|class|seat|capacity|maker|model|wheel|norms)\b/i.test(v)));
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

/** The end of every "From <date> To <date>" on the lines `wanted` picks, on one line or over the next one. */
function periodEnds(lines: readonly string[], wanted: (line: string, index: number) => boolean): string[] {
  const ends: string[] = [];
  lines.forEach((line, i) => {
    if (!wanted(line, i)) return;
    // "From <date> To <date>", on one line or over the next one: the end is what follows "To".
    const joined = `${line} ${lines[i + 1] ?? ''}`;
    const period = /from\b(.*?)\bto\b(.*)/i;
    const own = period.exec(line);
    // The end date may have fallen to the next line ("From <date> To" / "Midnight Of <date>").
    const m = own && datesIn(own[2]!).length ? own : period.exec(/from/i.test(line) ? joined : '');
    if (!m) return;
    const start = datesIn(m[1]!)[0];
    const end = datesIn(m[2]!)[0];
    if (start && end && end > start) ends.push(end);
  });
  return ends;
}

function parseInsurance(lines: readonly string[], ctx: ReadContext): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx);
  const ends = periodEnds(lines, (line) => /period|from|policy|cover|insurance|valid|expiry/i.test(line));
  takeExpiry(out, ends.length ? ends : datesBeside(lines, /\b(?:policy\s*(?:expiry|end)\s*date|date\s*of\s*expiry|expiry\s*date|valid\s*(?:up\s*to|upto|till|until))\b/i, /puc|pollution|licen/i), ctx);
  return out;
}

function parseCertificate(lines: readonly string[], ctx: ReadContext, label: RegExp, skip?: RegExp): Draft {
  const out: Draft = { fields: {}, warnings: [] };
  takeVehicleNumber(out, lines, ctx);
  const beside = datesBeside(lines, label, skip);
  // A validity printed as a period ("Validity: From <date> To <date>") ends on the "To" date. The word naming it may
  // stand on the line above. A period that belongs to another paper is left out.
  const other = /insurance|tax|pollution|puc|licen|policy/i;
  const named = (line: string, i: number) => !other.test(line) && !other.test(lines[i - 1] ?? '') && /valid/i.test(`${lines[i - 1] ?? ''} ${line}`);
  takeExpiry(out, beside.length ? beside : periodEnds(lines, named), ctx);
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
