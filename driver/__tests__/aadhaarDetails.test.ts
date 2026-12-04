import { parseAadhaarDetails } from '../src/services/aadhaarScan';

jest.mock('../src/services/storageService', () => ({ uriToBlob: jest.fn() }));

const TODAY = '2026-12-04';

describe('what is read off an Aadhaar card', () => {
  test('the date of birth on the front, not the issue date', () => {
    expect(parseAadhaarDetails(['Government of India', 'Issue Date: 02/02/2015', 'Test Person', 'DOB: 15/08/1990', 'MALE', '2345 6789 0124'], TODAY)).toEqual({ dob: '1990-08-15' });
  });

  test('a year of birth alone, or a date no adult driver has, is left out', () => {
    expect(parseAadhaarDetails(['Year of Birth: 1990'], TODAY)).toEqual({});
    expect(parseAadhaarDetails(['DOB: 15/08/2020'], TODAY)).toEqual({});
  });

  test('the address on the back, with its town and pincode apart', () => {
    const back = ['Unique Identification Authority of India', 'Address:', 'S/O Test Parent, 12, North Street,', 'Sample Village, PO: Sample,', 'DIST: Salem,', 'Tamil Nadu - 636001', '2345 6789 0124', 'help@uidai.gov.in'];
    expect(parseAadhaarDetails(back, TODAY)).toEqual({ address: 'S/O Test Parent, 12, North Street, Sample Village, PO: Sample', city: 'Salem', pincode: '636001' });
  });

  test('with no district printed, the town before the state is taken', () => {
    expect(parseAadhaarDetails(['Address: 5 Car Street, Madurai, Tamil Nadu, 625001'], TODAY)).toEqual({ address: '5 Car Street', city: 'Madurai', pincode: '625001' });
  });

  test('an address whose pincode was not read is left out', () => {
    expect(parseAadhaarDetails(['Address: 5 Car Street,', 'Madurai, Tamil Nadu'], TODAY)).toEqual({});
  });
});
