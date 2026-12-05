import { olderThan, updateLink } from '../src/utils/appUpdate';

const url = 'https://play.google.com/store/apps/details?id=com.nesamtours.driver';
const rule = (minVersion: string, on = true) => ({ appUpdate: { driver: { on, minVersion, url } } });

test('versions compare by number, not by spelling', () => {
  expect(olderThan('1.0.9', '1.0.10')).toBe(true);
  expect(olderThan('1.0.10', '1.0.9')).toBe(false);
  expect(olderThan('1.0', '1.0.0')).toBe(false);
  expect(olderThan('1.9.9', '2.0')).toBe(true);
});

test('only an older app is asked to update', () => {
  expect(updateLink(rule('1.0.1'), 'driver', '1.0.0')).toBe(url);
  expect(updateLink(rule('1.0.0'), 'driver', '1.0.0')).toBe('');
});

test('off, half filled or unknown never blocks', () => {
  expect(updateLink(rule('9.0.0', false), 'driver', '1.0.0')).toBe('');
  expect(updateLink(rule('soon'), 'driver', '1.0.0')).toBe('');
  expect(updateLink(rule('9.0.0'), 'vendor', '1.0.0')).toBe('');
  expect(updateLink(rule('9.0.0'), 'driver', null)).toBe('');
  expect(updateLink(undefined, 'driver', '1.0.0')).toBe('');
});
