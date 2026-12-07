import { describe, expect, it } from 'vitest';
import { assistDue, consentLine, eventsBetween, mobileOf, stageOfPath, type AssistConfig, type Snap } from './leadTracker';

const base: Snap = { stage: 'plan', tripType: 'One Way', pickup: '', drop: '', scheduled: '', categoryId: '', loginOpen: false, quoteStarted: false, quoteError: false, signedIn: false };
const assist: AssistConfig = { callback: true, afterInactivity: true, errorThreshold: 3, delaySeconds: 60, maxPrompts: 1, cooldownMinutes: 30, messageEn: 'Need help booking?', messageTa: 'x' };
const due = (over: Partial<Parameters<typeof assistDue>[0]> = {}) =>
  assistDue({ assist, started: true, idleSeconds: 90, errors: 0, prompts: { count: 0, lastAt: 0 }, now: 1_000_000, blocked: false, ...over });

describe('leadTracker', () => {
  it('knows booking pages from the rest', () => {
    expect(stageOfPath('/')).toBe('plan');
    expect(stageOfPath('/book/ride')).toBe('choose');
    expect(stageOfPath('/book/confirm')).toBe('review');
    expect(stageOfPath('/local-rentals')).toBe('local');
    expect(stageOfPath('/account/wallet')).toBe('other');
  });

  it('reports only the visit on the first look, then the steps that change', () => {
    expect(eventsBetween(null, { ...base, pickup: 'Madurai' })).toEqual(['visit']);
    expect(eventsBetween(base, { ...base, pickup: 'Madurai', drop: 'Trichy' })).toEqual(['pickup_set', 'drop_set']);
    expect(eventsBetween(base, { ...base, pickup: 'Madurai' })).toEqual(['pickup_set']);
    expect(eventsBetween({ ...base, pickup: 'Madurai' }, { ...base, pickup: 'Madurai' })).toEqual([]);
    expect(eventsBetween(base, { ...base, loginOpen: true })).toEqual(['login_started']);
    expect(eventsBetween({ ...base, stage: 'choose' }, { ...base, stage: 'review' })).toEqual(['review_opened']);
    expect(eventsBetween({ ...base, stage: 'choose', categoryId: 'a' }, { ...base, stage: 'choose', categoryId: 'b' })).toEqual(['vehicle_selected']);
    expect(eventsBetween({ ...base, stage: 'choose' }, { ...base, stage: 'choose', quoteStarted: true })).toEqual(['fare_search']);
    expect(eventsBetween({ ...base, stage: 'choose' }, { ...base, stage: 'choose', quoteError: true })).toEqual(['validation_error']);
  });

  it('reports nothing from pages outside booking', () => {
    expect(eventsBetween(null, { ...base, stage: 'other' })).toEqual([]);
    expect(eventsBetween(base, { ...base, stage: 'other', pickup: 'Madurai' })).toEqual([]);
  });

  it('shows the help card only when the office settings and the visit allow it', () => {
    expect(due()).toBe(true);
    expect(due({ idleSeconds: 30 })).toBe(false);
    expect(due({ idleSeconds: 30, errors: 3 })).toBe(true);
    expect(due({ started: false })).toBe(false);
    expect(due({ blocked: true })).toBe(false);
    expect(due({ assist: null })).toBe(false);
    expect(due({ prompts: { count: 1, lastAt: 0 }, now: 99_999_999 })).toBe(false);
    expect(due({ assist: { ...assist, maxPrompts: 2 }, prompts: { count: 1, lastAt: 900_000 } })).toBe(false);
    expect(due({ assist: { ...assist, maxPrompts: 2 }, prompts: { count: 1, lastAt: 1_000_000 - 31 * 60000 } })).toBe(true);
    expect(due({ assist: { ...assist, maxPrompts: 0 } })).toBe(false);
    expect(due({ assist: { ...assist, afterInactivity: false } })).toBe(false);
  });

  it('accepts Indian mobiles only', () => {
    expect(mobileOf('98765 43210')).toBe('9876543210');
    expect(mobileOf('+91 98765-43210')).toBe('9876543210');
    expect(mobileOf('12345')).toBeNull();
    expect(mobileOf('98765432101')).toBeNull();
  });

  it('writes the consent line in both languages with the site name', () => {
    expect(consentLine('en')).toContain('may call or WhatsApp me');
    expect(consentLine('ta')).toContain('ஒப்புக்கொள்கிறேன்');
  });
});
