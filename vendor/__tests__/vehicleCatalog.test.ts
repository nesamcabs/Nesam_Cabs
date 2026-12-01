import { MAKES, VEHICLE_CATALOG, categoryFor, matchModel, registerMake, registerModel, taxiMake, usualFuel } from '../src/config/vehicleCatalog';

const named = (make: string, text: string) => registerModel(make, text)?.name;

describe('commercial models', () => {
  it('lists the Tour, Prime and XPRES ranges', () => {
    for (const [make, model] of [['Maruti Suzuki', 'Dzire Tour S'], ['Maruti Suzuki', 'Ertiga Tour M'], ['Maruti Suzuki', 'Wagon R Tour H3'], ['Hyundai', 'Prime SD'], ['Tata', 'XPRES-T EV']] as const) {
      expect(matchModel(make, model)?.name).toBe(model);
    }
  });

  it('picks the commercial model an RC names over the private one', () => {
    expect(named('Maruti Suzuki', 'DZIRE TOUR S CNG')).toBe('Dzire Tour S');
    expect(named('Maruti Suzuki', 'SWIFT DZIRE TOUR S')).toBe('Dzire Tour S');
    // As a real scan read it: the first word garbled, the spaces lost.
    expect(named('Maruti Suzuki', 'EErmRyewE TOURSCNG J.')).toBe('Dzire Tour S');
    expect(named('Maruti Suzuki', 'ERTIGA TOUR M CNG')).toBe('Ertiga Tour M');
    expect(named('Maruti Suzuki', 'WAGONR TOUR H3')).toBe('Wagon R Tour H3');
    expect(named('Maruti Suzuki', 'EECO 5 STR TOUR V')).toBe('Eeco Tour V');
    expect(named('Hyundai', 'AURA PRIME SD CNG')).toBe('Prime SD');
    expect(named('Hyundai', 'XCENT PRIME T+')).toBe('Xcent Prime');
    expect(named('Tata', 'XPRES-T EV XM+')).toBe('XPRES-T EV');
    expect(named('Tata', 'TIGOR XPRES CNG')).toBe('XPRES');
    expect(named('Force Motors', 'TRAX CRUISER')).toBe('Trax Cruiser');
  });

  it('still reads private models', () => {
    expect(named('Maruti Suzuki', 'DZIRE VXI')).toBe('Dzire');
    expect(named('Maruti Suzuki', 'ERTIGA VXI CNG')).toBe('Ertiga');
    expect(named('Hyundai', 'GRAND I10 NIOS SPORTZ CNG')).toBe('Grand i10 Nios');
    expect(named('Toyota', 'INNOVA CRYSTA 2.4')).toBe('Innova Crysta');
  });

  it('gives each one its category and starting fuel', () => {
    expect(categoryFor(matchModel('Maruti Suzuki', 'Dzire Tour S')!, 4)).toBe('Sedan');
    expect(categoryFor(matchModel('Maruti Suzuki', 'Ertiga Tour M')!, 6)).toBe('SUV');
    expect(usualFuel('Tata', 'XPRES-T EV')).toBe('Electric');
    expect(usualFuel('Maruti Suzuki', 'Dzire Tour S')).toBe('Petrol');
  });

  it('never names a model twice in one make', () => {
    for (const models of Object.values(VEHICLE_CATALOG)) expect(new Set(models.map((x) => x.name)).size).toBe(models.length);
    expect(MAKES).toContain('Montra Electric');
  });
});

describe('the maker on an RC', () => {
  it('is found behind a printed label', () => {
    expect(registerMake('Regn. Number MARUTI SUZUKI INDIA LTD')).toBe('Maruti Suzuki');
    expect(registerMake('HYUNDAI MOTOR INDIA LTD')).toBe('Hyundai');
    expect(registerMake('Name TATA MOTORS PASSENGER VEHICLES LTD')).toBe('Tata');
    expect(registerMake('TI CLEAN MOBILITY PVT LTD')).toBe('Montra Electric');
    expect(registerMake('SML ISUZU LTD')).toBe('SML Isuzu');
    expect(registerMake('SOME OTHER MINI BUS WORKS')).toBe('');
    expect(registerMake('')).toBe('');
  });

  it('is known from a commercial model name when it was not read', () => {
    expect(taxiMake('DZIRE TOUR S CNG')).toBe('Maruti Suzuki');
    expect(taxiMake('PRIME HB')).toBe('Hyundai');
    expect(taxiMake('CITY VX')).toBe('');
  });
});
