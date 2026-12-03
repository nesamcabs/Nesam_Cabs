import { noticeRow } from '../src/utils/noticeRow';

const upload = 'Upload the renewal to keep taking duties.';

describe('noticeRow', () => {
  it('keeps the vehicle number and the date of an expiry notice', () => {
    const row = noticeRow({ title: 'Permit expires in 3 days', message: `TN19BA4793 · permit expires on 04 Dec 2026. ${upload}` });
    expect(row).toEqual({ title: 'Permit expires in 3 days', detail: 'TN19BA4793 · till 04 Dec 2026', amount: '', shortened: true });
  });

  it('drops the name from the driver’s own document and says it has expired', () => {
    const row = noticeRow({ title: 'Driving licence has expired', message: `Suresh Kumar driving licence expired on 01 Dec 2026. ${upload}` });
    expect(row.detail).toBe('Expired 01 Dec 2026');
  });

  it('puts the penalty amount apart from the reason and booking', () => {
    const row = noticeRow({ title: 'Penalty of ₹1,000 applied', message: 'Driver No-Show · NTT-2026-000208. You can read and dispute it on Penalties.' });
    expect(row).toEqual({ title: 'Penalty applied', detail: 'Driver No-Show · NTT-2026-000208', amount: '₹1,000', shortened: true });
  });

  it('shows any other notice as it was sent', () => {
    const row = noticeRow({ title: 'Account approved', message: 'Welcome aboard.' });
    expect(row).toEqual({ title: 'Account approved', detail: 'Welcome aboard.', amount: '', shortened: false });
  });
});
