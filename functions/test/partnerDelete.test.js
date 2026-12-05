// "Delete ID": what stops it, and when records are kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteBlockers, deleteModeOf } = require('../lib/domain/partnerDelete');

const clear = { liveBookings: [], openShifts: 0, wallet: { available: 0, pending: 0, reserved: 0 }, openPenalties: 0, vehicles: [], history: 0 };

test('a driver with nothing open can be deleted, and one with no history is erased', () => {
  assert.deepEqual(deleteBlockers(clear), []);
  assert.equal(deleteModeOf(clear), 'erase');
  assert.equal(deleteModeOf({ history: 3 }), 'close');
});

test('an open duty, money, a penalty or a paired vehicle each stop it', () => {
  const cases = [
    [{ liveBookings: ['NSM1'] }, /NSM1/],
    [{ openShifts: 1 }, /local duty/],
    [{ wallet: { available: 250, pending: 0, reserved: 0 } }, /to be paid to the driver/],
    [{ wallet: { available: -200, pending: 0, reserved: 0 } }, /owes ₹200/],
    [{ wallet: { available: 0, pending: 90, reserved: 0 } }, /pending/],
    [{ wallet: { available: 0, pending: 0, reserved: 500 } }, /payout/],
    [{ openPenalties: 2 }, /2 penalties are/],
    [{ vehicles: ['TN01AB1234'] }, /TN01AB1234/],
  ];
  for (const [change, expected] of cases) {
    const lines = deleteBlockers({ ...clear, ...change });
    assert.equal(lines.length, 1, JSON.stringify(change));
    assert.match(lines[0], expected);
  }
});
