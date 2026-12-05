// The RC details of a registration number, from the national vehicle register through the booking server
// (functions/src/vehicleLookup.ts). The provider key stays on the server; without one the answer is 'not_configured' and the
// form is filled by hand. Each look-up can cost money, and the server allows 10 an hour for one partner.
import { callFunction } from './callables';

/** The part of the register record the Add vehicle form uses; any of it can be empty. */
export interface RcVehicle {
  make: string;
  model: string;
  /** 'Petrol', 'Diesel', 'CNG', 'Electric', or another fuel the register names. */
  fuelType: string;
  /** Seats without the driver; 0 when the register has none. */
  passengerSeats: number;
  manufactureYear: string;
  colour: string;
  category: string;
  /** yyyy-mm-dd, or ''. */
  validity: { insuranceUpto: string; permitUpto: string; fitnessUpto: string };
}

export type RcResult =
  | { status: 'found'; vehicle: RcVehicle }
  | { status: 'not_found' | 'not_configured' | 'unavailable' };

export const lookupRc = (registrationNumber: string) =>
  callFunction<{ registrationNumber: string }, RcResult>('lookupVehicleByRegistration', { registrationNumber }, 45000);
