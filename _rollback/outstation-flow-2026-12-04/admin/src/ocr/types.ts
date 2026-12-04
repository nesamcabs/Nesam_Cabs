// Copy of shared/ocr/types.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Shared document reading for every NESAM app. Pure types: no UI, no network, no storage.
// A reader only ever SUGGESTS values. The person checks them, and every approval stays with the NESAM office.

export const DOCUMENT_TYPES = ['licence', 'rc', 'insurance', 'fitness', 'permit', 'puc'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export type FieldKey =
  | 'licenceNumber' | 'name' | 'issueDate' | 'expiryDate' | 'licenceClass'
  | 'vehicleNumber' | 'make' | 'model' | 'fuelType' | 'colour' | 'year' | 'regYear' | 'seatsAsPrinted';

/** `check`: read, but the person must look at it before using it (see the warnings). */
export type Confidence = 'good' | 'check';

export interface Suggestion {
  value: string;
  confidence: Confidence;
}

export type WarningCode =
  | 'not-read'
  | 'several-values'
  | 'non-transport-only'
  | 'dates-disagree'
  | 'expired'
  | 'number-differs'
  | 'seats-may-include-driver'
  | 'two-fuels'
  | 'look-alike'
  | 'transport-date-assumed'
  | 'name-by-position';

export interface Warning {
  code: WarningCode;
  field?: FieldKey;
  /** The values that were seen, when the person has to pick one. */
  choices?: string[];
}

export interface ReadResult {
  type: DocumentType;
  /** Only values that were actually read. A field that could not be read is absent: nothing is guessed. */
  fields: Partial<Record<FieldKey, Suggestion>>;
  warnings: Warning[];
}

export interface ReadContext {
  /** Today in India (YYYY-MM-DD). */
  today: string;
  /** The registration number already on the form or record, to catch a paper for another vehicle. */
  expectedVehicleNumber?: string;
}
