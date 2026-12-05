// Vendor app constants. Support contact matches the Customer / Driver apps.
/** The office's support number. services/supportNumbers.ts replaces it with the one set in the admin panel (Updates → Support Numbers). */
export const SUPPORT = { phone: '+919025033330', display: '+91 90250 33330', whatsapp: '919025033330', whatsappUrl: 'https://wa.me/919025033330' };
export const SUPPORT_EMAIL = 'support@nesamcabs.com';
export const COMPANY_LEGAL_NAME = 'Nesam Tours and Travels Private Limited';
/** Name shown in copyright notices and footers. */
export const COPYRIGHT_HOLDER = 'Nesam Tours & Travels Private Limited';

/** Vehicle categories offered when adding a fleet vehicle (match ride categories). */
export const FLEET_CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Premium SUV', 'Tempo Traveller', 'Mini Bus', 'Bus', 'Auto', 'Bike'] as const;
export const FUEL_TYPES = ['Diesel', 'Petrol', 'CNG', 'Electric'] as const;
