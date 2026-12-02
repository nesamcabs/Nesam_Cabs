import { stampPhoto, stampPlace, stampTime } from '../src/services/photoStamp';

describe('photo stamp text', () => {
  it('writes the date and 12-hour time', () => {
    expect(stampTime(new Date(2026, 11, 2, 14, 35, 41).getTime())).toBe('02 Dec 2026, 02:35:41 PM');
    expect(stampTime(new Date(2026, 0, 5, 0, 5, 9).getTime())).toBe('05 Jan 2026, 12:05:09 AM');
  });

  it('writes the position with its accuracy, or says it is not available', () => {
    expect(stampPlace({ lat: 13.0827, lng: 80.2707, accuracy: 11.6 })).toBe('Lat 13.08270  Lng 80.27070 (±12 m)');
    expect(stampPlace({ lat: 13.0827, lng: 80.2707 })).toBe('Lat 13.08270  Lng 80.27070');
    expect(stampPlace(null)).toBe('Location not available');
  });

  it('hands the photo back untouched where it cannot draw on it', async () => {
    await expect(stampPhoto('file:///a.jpg', Date.now(), null)).resolves.toBe('file:///a.jpg');
  });
});
