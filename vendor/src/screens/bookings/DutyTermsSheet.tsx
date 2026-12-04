// The terms a vendor accepted a duty on: payout, deadlines and the penalties and cancellation charges.
import React from 'react';
import { useVendorData } from '../../context/VendorData';
import { Sheet } from '../../components/ui';
import { KV, Small } from '../../components/kit/core';
import { dayTime, rupees } from '../../components/kit/format';
import { assignDeadline, missedPenaltyOf, missedPenaltyText, noShowOf, noShowText, opsFor, serviceKindOf } from '../../services/partnerOps';
import type { VendorBooking } from '../../types/operations';
import { payoutOf } from './logic';

export function DutyTermsSheet({ booking: b, onClose }: { booking: VendorBooking; onClose: () => void }) {
  const d = useVendorData();
  const ops = opsFor(d.ops, serviceKindOf(b.tripType));
  const deadline = assignDeadline(b.acceptedAt, b.pickupAt, ops, b.assignBy);
  return (
    <Sheet visible onClose={onClose} title="Duty terms & penalty details">
      <KV rows={[
        ['Agreed vendor payout', rupees(payoutOf(b))],
        b.includedKm ? ['Included distance', `${b.includedKm} km`] : null,
        ['Assignment deadline', deadline ? dayTime(deadline) : '—'],
        ['Missed assignment deadline', missedPenaltyText(missedPenaltyOf(ops, b.missedPenalty))],
        ['Driver no-show', noShowText(noShowOf(ops, b.noShow))],
        [`Cancellation within ${d.ops.cancellation.graceHours} h of accepting`, rupees(0)],
        [`Cancellation after ${d.ops.cancellation.graceHours} h of accepting`, rupees(d.ops.cancellation.afterGraceCharge)],
        [`Cancellation within ${d.ops.cancellation.lastMinuteHours} h of pickup`, rupees(d.ops.cancellation.lastMinuteCharge)],
      ]} />
      <Small style={{ marginTop: 14 }}>Office-confirmed penalties are recorded in the working wallet. Only the confirmed driver and vehicle can operate the duty. Valid reasons may be waived by the NESAM office.</Small>
    </Sheet>
  );
}
