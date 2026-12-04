import { docStates, verdictsOf } from '../src/utils/docReview';

const files = [{ url: 'licence', expiry: '2027-01-01' }, { url: 'pan' }, { url: '' }];
const states = (...a: Parameters<typeof docStates>) => docStates(...a).map((x) => x.state);
const history = (ok: boolean) => [{ documents: [{ url: 'licence', ok: true, why: '', expiry: '2027-01-01' }, { url: 'pan', ok, why: ok ? '' : 'Photo is not clear', expiry: '' }] }];

describe('document states', () => {
  it('shows every uploaded paper as verified on an approved account', () => {
    expect(states(files, 'Approved', verdictsOf(history(false)))).toEqual(['verified', 'verified', 'missing']);
  });

  it('asks only for the paper the office rejected, with its reason', () => {
    const out = docStates(files, 'Rejected', verdictsOf(history(false)));
    expect(out.map((x) => x.state)).toEqual(['verified', 'rejected', 'missing']);
    expect(out[1]!.why).toBe('Photo is not clear');
  });

  it('keeps a rejected paper rejected until it is sent again', () => {
    expect(states(files, 'Pending', verdictsOf(history(false)))).toEqual(['verified', 'rejected', 'missing']);
    expect(states([files[0]!, { url: 'pan-new' }], 'Pending', verdictsOf(history(false)))).toEqual(['verified', 'review']);
  });

  it('asks for every paper when the rejection names none', () => {
    expect(states(files, 'Rejected')).toEqual(['rejected', 'rejected', 'missing']);
    expect(states(files, 'Rejected', verdictsOf(history(true)))).toEqual(['rejected', 'rejected', 'missing']);
  });

  it('checks again a paper whose valid-till date changed', () => {
    expect(states([{ url: 'licence', expiry: '2030-01-01' }], 'Pending', verdictsOf(history(true)))).toEqual(['review']);
  });
});
