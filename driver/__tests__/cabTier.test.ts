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
  it('gives an Ertiga owner their own and below, and a look one above only when the office allows', () => {
    const names = ['Wagon R or Similar Hatchback', 'Ertiga or Similar SUV', 'Kia Carens or Similar MUV', 'Innova'];
    const access = (settings?: unknown) => names.map((vehicleCategory) => app.driverDutyAccess({}, CARS[2], { vehicleCategory }, settings));
    expect(access()).toEqual(['accept', 'accept', 'none', 'none']);
    expect(access({ viewAbove: true })).toEqual(['accept', 'accept', 'view', 'none']);
  });

  it('gives a fleet driver the paired category and below, less what the office switches off', () => {
    const names = ['Wagon R or Similar Hatchback', 'Dzire or Similar Sedan', 'Ertiga or Similar SUV'];
    const access = (settings?: unknown) => names.map((vehicleCategory) => app.driverDutyAccess({ vendorId: 'v1' }, CARS[1], { vehicleCategory }, settings));
    expect(access()).toEqual(['accept', 'accept', 'none']);
    expect(access({ cab: { fleet: { sedan_hatchback: false } } })).toEqual(['none', 'accept', 'none']);
  });

  it('answers exactly as the server does', () => {
    const cases = CARS.flatMap((vehicle) => ['', 'v1'].flatMap((vendorId) => NAMES.flatMap((vehicleCategory) =>
      ['', 'sedan', 'suv6', 'suv7', 'innova', 'crysta'].map((dutyClass) => ({ vehicle, vendorId, duty: { vehicleCategory, dutyClass } })))));
    // The server's compiled copy, run by plain Node (run `npm run build` in functions first).
    const settings = { viewAbove: true, cab: { owner: { ertiga_sedan: false }, fleet: { crysta_hatchback: false } } };
    const script = "const s = require('./lib/domain/cabTier'); const { cases, settings } = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(JSON.stringify([undefined, settings].map((x) => cases.map((c) => s.driverDutyAccess({ vendorId: c.vendorId }, c.vehicle, c.duty, x)))));";
    const server: string[][] = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: join(__dirname, '../../functions'), input: JSON.stringify({ cases, settings }), maxBuffer: 1e7 }).toString());
    expect([undefined, settings].map((x) => cases.map((c) => app.driverDutyAccess({ vendorId: c.vendorId }, c.vehicle, c.duty, x)))).toEqual(server);
  });
});
