// The online driver's position on riders' maps: what is sent, what the driver is told, and that a refused permission is not
// asked for again.
import { PING_EVERY_MS, RETRY_MS, sendRiderPing } from '../src/services/riderVisibility';
import { callFunction } from '../src/services/callables';
import { getCurrentPosition, getLocationPermission } from '../src/services/locationService';

jest.mock('../src/services/callables', () => ({ callFunction: jest.fn() }));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: jest.fn(), getLocationPermission: jest.fn() }));

const call = callFunction as jest.Mock;
const position = getCurrentPosition as jest.Mock;
const permission = getLocationPermission as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  permission.mockResolvedValue('granted');
  position.mockResolvedValue({ lat: 10.0104, lng: 77.4768, accuracy: 12 });
  call.mockResolvedValue({ ok: true, visible: true, reason: '' });
});

describe('rider visibility', () => {
  it('sends the position and says riders can see the vehicle', async () => {
    await expect(sendRiderPing()).resolves.toEqual({ seen: { state: 'visible', reason: '' }, wait: PING_EVERY_MS });
    expect(call).toHaveBeenCalledWith('driverPresencePing', { location: { lat: 10.0104, lng: 77.4768 } }, 15000);
  });

  it('passes on the server’s reason when riders cannot see the driver', async () => {
    call.mockResolvedValue({ ok: true, visible: false, reason: 'Your vehicle is not approved yet.' });
    await expect(sendRiderPing()).resolves.toEqual({ seen: { state: 'hidden', reason: 'Your vehicle is not approved yet.' }, wait: PING_EVERY_MS });
  });

  it('does not ask again for a refused permission, and sends nothing', async () => {
    for (const state of ['denied', 'blocked']) {
      permission.mockResolvedValue(state);
      const r = await sendRiderPing();
      expect(r.seen.state).toBe('hidden');
      expect(r.seen.reason).toMatch(/Allow location/);
    }
    expect(position).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('tries again soon after the position cannot be read or sent', async () => {
    position.mockRejectedValueOnce(new Error('Your phone’s location (GPS) is switched off.'));
    await expect(sendRiderPing()).resolves.toEqual({ seen: { state: 'hidden', reason: 'Your phone’s location (GPS) is switched off.' }, wait: RETRY_MS });
    call.mockRejectedValueOnce(new Error('network'));
    const r = await sendRiderPing();
    expect(r.wait).toBe(RETRY_MS);
    expect(r.seen.reason).toMatch(/could not be sent/);
  });
});
