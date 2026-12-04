// Rating popup settings (functions/src/ratingPopupConfig.ts). The server validates, audits and versions every save.
import { callFunction } from "./callables";

export const MAX_POPUP_SHOWS = 10;
export const MAX_POPUP_WINDOW_HOURS = 168;

export interface RatingPopupInput {
  enabled: boolean;
  maxShows: number;
  windowHours: number;
  expectedVersion: number;
}

export const saveRatingPopupRules = (input: RatingPopupInput) => callFunction<RatingPopupInput, { version: number }>("saveRatingPopupRules", input);
