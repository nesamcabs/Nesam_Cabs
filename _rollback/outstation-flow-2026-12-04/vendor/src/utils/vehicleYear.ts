// The vehicle manufacturing year rule, the same in the Admin, Driver and Vendor apps: 1990 up to the current year.
// It only says whether a year is a believable one to record. How old a vehicle may be for a service, whether its documents
// are in date and what work it may take are separate rules, checked elsewhere.
export const MIN_VEHICLE_YEAR = 1990;
export const maxVehicleYear = (now = new Date()) => now.getFullYear();
export const isVehicleYear = (year: string, currentYear = maxVehicleYear()) =>
  /^\d{4}$/.test(year.trim()) && Number(year) >= MIN_VEHICLE_YEAR && Number(year) <= currentYear;
export const vehicleYearMessage = (currentYear = maxVehicleYear()) => `Enter a year from ${MIN_VEHICLE_YEAR} to ${currentYear}.`;
