// The six trip names the office sees: Local, Rental, One Way, Round Trip, Multicity, Airport.
// Display only — stored values ("Local Rental", "Airport Taxi", ...) stay as they are. Any other name is shown unchanged.
const NAMES: Record<string, string> = {
  "local pickup & drop": "Local", "pickup & drop": "Local",
  "local rental": "Rental", "hourly rental": "Rental",
  "one way": "One Way", "one way taxi": "One Way",
  "round trip": "Round Trip", "outstation cab": "Round Trip", "outstation round trip": "Round Trip",
  multicity: "Multicity", "multicity tour": "Multicity", "multi-stop": "Multicity",
  airport: "Airport", "airport taxi": "Airport", "airport transfer": "Airport",
};

export const serviceLabel = (service: string | null | undefined): string =>
  typeof service === "string" ? NAMES[service.trim().toLowerCase()] ?? service : "";

/** The order the office lists them in. Names that are not one of the six come after, keeping their own order. */
const ORDER = ["Local", "Rental", "One Way", "Round Trip", "Multicity", "Airport"];
export const serviceRank = (service: string | null | undefined): number => {
  const i = ORDER.indexOf(serviceLabel(service));
  return i < 0 ? ORDER.length : i;
};
export const byServiceOrder = (a: string | null | undefined, b: string | null | undefined): number => serviceRank(a) - serviceRank(b);
