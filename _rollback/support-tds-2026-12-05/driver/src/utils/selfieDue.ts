// When a Local Duty's selfie still counts. The server writes the due time (Admin → Driver verification: how many selfies a
// day for each service) and always re-checks; an older duty without one counts while its selfie is submitted.
import type { LocalShift } from '../types/driver';

export const selfieValid = (s: Pick<LocalShift, 'verified' | 'selfieDueAt'>, now = Date.now()): boolean =>
  s.selfieDueAt === null ? true : s.selfieDueAt ? s.verified && s.selfieDueAt.getTime() > now : s.verified;
