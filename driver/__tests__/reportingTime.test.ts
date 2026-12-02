// The driver is shown the reporting time: an 8:00 AM pickup shows 7:45 AM (15 minutes unless the office saved another value).
import { DEFAULT_REPORTING_MINUTES, parseDutyCommitment, parseReportingMinutes, reportingMs, shownAt, tripReportAt } from '../src/utils/reporting';
import { offerWhen, tripWhen } from '../src/components/nx/tripFormat';

const at = (clock: string) => new Date(`2026-12-01T${clock}:00+05:30`);
const clock = (d: Date | null) => tripWhen({ pickupAt: d, reportAt: null, scheduledDate: '', scheduledTime: '' }).time.replace(/\s+/g, ' ').toUpperCase();

describe('reporting time', () => {
  it('shows 7:45 AM for an 8:00 AM pickup, and keeps the booked time', () => {
    const pickupAt = at('08:00');
    const reportAt = tripReportAt({ pickupAt }, DEFAULT_REPORTING_MINUTES);
    expect(reportAt).toEqual(at('07:45'));
    const shown = tripWhen({ pickupAt, reportAt, scheduledDate: '', scheduledTime: '08:00' });
    expect(shown.time).toBe(tripWhen({ pickupAt: at('07:45'), reportAt: null, scheduledDate: '', scheduledTime: '' }).time);
    expect(clock(reportAt)).toContain('7:45 AM');
    expect(pickupAt).toEqual(at('08:00'));
    expect(shownAt({ pickupAt, reportAt })).toEqual(at('07:45'));
  });

  it('shows the booked pickup time on an open duty, and keeps the date filter on the travel date', () => {
    const shown = offerWhen({ travelDate: '2026-12-01', pickupTime: '08:00', pickupMs: at('08:00').getTime() });
    expect(shown.time.replace(/\s+/g, ' ').toUpperCase()).toContain('8:00 AM');
    expect(shown.key).toBe('2026-12-01');
    expect(offerWhen({ travelDate: '2026-12-01', pickupTime: '08:00' })).toEqual({ date: '2026-12-01', time: '08:00', key: '2026-12-01' });
  });

  it('follows the minutes the office saved', () => {
    expect(parseReportingMinutes(undefined)).toBe(15);
    expect(parseReportingMinutes({ bookingRules: { reportingMinutesBefore: 30 } })).toBe(30);
    expect(parseReportingMinutes({ bookingRules: { reportingMinutesBefore: 0 } })).toBe(0);
    expect(parseReportingMinutes({ bookingRules: { reportingMinutesBefore: 999 } })).toBe(15);
    expect(tripReportAt({ pickupAt: at('08:00') }, 30)).toEqual(at('07:30'));
  });

  it('keeps the minutes a duty was taken with, even after the office changes them', () => {
    const commitment = parseDutyCommitment({ atMs: at('06:00').getTime(), terms: { reportingMinutesBefore: 15 } });
    expect(tripReportAt({ pickupAt: at('08:00'), commitment }, 45)).toEqual(at('07:45'));
    expect(parseDutyCommitment(undefined)).toBeNull();
    expect(parseDutyCommitment({ atMs: 'x' })).toBeNull();
  });

  it('gives the same minutes from the accept when a duty is taken too close to the pickup', () => {
    const commitment = { atMs: at('07:50').getTime(), minutes: 15 };
    expect(tripReportAt({ pickupAt: at('08:00'), commitment }, 15)).toEqual(at('08:05'));
    expect(reportingMs(at('08:00').getTime(), 15, at('07:50').getTime())).toBe(at('08:05').getTime());
  });

  it('has no reporting time without a pickup time', () => {
    expect(tripReportAt({ pickupAt: null }, 15)).toBeNull();
  });
});
