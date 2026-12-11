import type { PartnerPenalty } from '../types/notifications';

/** An automatic notice stores its explanation twice (inside the reason and again as the description): say it once. */
export function reasonLines({ reason, description }: PartnerPenalty): { text: string; note: string } {
  if (!description || !reason.includes(description)) return { text: reason, note: description && description !== reason ? description : '' };
  const terms = /automatic, from the terms [^.]*\./i.exec(reason)?.[0];
  return { text: description, note: terms ? `${terms[0].toUpperCase()}${terms.slice(1)}` : '' };
}
