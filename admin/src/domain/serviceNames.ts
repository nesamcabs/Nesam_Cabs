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
