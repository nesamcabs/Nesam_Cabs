// The driver app's category rule (utils/cabTier.ts) mirrors the server's. The server's own tests prove the rule
// (functions/test/cabTier.test.js); this one proves the two answer alike.
import { execFileSync } from 'child_process';
import { join } from 'path';
import * as app from '../src/utils/cabTier';

const NAMES = ['Wagon R or Similar Hatchback', 'Dzire or Similar Sedan', 'Ertiga or Similar SUV', 'Kia Carens or Similar MUV', 'Innova', 'Innova Crysta',
  'HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'CRYSTA', 'Swift Dzire', 'Swift', 'Premium SUV', 'Tempo Traveller', 'Mini Bus', 'Auto', 'Bike', 'Economy', ''];
const CARS = [
  ['Hatchback', 'Maruti', 'Wagon R', 4], ['Sedan', 'Maruti', 'Dzire', 4], ['SUV', 'Maruti', 'Ertiga', 6], ['SUV', 'Kia', 'Carens', 6],
  ['SUV', 'Toyota', 'Innova', 7], ['Premium SUV', 'Toyota', 'Innova Crysta', 7], ['SUV', 'Maruti', 'XL6', 6], ['Sedan', '', '', 4],
  ['Auto', 'Bajaj', 'RE', 3], ['Bike', 'Honda', 'Shine', 1], ['Tempo Traveller', 'Force', 'Traveller', 12], ['', '', '', 0],
].map(([category, make, model, seatingCapacity]) => ({ category, make, model, seatingCapacity }));

describe('category rule', () => {
  it('lets an Ertiga owner accept below, look one above and not see further', () => {
    const access = (vehicleCategory: string) => app.driverDutyAccess({}, CARS[2], { vehicleCategory });
    expect(['Wagon R or Similar Hatchback', 'Ertiga or Similar SUV', 'Kia Carens or Similar MUV', 'Innova'].map(access)).toEqual(['accept', 'accept', 'view', 'none']);
  });

  it('shows a vendor driver only the paired category', () => {
    const access = (vehicleCategory: string) => app.driverDutyAccess({ vendorId: 'v1' }, CARS[1], { vehicleCategory });
    expect(['Wagon R or Similar Hatchback', 'Dzire or Similar Sedan', 'Ertiga or Similar SUV'].map(access)).toEqual(['none', 'accept', 'none']);
  });

  it('answers exactly as the server does', () => {
    const cases = CARS.flatMap((vehicle) => ['', 'v1'].flatMap((vendorId) => NAMES.flatMap((vehicleCategory) =>
      ['', 'sedan', 'suv6', 'suv7', 'innova', 'crysta'].map((dutyClass) => ({ vehicle, vendorId, duty: { vehicleCategory, dutyClass } })))));
    // The server's compiled copy, run by plain Node (run `npm run build` in functions first).
    const script = "const s = require('./lib/domain/cabTier'); const cases = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(JSON.stringify(cases.map((c) => s.driverDutyAccess({ vendorId: c.vendorId }, c.vehicle, c.duty))));";
    const server: string[] = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: join(__dirname, '../../functions'), input: JSON.stringify(cases), maxBuffer: 1e7 }).toString());
    expect(cases.map((c) => app.driverDutyAccess({ vendorId: c.vendorId }, c.vehicle, c.duty))).toEqual(server);
  });
});
