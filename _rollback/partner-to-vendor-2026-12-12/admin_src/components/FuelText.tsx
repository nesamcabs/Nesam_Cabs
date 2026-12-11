import { Fragment, type ReactNode } from "react";
import { vehicleFuelOf } from "../domain/fuel";

/** One colour per fuel on every office screen: Diesel orange, CNG green. Other fuels keep the text colour around them. */
const FUEL_COLOURS: Record<string, string> = { Diesel: "#ea580c", CNG: "#15803d" };

export default function FuelText({ value, empty = "—" }: { value?: string | null; empty?: string }) {
  const name = vehicleFuelOf({ fuelType: value ?? "" });
  if (!name) return <>{empty}</>;
  return <span style={{ color: FUEL_COLOURS[name], fontWeight: 700 }}>{name}</span>;
}

/** Joins the parts that are present, for lines such as "Dzire · Diesel · 2024" where one part is coloured. */
export const joinParts = (parts: ReactNode[], separator = " · "): ReactNode =>
  parts.filter(Boolean).map((part, i) => <Fragment key={i}>{i > 0 && separator}{part}</Fragment>);
