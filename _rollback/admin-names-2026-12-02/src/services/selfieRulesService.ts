// Driver verification settings (functions/src/selfieRulesConfig.ts). The server validates, audits and versions every save.
import { callFunction } from "./callables";

export type SelfieService = "pickup_drop" | "rental";
export const MAX_SELFIES_PER_DAY = 6;

export interface SelfieRulesInput {
  enabled: boolean;
  perDay: Record<SelfieService, number>;
  expectedVersion: number;
  reason?: string;
}

export const saveSelfieRules = (input: SelfieRulesInput) => callFunction<SelfieRulesInput, { version: number }>("saveSelfieRules", input);
