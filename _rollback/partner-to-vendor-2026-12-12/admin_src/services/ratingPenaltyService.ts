// Rating penalty (functions/src/ratingPenalty.ts). The server validates, audits and versions every save, and is the
// only writer of a penalty and its wallet debit.
import { callFunction } from "./callables";
import type { PenaltyMode, PenaltyService, ServicePenalty } from "../domain/ratingPenalty";

export interface RatingPenaltyInput { mode: PenaltyMode; services: Record<PenaltyService, ServicePenalty>; expectedVersion: number }

export const saveRatingPenaltyRules = (input: RatingPenaltyInput) => callFunction<RatingPenaltyInput, { version: number }>("saveRatingPenaltyRules", input);

export const decideRatingPenalty = (ratingId: string, decision: "confirm" | "waive") =>
  callFunction<{ ratingId: string; decision: string }, { ok: boolean }>("decideRatingPenalty", { ratingId, decision }, 30000);
