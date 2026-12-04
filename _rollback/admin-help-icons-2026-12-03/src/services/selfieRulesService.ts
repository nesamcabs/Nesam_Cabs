// Driver verification settings (functions/src/selfieRulesConfig.ts). The server validates, audits and versions every save.
import { callFunction } from "./callables";

export type SelfieService = "pickup_drop" | "rental";
export const MAX_SELFIES_PER_DAY = 6;
export type TripService = "one_way" | "round_trip" | "multicity" | "airport";
export type SelfieMode = "duty" | "day";
export interface TripSelfieRule { on: boolean; mode: SelfieMode }

export interface SelfieRulesInput {
  enabled: boolean;
  perDay: Record<SelfieService, number>;
  trip: Record<TripService, TripSelfieRule>;
  expectedVersion: number;
  reason?: string;
}

export const saveSelfieRules = (input: SelfieRulesInput) => callFunction<SelfieRulesInput, { version: number }>("saveSelfieRules", input);
